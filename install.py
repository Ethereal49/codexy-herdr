#!/usr/bin/env python3
"""Install the Codexy Herdr layout and its optional Codex skill."""
import argparse
import json
import os
from pathlib import Path
import tempfile


ROOT = Path(__file__).resolve().parent
CONFIG = Path(os.environ.get("XDG_CONFIG_HOME") or Path.home() / ".config")
APP = Path(os.environ.get("HERDR_APP_HOME") or CONFIG / "herdr-app")
CODEX = Path(os.environ.get("CODEX_HOME") or Path.home() / ".codex")
LAYOUT = Path("layouts/codexy-herdr.json")
KEYS = Path("keys.json")
MODS = [Path("mods") / ("codexy-" + name) for name in ("projects", "files", "resume", "schedules")]
SKILL = Path("skills/codexy-schedule")


def target(name):
    root = CODEX if name == SKILL or SKILL in name.parents else APP
    path = root
    for part in name.parts:
        path = path / part
        if path.is_symlink():
            raise ValueError(f"Refusing to replace a symbolic link: {path}")
    return path


def contents(path):
    return path.read_bytes() if path.exists() else None


def layout_mods(block):
    yield block.get("content", {}).get("mod")
    for child in block.get("children", []):
        yield from layout_mods(child)


def is_codexy(group):
    if group == LAYOUT:
        layout = json.loads(target(group).read_bytes())
        return {"codexy-projects", "codexy-resume", "codexy-schedules"}.issubset(layout_mods(layout))
    if group == SKILL:
        text = contents(target(group / "SKILL.md")) or b""
        return text.splitlines()[:2] == [b"---", b"name: codexy-schedule"]
    marker = group / "mod.json"
    installed = json.loads(contents(target(marker)) or b"{}")
    shipped = json.loads((ROOT / marker).read_bytes())
    if "title" in shipped:
        return installed.get("title") == shipped["title"]
    return installed.get("cloned_from", {}).get("name") == shipped["cloned_from"]["name"]


def merge_keys(original):
    keys = json.loads(original)
    if not isinstance(keys, dict):
        raise ValueError("Herdr keys.json must contain a JSON object.")
    for scope, bindings in json.loads((ROOT / KEYS).read_bytes()).items():
        current = keys.setdefault(scope, {})
        if not isinstance(current, dict):
            raise ValueError(f"{scope} must contain a JSON object.")
        for key, action in bindings.items():
            if key in current and current[key] != action:
                raise ValueError(f"{scope} already binds {key}; nothing was installed.")
            current[key] = action
    if keys == json.loads(original):
        return original
    return (json.dumps(keys, indent=2, ensure_ascii=False) + "\n").encode()


def installation(upgrade, skip_skill):
    original = contents(target(KEYS))
    if original is None:
        raise ValueError(f"Open Herdr once to initialize {APP}, then run this installer again.")
    keys = merge_keys(original)
    changes = {}
    groups = MODS + ([LAYOUT] if skip_skill else [SKILL, LAYOUT])
    for group in groups:
        folder = target(group)
        files = [ROOT / group] if group == LAYOUT else sorted(
            p for p in (ROOT / group).rglob("*")
            if p.name in {"mod.json", "SKILL.md"} or p.suffix in {".py", ".js", ".mjs", ".svg"}
        )
        if folder.exists() and not is_codexy(group):
            raise ValueError(f"{folder} already exists and is not a Codexy installation.")
        for source in files:
            name = source.relative_to(ROOT)
            before, after = contents(target(name)), source.read_bytes()
            if before != after:
                if folder.exists() and not upgrade:
                    raise ValueError(f"{folder} already exists and differs; nothing was installed.")
                changes[name] = (before, after)
    if keys != original:
        changes[KEYS] = (original, keys)
    return changes


def backup(changes):
    parent = APP / "backups"
    parent.mkdir(exist_ok=True)
    folder = Path(tempfile.mkdtemp(prefix="codexy-", dir=parent))
    for name, pair in changes.items():
        for side, data in zip(("before", "after"), pair):
            if data is not None:
                path = folder / side / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_bytes(data)
    return folder


def rollback(folder):
    changed = folder / "after"
    if folder.resolve().parent != (APP / "backups").resolve() or not changed.is_dir():
        raise ValueError("Use the Codexy backup path printed by --upgrade.")
    changes = {}
    for path in changed.rglob("*"):
        if not path.is_file():
            continue
        name = path.relative_to(changed)
        if name not in (KEYS, LAYOUT) and not any(group in name.parents for group in [*MODS, SKILL]):
            raise ValueError(f"Not a Codexy file: {name}")
        original = contents(folder / "before" / name)
        current = contents(target(name))
        if current != original:
            if current != path.read_bytes():
                raise ValueError(f"{name} changed since the upgrade. Nothing was restored.")
            changes[name] = (current, original)
    return changes


def replace(name, expected, data):
    path = target(name)
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=path.parent) as staging:
        temp = Path(staging) / path.name
        if data is not None:
            temp.write_bytes(data)
            if expected is not None:
                temp.chmod(path.stat().st_mode & 0o777)
        if contents(path) != expected:
            raise ValueError(f"{path} changed during installation.")
        if data is not None:
            return temp.replace(path)
        path.unlink()
    for parent in path.parents:
        if parent in (APP / "mods", CODEX / "skills", APP / "layouts") or any(parent.iterdir()):
            break
        parent.rmdir()


def apply(changes):
    written = []
    try:
        for name, (before, after) in changes.items():
            replace(name, before, after)
            written.append(name)
    except (OSError, ValueError):
        for name in reversed(written):
            before, after = changes[name]
            replace(name, after, before)
        raise


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--no-skill", action="store_true", help="Leave the Codex skill untouched.")
    action = parser.add_mutually_exclusive_group()
    action.add_argument("--upgrade", action="store_true", help="Back up and replace existing Codexy files.")
    action.add_argument("--rollback", type=Path, metavar="BACKUP", help="Undo an upgrade using its backup.")
    args = parser.parse_args()
    try:
        if args.rollback:
            if args.no_skill:
                parser.error("Rollback restores the same files as the upgrade. Omit --no-skill.")
            apply(rollback(args.rollback))
            print("Restored Codexy Herdr.")
        else:
            changes = installation(args.upgrade, args.no_skill)
            if args.upgrade and changes:
                print(f"Backup: {backup(changes)}", flush=True)
            apply(changes)
            print("Installed Codexy Herdr. Select it with: herdr-app do layout.switch --name codexy-herdr")
    except (OSError, ValueError) as error:
        parser.exit(1, f"{error}\n")
