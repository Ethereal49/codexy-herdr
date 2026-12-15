import glob
import json
import os
from datetime import datetime

from . import HOME

CLAUDE = os.environ.get("CLAUDE_CONFIG_DIR") or os.path.join(HOME, ".claude")
CLAUDE_APP = os.path.join(HOME, "Library", "Application Support", "Claude")


def skill_prompt(path):
    if not path:
        return ""
    file = path if path.endswith(".md") else os.path.join(path, "SKILL.md")
    try:
        with open(file, encoding="utf-8") as f:
            text = f.read()
    except OSError:
        return ""
    if text.startswith("---"):
        end = text.find("\n---", 3)
        if end >= 0:
            text = text[end + 4:]
    return text.strip()


def millis(text):
    try:
        return int(datetime.fromisoformat(str(text).replace("Z", "+00:00")).timestamp() * 1000)
    except ValueError:
        return None


def claude_app_tasks(errors):
    found = []
    for kind in ("claude-code-sessions", "local-agent-mode-sessions"):
        for path in glob.glob(os.path.join(glob.escape(CLAUDE_APP), kind, "*", "*", "scheduled-tasks.json")):
            try:
                with open(path, encoding="utf-8") as f:
                    tasks = json.load(f).get("scheduledTasks", [])
            except (OSError, ValueError) as e:
                errors.append(f"Claude app tasks: {e}")
                continue
            for t in tasks:
                found.append({
                    "id": t.get("id"),
                    "name": t.get("displayName") or t.get("id"),
                    "cron": t.get("cronExpression"),
                    "enabled": bool(t.get("enabled")),
                    "cwd": t.get("cwd"),
                    "lastRunAt": millis(t.get("lastRunAt")) if t.get("lastRunAt") else None,
                    "prompt": skill_prompt(t.get("filePath")),
                })
    return found


def live_claude_sessions():
    for path in glob.glob(os.path.join(glob.escape(CLAUDE), "sessions", "*.json")):
        try:
            with open(path, encoding="utf-8") as f:
                s = json.load(f)
            os.kill(int(s["pid"]), 0)
        except PermissionError:
            pass
        except (OSError, ValueError, KeyError, TypeError):
            continue
        yield s


def transcript_of(session_id):
    found = glob.glob(os.path.join(glob.escape(CLAUDE), "projects", "*", f"{session_id}.jsonl"))
    return max(found, key=os.path.getmtime) if found else None


def session_jobs(session, path):
    """Claude keeps these jobs only in memory, so they're rebuilt from what its session recorded."""
    created, jobs, deleted, wakeup, fires = {}, {}, set(), None, {}
    with open(path, encoding="utf-8", errors="replace") as f:
        for line in f:
            if not any(w in line for w in ('"CronCreate"', '"CronDelete"', '"ScheduleWakeup"', '"nextFireAt"', '"scheduledFor"')):
                continue
            try:
                entry = json.loads(line)
            except ValueError:
                continue
            content = (entry.get("message") or {}).get("content")
            if not isinstance(content, list):
                continue
            for block in content:
                if not isinstance(block, dict):
                    continue
                if block.get("type") == "tool_use":
                    name, args = block.get("name"), block.get("input") or {}
                    if name == "CronCreate":
                        created[block.get("id")] = (args, entry.get("timestamp"))
                    elif name == "CronDelete":
                        deleted.add(args.get("id"))
                    elif name == "ScheduleWakeup":
                        wakeup = None if args.get("stop") else (args, entry.get("timestamp"), block.get("id"))
                elif block.get("type") == "tool_result" and isinstance(entry.get("toolUseResult"), dict) and entry["toolUseResult"].get("scheduledFor"):
                    fires[block.get("tool_use_id")] = entry["toolUseResult"]["scheduledFor"]
                elif block.get("type") == "tool_result" and block.get("tool_use_id") in created:
                    result = entry.get("toolUseResult")
                    if isinstance(result, dict) and result.get("id"):
                        args, stamp = created[block["tool_use_id"]]
                        jobs[result["id"]] = {
                            "kind": "cron",
                            "id": result["id"],
                            "cron": args.get("cron"),
                            "recurring": bool(result.get("recurring", True)),
                            "prompt": str(args.get("prompt") or ""),
                            "createdAt": millis(stamp),
                            "nextFireAt": result.get("nextFireAt"),
                        }
    found = [j for i, j in jobs.items() if i not in deleted]
    if wakeup:
        args, stamp, use = wakeup
        at = millis(stamp)
        # The runtime rounds the delay to its own tick and says when it fires; until that's written, call time plus delay.
        if use in fires or at is not None and isinstance(args.get("delaySeconds"), (int, float)):
            found.append({
                "kind": "wakeup",
                "id": "wakeup",
                "reason": str(args.get("reason") or "")[:120],
                "prompt": str(args.get("prompt") or ""),
                "next": fires.get(use) or at + int(args["delaySeconds"] * 1000),
            })
    label = session.get("name") or session["sessionId"][:8]
    for job in found:
        job.update(sessionId=session["sessionId"], session=label, cwd=session.get("cwd"))
    return found


def claude_session_jobs(errors):
    found = []
    for session in live_claude_sessions():
        path = transcript_of(session.get("sessionId"))
        if not path:
            continue
        try:
            found.extend(session_jobs(session, path))
        except OSError as e:
            errors.append(f"Claude session: {e}")
    return found
