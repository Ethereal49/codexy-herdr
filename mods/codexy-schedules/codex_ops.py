#!/usr/bin/env python3
"""Changes a Codex app automation the way the app itself would, because it offers no other way in.

The app keeps a task's settings in ~/.codex/automations/<id>/automation.toml and rereads that file
every 30 seconds to 5 minutes, then copies an active task's changes into its database. So settings are changed in
the file and only the run times in the database. Each write names the file's hash from when it was
read, and is checked before it lands, so a stale panel or a bad edit leaves the file alone.

  codex_ops.py pause <id> <sha>            stop it running
  codex_ops.py resume <id> <sha>           let it run again; the app works out when
  codex_ops.py edit <id> <sha> <json>      set any of name, prompt, rrule, notification_policy
  codex_ops.py repair <id> <sha>           make a file the app can't parse readable again
  codex_ops.py delete <id> <sha>           remove it, keeping a copy under schedules/removed
  codex_ops.py run <id> [sha]              run it now, leaving its state and schedule alone
"""
import json
import os
import re
import shutil
import sqlite3
import subprocess
import sys
import time
import uuid
from contextlib import closing
from pathlib import Path

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from sources import HOME, running
from sources.automation import digest, heal, parse_toml, strict_toml
from sources.codex import DB, ROOT

APP = os.environ.get("HERDR_APP_HOME") or os.path.join(os.environ.get("XDG_CONFIG_HOME") or os.path.join(HOME, ".config"), "herdr-app")
STATE = os.path.join(APP, HERE.name)
EDITABLE = {"name", "prompt", "rrule", "notification_policy"}
STATUSES = {"pause": "PAUSED", "resume": "ACTIVE"}


class Refused(Exception):
    pass


def now_ms():
    return int(time.time() * 1000)


def quote(text):
    """A one-line TOML string, as the app writes them. It leaves other control characters raw, which its own parser then rejects."""
    out = text.replace("\\", "\\\\").replace("\n", "\\n").replace("\r", "\\r").replace("\t", "\\t").replace('"', '\\"')
    return '"' + "".join(f"\\u{ord(c):04X}" if ord(c) < 32 or ord(c) == 127 else c for c in out) + '"'


def path_of(task):
    if not task or task in (".", "..") or "/" in task or "\\" in task:
        raise Refused(f"Not an automation id: {task!r}")
    return os.path.join(ROOT, task, "automation.toml")


def raw(task, sha=None):
    try:
        with open(path_of(task), encoding="utf-8", newline="") as f:
            text = f.read()
    except OSError:
        raise Refused(f"{task} is no longer in the Codex app") from None
    if sha is not None and digest(text) != sha:
        raise Refused(f"{task} changed since this panel read it. Look again and retry.")
    return text


def read(task, sha=None):
    """(the raw text, its settings, whether the app can't parse the file as it stands)."""
    text = raw(task, sha)
    data, broken = parse_toml(text)
    if data is None:
        raise Refused(f"{task}: its file can't be read, even with its strings repaired")
    return text, data, broken


def set_keys(text, changes):
    """Rewrites only the lines for these keys. A value of None removes the key."""
    lines = text.split("\n")
    for key, value in changes.items():
        line = None if value is None else f"{key} = {value}" if isinstance(value, int) else f"{key} = {quote(value)}"
        at = next((i for i, l in enumerate(lines) if l.startswith(f"{key} = ")), None)
        if at is not None and line is None:
            del lines[at]
        elif at is not None:
            lines[at] = line
        elif line is not None:
            before = next((i for i, l in enumerate(lines) if l.startswith("created_at = ")), len(lines))
            lines.insert(before, line)
    return "\n".join(lines)


def write(task, text, data, changes):
    """Lands the change only if the result parses to the old settings plus exactly these changes."""
    stamped = {**changes, "updated_at": now_ms()}
    result = set_keys(text, stamped)
    want = {k: v for k, v in {**data, **stamped}.items() if v is not None}
    try:
        same = strict_toml(result) == want
    except ValueError:
        same = False
    if not same:
        raise Refused(f"{task}: left alone, because the edit would have changed more than it should")
    path = path_of(task)
    tmp = os.path.join(os.path.dirname(path), f".automation.toml.tmp-{now_ms()}-{uuid.uuid4()}")
    with open(tmp, "w", encoding="utf-8", newline="") as f:
        f.write(result)
    os.replace(tmp, path)


def open_runs():
    return sqlite3.connect(Path(DB).as_uri() + "?mode=rw", uri=True, timeout=5)


def change_runs(sql, args):
    with closing(open_runs()) as db, db:
        return db.execute(sql, args).rowcount


def set_status(task, sha, status):
    text, data, broken = read(task, sha)
    if broken:
        raise Refused(f"{task}: the app can't read this file. Fix the file first.")
    if status == "PAUSED":
        # The app ignores paused files. Clear the old turn or it will fire on resume.
        with closing(open_runs()) as db, db:
            db.execute("update automations set status = 'PAUSED', next_run_at = null, next_run_nominal_at = null where id = ?", (task,))
            if data.get("status") != status:
                write(task, text, data, {"status": status})
    elif data.get("status") != status:
        write(task, text, data, {"status": status})
    return {"status": status}


