#!/usr/bin/env python3
"""Build, install, register or uninstall the macOS herdr:// URL Handler app."""
from __future__ import annotations

import argparse
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
from xml.sax.saxutils import escape

ROOT = Path(__file__).resolve().parent
APP_NAME = "Herdr URL Handler.app"
LSREGISTER = (
    "/System/Library/Frameworks/CoreServices.framework/Frameworks/"
    "LaunchServices.framework/Support/lsregister"
)


def find_swiftc() -> str:
    try:
        res = subprocess.run(
            ["xcrun", "--find", "swiftc"],
            capture_output=True,
            text=True,
            timeout=10,
        )
    except (OSError, subprocess.TimeoutExpired) as exc:
        raise RuntimeError(
            f"Could not run xcrun to locate swiftc: {exc}. "
            "Install Xcode Command Line Tools with: xcode-select --install"
        ) from exc
    path = res.stdout.strip()
    if res.returncode != 0 or not path:
        detail = res.stderr.strip() or "swiftc not found"
        raise RuntimeError(
            f"Swift compiler unavailable ({detail}). "
            "Install Xcode Command Line Tools with: xcode-select --install"
        )
    return path


def resolve_python_executable() -> str:
    candidates = [sys.executable, shutil.which("python3"), "/usr/bin/python3"]
    for raw in candidates:
        if not raw:
            continue
        real = os.path.realpath(raw)
        if os.path.isfile(real) and os.access(real, os.X_OK):
            return real
        if os.path.isfile(raw) and os.access(raw, os.X_OK):
            return raw
    return "/usr/bin/python3"


def run_lsregister(flag: str, app_path: Path, *, check: bool) -> None:
    if not os.path.isfile(LSREGISTER):
        if check:
            raise RuntimeError(f"LaunchServices tool not found: {LSREGISTER}")
        return
    res = subprocess.run(
        [LSREGISTER, flag, str(app_path)],
        capture_output=True,
        text=True,
        timeout=15,
    )
    if check and res.returncode != 0:
        detail = res.stderr.strip() or res.stdout.strip() or f"lsregister exited {res.returncode}"
        raise RuntimeError(f"Failed to register URL handler: {detail}")


def uninstall(app_dir: Path, *, register: bool) -> int:
    app_path = app_dir / APP_NAME
    if app_path.is_symlink():
        print(f"Refusing to remove symbolic link: {app_path}", file=sys.stderr)
        return 1
    if app_path.exists():
        if register:
            run_lsregister("-u", app_path, check=False)
        shutil.rmtree(app_path)
        print(f"Removed {app_path}")
    else:
        print(f"Not installed: {app_path}")
    return 0


def install(app_dir: Path, *, register: bool) -> int:
    if sys.platform != "darwin":
        print("Herdr URL Handler is only supported on macOS.", file=sys.stderr)
        return 1

    swift_src = ROOT / "HerdrURLHandler.swift"
    dispatch_src = ROOT / "dispatch.py"
    plist_src = ROOT / "Info.plist.in"
    for req in (swift_src, dispatch_src, plist_src):
        if not req.is_file():
            print(f"Missing required source file: {req}", file=sys.stderr)
            return 1

    try:
        swiftc = find_swiftc()
    except RuntimeError as exc:
        print(str(exc), file=sys.stderr)
        return 1

    app_dir.mkdir(parents=True, exist_ok=True)
    app_path = app_dir / APP_NAME
    if app_path.is_symlink():
        print(f"Refusing to replace symbolic link: {app_path}", file=sys.stderr)
        return 1

    python_exe = resolve_python_executable()
    plist_text = plist_src.read_text(encoding="utf-8").replace(
        "@PYTHON_EXECUTABLE@", escape(python_exe)
    )

    stage = Path(tempfile.mkdtemp(prefix=".herdr-url-handler-", dir=app_dir))
    backup = stage / "previous.app"
    moved_old = False
    try:
        staged_app = stage / APP_NAME
        macos_dir = staged_app / "Contents" / "MacOS"
        resources_dir = staged_app / "Contents" / "Resources"
        macos_dir.mkdir(parents=True)
        resources_dir.mkdir(parents=True)

        binary_path = macos_dir / "HerdrURLHandler"
        res = subprocess.run(
            [swiftc, "-O", "-framework", "AppKit", "-o", str(binary_path), str(swift_src)],
            capture_output=True,
            text=True,
            timeout=120,
        )
        if res.returncode != 0:
            detail = res.stderr.strip() or res.stdout.strip() or f"swiftc exited {res.returncode}"
            print(f"Failed to compile HerdrURLHandler.swift:\n{detail}", file=sys.stderr)
            return 1
        os.chmod(binary_path, 0o755)

        dispatch_dst = resources_dir / "dispatch.py"
        shutil.copy2(dispatch_src, dispatch_dst)
        os.chmod(dispatch_dst, 0o755)

        (staged_app / "Contents" / "Info.plist").write_text(plist_text, encoding="utf-8")

        if app_path.exists():
            os.replace(app_path, backup)
            moved_old = True
        os.replace(staged_app, app_path)
        moved_old = False
    except Exception as exc:
        if moved_old and backup.exists() and not app_path.exists():
            os.replace(backup, app_path)
        print(f"Failed to install {APP_NAME}: {exc}", file=sys.stderr)
        return 1
    finally:
        shutil.rmtree(stage, ignore_errors=True)

    if register:
        try:
            run_lsregister("-f", app_path, check=True)
        except RuntimeError as exc:
            print(str(exc), file=sys.stderr)
            return 1

    print(f"Installed {app_path}")
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--app-dir",
        type=Path,
        default=Path.home() / "Applications",
        help="Directory where Herdr URL Handler.app will be installed (default: ~/Applications)",
    )
    parser.add_argument(
        "--no-register",
        action="store_true",
        help="Skip LaunchServices registration (useful for isolated tests)",
    )
    parser.add_argument(
        "--uninstall",
        action="store_true",
        help="Unregister and remove Herdr URL Handler.app",
    )
    args = parser.parse_args(argv)
    app_dir = args.app_dir.expanduser()
    if args.uninstall:
        return uninstall(app_dir, register=not args.no_register)
    return install(app_dir, register=not args.no_register)


if __name__ == "__main__":
    raise SystemExit(main())
