import json
import os
import sqlite3
from urllib.parse import quote

from . import HOME
from .automation import digest, parse_toml

CODEX = os.environ.get("CODEX_HOME") or os.path.join(HOME, ".codex")
DB = os.path.join(CODEX, "sqlite", "codex.db")
ROOT = os.path.join(CODEX, "automations")


def rows(path, query, args=()):
    db = sqlite3.connect(f"file:{quote(path)}?mode=ro", uri=True, timeout=1)
    db.row_factory = sqlite3.Row
    try:
        return [dict(r) for r in db.execute(query, args)]
    finally:
        db.close()


def thread_index():
    """Thread names by id and ids by name, from Codex's own index (later lines win)."""
    names, updated = {}, {}
    try:
        with open(os.path.join(CODEX, "session_index.jsonl"), encoding="utf-8") as f:
            for line in f:
                try:
                    entry = json.loads(line)
                    names[entry["id"]] = entry["thread_name"]
                    updated[entry["id"]] = entry.get("updated_at")
                except (ValueError, KeyError, TypeError):
                    continue
    except OSError:
        pass
    return names, updated


def codex_runs(errors):
    if not os.path.exists(DB):
        return {}
    try:
        found = rows(DB, "select id, name, prompt, status, kind, rrule, next_run_at, last_run_at, cwds, target_thread_id, notification_policy, account_id from automations")
    except sqlite3.Error as e:
        errors.append(f"Codex automations: {e}")
        return {}
    return {r["id"]: r for r in found}


def codex_automations(errors, names):
    """By the app's rule: a folder with an automation.toml is a task, and a database row with no file
    does nothing. The row says only when it last ran and runs next, unless it's held by an account."""
    runs, found = codex_runs(errors), []
    for task in sorted(os.listdir(ROOT)) if os.path.isdir(ROOT) else []:
        try:
            with open(os.path.join(ROOT, task, "automation.toml"), encoding="utf-8", newline="") as f:
                text = f.read()
        except OSError:
            continue
        data, broken = parse_toml(text)
        if data is None:
            errors.append(f"Codex automation {task}: its file can't be read")
            continue
        status = "PAUSED" if data.get("status") == "DISABLED" else data.get("status")
        if status == "DELETED":
            continue
        run = runs.get(task, {})
        found.append({
            "id": task, "sha": digest(text), "broken": broken, "name": data.get("name") or task, "prompt": data.get("prompt") or "",
            "status": status, "kind": data.get("kind"), "rrule": data.get("rrule"), "target_thread_id": data.get("target_thread_id"),
            "thread_name": names.get(data.get("target_thread_id")), "cwds": data.get("cwds") or [],
            "notification_policy": data.get("notification_policy"), "synced": run.get("status") == status,
            "next_run_at": run.get("next_run_at"), "last_run_at": run.get("last_run_at"),
        })
    for task, run in runs.items():
        if run.get("account_id") and run.get("status") != "DELETED" and not any(a["id"] == task for a in found):
            try:
                cwds = json.loads(run["cwds"] or "[]")
            except ValueError:
                cwds = []
            found.append({**{k: run[k] for k in ("id", "name", "prompt", "status", "kind", "rrule", "target_thread_id", "notification_policy", "next_run_at", "last_run_at")},
                          "hosted": True, "synced": True, "cwds": cwds, "thread_name": names.get(run["target_thread_id"])})
    return found


def threads(wanted):
    names, updated = thread_index()
    found = {name: [] for name in wanted}
    for thread, name in names.items():
        if name in found:
            found[name].append({"id": thread, "updated_at": updated.get(thread)})
    for items in found.values():
        items.sort(key=lambda t: t["updated_at"] or "", reverse=True)
    return found


def pending(thread):
    path = os.path.join(CODEX, "queue_1.sqlite")
    if not os.path.exists(path):
        return {"pending": 0}
    return {"pending": rows(path, "select count(*) as n from queued_items where thread_id = ?", (thread,))[0]["n"]}