def edit(task, sha, changes):
    unknown = set(changes) - EDITABLE
    if unknown:
        raise Refused(f"Can't set {sorted(unknown)} here")
    if not str(changes.get("name", "x")).strip() or not str(changes.get("prompt", "x")).strip() or not str(changes.get("rrule", "x")).strip():
        raise Refused("Name, instructions and schedule can't be empty")
    if changes.get("notification_policy") not in (None, "failed_runs_only"):
        raise Refused("Unknown notification policy")
    text, data, broken = read(task, sha)
    if broken:
        raise Refused(f"{task}: the app can't read this file. Fix the file first.")
    if any(data.get(k) != v for k, v in changes.items()):
        write(task, text, data, changes)
    return {"edited": True}


def repair(task, sha):
    text, data, broken = read(task, sha)
    if not broken:
        return {"repaired": False}
    write(task, heal(text), data, {})
    return {"repaired": True}


def delete(task, sha):
    raw(task, sha)
    folder = os.path.dirname(path_of(task))
    copy = os.path.join(STATE, "removed", f"{task}-{now_ms()}")
    shutil.copytree(folder, copy)
    with closing(open_runs()) as db, db:
        db.execute("delete from automations where id = ?", (task,))
        raw(task, sha)
        shutil.rmtree(folder)
    return {"deleted": True, "copy": copy}


def heartbeat(task, prompt, now):
    """The message the app sends, word for word."""
    stamp = time.strftime("%Y-%m-%dT%H:%M:%S", time.gmtime(now / 1000)) + f".{now % 1000:03d}Z"
    return f"<heartbeat>\n  <automation_id>{task}</automation_id>\n  <current_time_iso>{stamp}</current_time_iso>\n  <instructions>\n{prompt}\n  </instructions>\n</heartbeat>\n"


def run(task, sha=None):
    """Into the thread's queue, whatever state the task is in. Whoever has the thread takes it: the app
    or a terminal when it's free, and the daemon straight away if nobody has it. Asking the app's own
    scheduler left a thread the app hadn't opened waiting 5 minutes once and over 10 another time."""
    _, data, broken = read(task, sha)
    if broken:
        raise Refused(f"{task}: the app can't read this file. Fix the file first.")
    if data.get("kind") == "heartbeat" and data.get("target_thread_id"):
        return queue(task, data, now_ms())
    # No thread to queue for: the task starts its own session, which only the app's scheduler does.
    # Clearing the nominal time stops the app skipping the run that was already scheduled next.
    if data.get("status") != "ACTIVE":
        raise Refused(f"{task} starts its own session, which only the ChatGPT app can do. Resume it first.")
    if not running("ChatGPT"):
        raise Refused(f"{task} starts its own session, which only the ChatGPT app can do. Open the app and retry.")
    if not change_runs("update automations set next_run_at = ?, next_run_nominal_at = null where id = ?", (now_ms(), task)):
        raise Refused(f"{task}: the app hasn't taken this task in yet. Try again in a few minutes.")
    return {"via": "app"}


def queue(task, data, now):
    thread = data["target_thread_id"]
    if not re.fullmatch(r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}", str(thread), re.I):
        raise Refused("Invalid Codex thread ID")
    sent = subprocess.run(["codex", "queue", "--thread", thread, "--message", heartbeat(task, data.get("prompt", ""), now), "--resume"], capture_output=True, text=True, timeout=60)
    if sent.returncode != 0:
        raise Refused((sent.stderr or sent.stdout).strip()[:300] or "codex queue failed")
    try:
        change_runs("update automations set last_run_at = ? where id = ?", (now, task))
    except sqlite3.Error as e:
        return {"via": "queue", "warning": f"Queued, but the run time was not recorded: {e}"}
    if sent.stderr.strip():
        return {"via": "queue", "stderr": sent.stderr.strip()[:300]}
    return {"via": "queue"}


def main(argv):
    command = argv[1] if len(argv) > 1 else ""
    try:
        if command in STATUSES:
            result = set_status(argv[2], argv[3], STATUSES[command])
        elif command == "edit":
            result = edit(argv[2], argv[3], json.loads(argv[4]))
        elif command == "repair":
            result = repair(argv[2], argv[3])
        elif command == "delete":
            result = delete(argv[2], argv[3])
        elif command == "run":
            result = run(*argv[2:])
        else:
            sys.exit(__doc__)
    except Refused as e:
        sys.exit(str(e))
    except (OSError, sqlite3.Error, subprocess.SubprocessError) as e:
        sys.exit(f"Codex automation: {e}")
    json.dump(result, sys.stdout, ensure_ascii=False)


if __name__ == "__main__":
    main(sys.argv)
