#!/usr/bin/env python3
"""Install the Codexy layout, its mods and the optional companion Codex skill."""
import argparse
import json
import os
from pathlib import Path
import shutil
import tempfile


ROOT = Path(__file__).resolve().parent


def install(skip_skill):
    config = Path(os.environ.get("XDG_CONFIG_HOME") or Path.home() / ".config")
    app = Path(os.environ.get("HERDR_APP_HOME") or config / "herdr-app")
    codex = Path(os.environ.get("CODEX_HOME") or Path.home() / ".codex")
    pairs = [(p, app / "mods" / p.name) for p in sorted((ROOT / "mods").iterdir()) if p.is_dir()]
    if not skip_skill:
        skill = ROOT / "skills" / "codexy-schedule"
        pairs.append((skill, codex / "skills" / skill.name))
    layout = Path("layouts/codexy-herdr.json")
    pairs.append((ROOT / layout, app / layout))

    key_path = app / "keys.json"
    if not key_path.is_file():
        raise ValueError(f"Open Herdr once to initialize {app}, then run this installer again.")
    original = key_path.read_bytes()
    keys = json.loads(original)
    if not isinstance(keys, dict):
        raise ValueError("Herdr keys.json must contain a JSON object.")
    for scope, bindings in json.loads((ROOT / "keys.json").read_bytes()).items():
        target = keys.setdefault(scope, {})
        if not isinstance(target, dict):
            raise ValueError(f"{scope} must contain a JSON object in {key_path}.")
        for key, action in bindings.items():
            if key in target and target[key] != action:
                raise ValueError(f"{scope} already binds {key}; nothing was installed.")
            target[key] = action

    pending = []
    for source, target in pairs:
        files = sorted(p.relative_to(source) for p in source.iterdir() if p.is_file() and p.name not in {"gpui-kit.d.ts", "jsconfig.json"}) if source.is_dir() else [Path(".")]
        if target.exists() or target.is_symlink():
            if target.is_symlink() or source.is_dir() != target.is_dir() or not all(
                (target / name if source.is_dir() else target).is_file()
                and not (target / name if source.is_dir() else target).is_symlink()
                and (source / name if source.is_dir() else source).read_bytes()
                == (target / name if source.is_dir() else target).read_bytes()
                for name in files
            ):
                raise ValueError(f"{target} already exists and differs; nothing was installed.")
            continue
        pending.append((source, target, files))

    created = []
    try:
        for source, target, files in pending:
            target.parent.mkdir(parents=True, exist_ok=True)
            if source.is_dir():
                target.mkdir()
                created.append(target)
                for name in files:
                    shutil.copyfile(source / name, target / name)
            else:
                with target.open("xb") as handle:
                    created.append(target)
                    handle.write(source.read_bytes())
        if keys != json.loads(original):
            with tempfile.NamedTemporaryFile(dir=key_path.parent, delete=False) as handle:
                temporary = Path(handle.name)
            try:
                temporary.write_text(json.dumps(keys, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
                if key_path.read_bytes() != original:
                    raise ValueError("Herdr keys changed during installation; try again.")
                temporary.replace(key_path.resolve())
            finally:
                temporary.unlink(missing_ok=True)
    except (OSError, ValueError):
        for path in reversed(created):
            if path.is_dir():
                shutil.rmtree(path)
            else:
                path.unlink()
        raise
    print("Installed Codexy Herdr. Select it with: herdr-app do layout.switch --name codexy-herdr")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--no-skill", action="store_true", help="Leave the Codex skill directory untouched.")
    try:
        install(parser.parse_args().no_skill)
    except (OSError, ValueError) as error:
        parser.exit(1, f"{error}\n")
