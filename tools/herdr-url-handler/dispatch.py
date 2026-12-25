#!/usr/bin/env python3
"""Validate and dispatch herdr:// URLs to the active Herdr Desktop window."""
from __future__ import annotations

import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import time

KINDS = frozenset({"codex", "claude", "agy", "pi"})
UUID_RE = re.compile(
    r"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"
)
SEGMENT_RE = re.compile(r"^[A-Za-z0-9._-]+$")
COMMAND_RE = re.compile(r"^[a-z0-9-]+$")
MAX_URL_LENGTH = 256
MAX_TARGET_LENGTH = 128
BUNDLE_ID = "dev.herdr.app"
LAUNCH_TIMEOUT_S = 8.0
LAUNCH_POLL_S = 0.2
RETRY_TIMEOUT_S = 5.0
RETRY_POLL_S = 0.25


def is_valid_name(value: object) -> bool:
    return (
        isinstance(value, str)
        and bool(value)
        and value not in (".", "..")
        and bool(SEGMENT_RE.fullmatch(value))
    )


def is_valid_target_id(value: object) -> bool:
    if not isinstance(value, str) or not (1 <= len(value) <= MAX_TARGET_LENGTH):
        return False
    parts = value.split("/")
    if len(parts) not in (1, 2):
        return False
    return all(is_valid_name(part) for part in parts)


def parse_herdr_url(url: str) -> dict[str, str]:
    if not isinstance(url, str) or not (1 <= len(url) <= MAX_URL_LENGTH):
        raise ValueError("Invalid herdr:// URL length")
    if any(ord(ch) < 0x21 or ord(ch) > 0x7E for ch in url):
        raise ValueError("Invalid characters in herdr:// URL")
    if not url[:8].lower() == "herdr://":
        raise ValueError("URL must use the herdr:// scheme")
    rest = url[8:]
    if not rest or any(ch in rest for ch in "%?#@:"):
        raise ValueError("Unsupported URL component in herdr:// URL")
    parts = rest.split("/")
    head = parts[0]
    if head == "session":
        if len(parts) != 3:
            raise ValueError("Invalid herdr://session URL")
        kind, raw_id = parts[1], parts[2]
        if kind not in KINDS or not UUID_RE.fullmatch(raw_id):
            raise ValueError("Invalid session kind or UUID")
        return {"type": "session", "kind": kind, "id": raw_id.lower()}
    if head in ("tab", "terminal"):
        if len(parts) not in (2, 3):
            raise ValueError(f"Invalid herdr://{head} URL")
        value = "/".join(parts[1:])
        if not is_valid_target_id(value):
            raise ValueError(f"Invalid {head} target identifier")
        if head == "tab":
            return {"type": "tab", "id": value}
        return {"type": "terminal", "address": value}
    raise ValueError(f"Unsupported herdr:// target type: {head}")


def encode_link_command(target: dict[str, str]) -> str:
    kind = target.get("type")
    if kind == "session":
        agent = target.get("kind", "")
        sid = target.get("id", "")
        if agent not in KINDS or not UUID_RE.fullmatch(sid):
            raise ValueError("Invalid session target")
        cmd = f"open-session-{agent}-{sid.lower()}"
    elif kind == "tab":
        tab_id = target.get("id", "")
        if not is_valid_target_id(tab_id):
            raise ValueError("Invalid tab target")
        cmd = f"open-tab-{tab_id.encode('ascii').hex()}"
    elif kind == "terminal":
        addr = target.get("address", "")
        if not is_valid_target_id(addr):
            raise ValueError("Invalid terminal target")
        cmd = f"open-terminal-{addr.encode('ascii').hex()}"
    else:
        raise ValueError("Unknown target type")
    if not COMMAND_RE.fullmatch(cmd):
        raise ValueError("Encoded command contains invalid characters")
    return cmd


def find_herdr_app() -> str:
    override = os.environ.get("HERDR_APP_BIN")
    if override:
        if os.path.isfile(override) and os.access(override, os.X_OK):
            return override
        raise FileNotFoundError(f"HERDR_APP_BIN is not executable: {override}")
    from_path = shutil.which("herdr-app")
    if from_path:
        return from_path
    candidates = [
        Path.home() / ".local" / "bin" / "herdr-app",
        Path("/opt/homebrew/bin/herdr-app"),
        Path("/usr/local/bin/herdr-app"),
        Path("/Applications/Herdr.app/Contents/MacOS/Herdr"),
    ]
    for path in candidates:
        if path.is_file() and os.access(path, os.X_OK):
            return str(path)
    raise FileNotFoundError("Could not locate herdr-app executable")


def resolve_app_home() -> tuple[Path, bool]:
    override = os.environ.get("HERDR_APP_HOME")
    if override:
        return Path(override), True
    xdg = os.environ.get("XDG_CONFIG_HOME")
    base = Path(xdg) if xdg else Path.home() / ".config"
    return base / "herdr-app", False


def probe_status(herdr_app: str) -> dict[str, object] | None:
    try:
        res = subprocess.run(
            [herdr_app, "status"],
            capture_output=True,
            text=True,
            timeout=3,
        )
    except (OSError, subprocess.TimeoutExpired):
        return None
    if res.returncode != 0:
        return None
    try:
        data = json.loads(res.stdout)
    except json.JSONDecodeError:
        return None
    return data if isinstance(data, dict) else None


def walk_layout_mods(block: object, primary: list[str], fallback: list[str]) -> None:
    if not isinstance(block, dict):
        return
    content = block.get("content")
    if isinstance(content, dict):
        mod = content.get("mod")
        if isinstance(mod, str):
            props = content.get("props")
            has_mode = isinstance(props, dict) and bool(props.get("mode"))
            (fallback if has_mode else primary).append(mod)
    children = block.get("children")
    if isinstance(children, list):
        for child in children:
            walk_layout_mods(child, primary, fallback)


def discover_link_mod(app_home: Path, layout_name: object) -> str | None:
    if not is_valid_name(layout_name):
        return None
    layout_path = app_home / "layouts" / f"{layout_name}.json"
    try:
        layout_data = json.loads(layout_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return None
    primary: list[str] = []
    fallback: list[str] = []
    walk_layout_mods(layout_data, primary, fallback)
    seen: set[str] = set()
    for mod in primary + fallback:
        if mod in seen:
            continue
        seen.add(mod)
        if not is_valid_name(mod):
            continue
        if (app_home / "mods" / mod / "sessions" / "links.mjs").is_file():
            return mod
    return None


def launch_herdr(herdr_app: str, isolated: bool) -> None:
    if isolated:
        subprocess.Popen(
            [herdr_app],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            start_new_session=True,
        )
    else:
        subprocess.run(
            ["/usr/bin/open", "-b", BUNDLE_ID],
            check=False,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            timeout=5,
        )


def activate_herdr() -> None:
    subprocess.run(
        ["/usr/bin/open", "-b", BUNDLE_ID],
        check=False,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        timeout=5,
    )


def parse_argv(argv: list[str]) -> tuple[bool, str]:
    activate = True
    positional: list[str] = []
    i = 0
    while i < len(argv):
        arg = argv[i]
        if arg == "--":
            positional.extend(argv[i + 1 :])
            break
        if arg == "--no-activate":
            activate = False
        elif arg.startswith("-"):
            raise ValueError(f"Unknown option: {arg}")
        else:
            positional.append(arg)
        i += 1
    if len(positional) != 1:
        raise ValueError("Usage: dispatch.py [--no-activate] [--] <herdr-url>")
    return activate, positional[0]


def dispatch_url(url: str, *, activate: bool = True) -> int:
    try:
        target = parse_herdr_url(url)
        cmd = encode_link_command(target)
    except ValueError as exc:
        print(f"herdr-url-handler: {exc}", file=sys.stderr)
        return 2

    try:
        herdr_app = find_herdr_app()
    except FileNotFoundError as exc:
        print(f"herdr-url-handler: {exc}", file=sys.stderr)
        return 1

    app_home, isolated = resolve_app_home()
    status = probe_status(herdr_app)
    cold_started = False
    if status is None:
        cold_started = True
        try:
            launch_herdr(herdr_app, isolated)
        except (OSError, subprocess.TimeoutExpired) as exc:
            print(f"herdr-url-handler: failed to launch Herdr: {exc}", file=sys.stderr)
            return 1
        deadline = time.monotonic() + LAUNCH_TIMEOUT_S
        while time.monotonic() < deadline:
            time.sleep(LAUNCH_POLL_S)
            status = probe_status(herdr_app)
            if status is not None:
                break
        if status is None:
            print("herdr-url-handler: timed out waiting for Herdr Desktop", file=sys.stderr)
            return 1

    if activate and not isolated:
        try:
            activate_herdr()
        except (OSError, subprocess.TimeoutExpired):
            pass

    layout_name = status.get("layout")
    mod = discover_link_mod(app_home, layout_name)

    if mod is not None:
        argv = [herdr_app, "do", f"{mod}.{cmd}"]
        retry_deadline = time.monotonic() + RETRY_TIMEOUT_S
        while True:
            try:
                res = subprocess.run(argv, capture_output=True, text=True, timeout=5)
            except (OSError, subprocess.TimeoutExpired) as exc:
                print(f"herdr-url-handler: failed to run herdr-app: {exc}", file=sys.stderr)
                return 1
            if res.returncode == 0:
                return 0
            combined = f"{res.stderr}\n{res.stdout}".lower()
            if cold_started and "unknown command" in combined and time.monotonic() < retry_deadline:
                time.sleep(RETRY_POLL_S)
                continue
            detail = res.stderr.strip() or res.stdout.strip() or f"herdr-app exited {res.returncode}"
            print(f"herdr-url-handler: {detail}", file=sys.stderr)
            return res.returncode or 1

    if target["type"] == "tab":
        argv = [herdr_app, "do", "tab.select", json.dumps({"id": target["id"]})]
    elif target["type"] == "terminal":
        argv = [herdr_app, "do", "pane.focus", json.dumps({"terminal": target["address"]})]
    else:
        layout_label = layout_name if isinstance(layout_name, str) and layout_name else "current"
        print(
            f"herdr-url-handler: active layout '{layout_label}' does not support herdr://session links",
            file=sys.stderr,
        )
        return 1

    retry_deadline = time.monotonic() + RETRY_TIMEOUT_S
    while True:
        try:
            res = subprocess.run(argv, capture_output=True, text=True, timeout=5)
        except (OSError, subprocess.TimeoutExpired) as exc:
            print(f"herdr-url-handler: failed to run herdr-app: {exc}", file=sys.stderr)
            return 1
        if res.returncode == 0:
            return 0
        if cold_started and time.monotonic() < retry_deadline:
            time.sleep(RETRY_POLL_S)
            continue
        detail = res.stderr.strip() or res.stdout.strip() or f"herdr-app exited {res.returncode}"
        print(f"herdr-url-handler: {detail}", file=sys.stderr)
        return res.returncode or 1


def main(argv: list[str] | None = None) -> int:
    try:
        activate, url = parse_argv(sys.argv[1:] if argv is None else argv)
    except ValueError as exc:
        print(f"herdr-url-handler: {exc}", file=sys.stderr)
        return 2
    return dispatch_url(url, activate=activate)


if __name__ == "__main__":
    raise SystemExit(main())
