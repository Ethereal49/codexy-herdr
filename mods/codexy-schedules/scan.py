#!/usr/bin/env python3
"""Prints, as JSON, what Codex and Claude Code have scheduled on this machine. Reads only.

  scan.py all                  every task it can find
  scan.py threads '["name"]'   the Codex threads with those names, newest first
  scan.py thread <id>          a Codex thread's name now
  scan.py pending <thread>     messages queued for a thread and not picked up yet
"""
import glob
import hashlib
import json
import os
import re
import sqlite3
import subprocess
import sys
from datetime import datetime
from urllib.parse import quote

HOME = os.path.expanduser("~")
CODEX = os.environ.get("CODEX_HOME") or os.path.join(HOME, ".codex")
CLAUDE = os.environ.get("CLAUDE_CONFIG_DIR") or os.path.join(HOME, ".claude")
CLAUDE_APP = os.path.join(HOME, "Library", "Application Support", "Claude")


def rows(path, query, args=()):
    db = sqlite3.connect(f"file:{quote(path)}?mode=ro", uri=True, timeout=1)
    db.row_factory = sqlite3.Row
    try:
        return [dict(r) for r in db.execute(query, args)]
    finally:
        db.close()


def running(process):
    try:
        return subprocess.run(["pgrep", "-x", process], capture_output=True, timeout=5).returncode == 0
    except (OSError, subprocess.SubprocessError):
        return None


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


def digest(text):
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


class Toml:
    """The TOML these files can hold, with TOML's rules for what a string may contain: the app drops a
    file its parser rejects, so this has to reject it too. Python only has a parser from 3.11, and the
    python3 Herdr finds can be older. Anything else, such as a table header, is an error, not a guess."""

    ESCAPES = {"b": "\b", "t": "\t", "n": "\n", "f": "\f", "r": "\r", '"': '"', "\\": "\\"}

    def __init__(self, text):
        self.s, self.i = text.replace("\r\n", "\n"), 0

    def fail(self, why):
        raise ValueError(f"{why} at offset {self.i}")

    def at(self, text):
        return self.s.startswith(text, self.i)

    def more(self):
        return self.i < len(self.s)

    def blank(self, lines=False):
        while self.more():
            c = self.s[self.i]
            if c in " \t" or (lines and c == "\n"):
                self.i += 1
            elif c == "#":
                while self.more() and self.s[self.i] != "\n":
                    self.i += 1
            else:
                break

    def legal(self, c, lines=False):
        if (ord(c) < 32 and c != "\t" and not (lines and c == "\n")) or ord(c) == 127:
            self.fail("a control character in a string")

    def escape(self):
        c = self.s[self.i + 1:self.i + 2]
        if c in self.ESCAPES and c:
            self.i += 2
            return self.ESCAPES[c]
        size = {"u": 4, "U": 8}.get(c)
        digits = self.s[self.i + 2:self.i + 2 + size] if size else ""
        if not size or not re.fullmatch(r"[0-9A-Fa-f]+", digits) or len(digits) != size:
            self.fail("a bad escape")
        code = int(digits, 16)
        if code > 0x10FFFF or 0xD800 <= code <= 0xDFFF:
            self.fail("a bad escape")
        self.i += 2 + size
        return chr(code)

    def basic(self):
        self.i += 1
        out = []
        while True:
            if not self.more():
                self.fail("an unclosed string")
            c = self.s[self.i]
            if c == '"':
                self.i += 1
                return "".join(out)
            if c == "\\":
                out.append(self.escape())
                continue
            self.legal(c)
            out.append(c)
            self.i += 1

    def long(self, quote):
        self.i += 3
        if self.at("\n"):
            self.i += 1
        out = []
        while True:
            if not self.more():
                self.fail("an unclosed string")
            if self.at(quote * 3):
                self.i += 3
                for _ in range(2):
                    if self.at(quote):
                        out.append(quote)
                        self.i += 1
                return "".join(out)
            c = self.s[self.i]
            if quote == '"' and c == "\\":
                gap = re.compile(r"\\[ \t]*\n\s*").match(self.s, self.i)
                if gap:
                    self.i = gap.end()
                else:
                    out.append(self.escape())
                continue
            self.legal(c, lines=True)
            out.append(c)
            self.i += 1

    def literal(self):
        self.i += 1
        start = self.i
        while self.more() and self.s[self.i] != "'":
            self.legal(self.s[self.i])
            self.i += 1
        if not self.more():
            self.fail("an unclosed string")
        self.i += 1
        return self.s[start:self.i - 1]

    def string(self):
        if self.at('"""'):
            return self.long('"')
        if self.at("'''"):
            return self.long("'")
        return self.basic() if self.at('"') else self.literal()

    def key(self):
        if self.at('"') or self.at("'"):
            return self.basic() if self.at('"') else self.literal()
        found = re.compile(r"[A-Za-z0-9_-]+").match(self.s, self.i)
        if not found:
            self.fail("expected a key")
        self.i = found.end()
        return found.group()

    def pair(self, into):
        key = self.key()
        self.blank()
        if not self.at("="):
            self.fail("expected =")
        self.i += 1
        self.blank()
        if key in into:
            self.fail(f"{key} given twice")
        into[key] = self.value()

    def array(self):
        self.i += 1
        out = []
        while True:
            self.blank(lines=True)
            if self.at("]"):
                self.i += 1
                return out
            out.append(self.value())
            self.blank(lines=True)
            if self.at(","):
                self.i += 1
            elif not self.at("]"):
                self.fail("expected , or ]")

    def table(self):
        self.i += 1
        out = {}
        self.blank()
        if self.at("}"):
            self.i += 1
            return out
        while True:
            self.pair(out)
            self.blank()
            if self.at("}"):
                self.i += 1
                return out
            if not self.at(","):
                self.fail("expected , or }")
            self.i += 1
            self.blank()

    def value(self):
        if self.at('"') or self.at("'"):
            return self.string()
        if self.at("["):
            return self.array()
        if self.at("{"):
            return self.table()
        word = re.compile(r"[^ \t\n,\]}#]*").match(self.s, self.i)
        self.i = word.end()
        if word.group() in ("true", "false"):
            return word.group() == "true"
        if re.fullmatch(r"[+-]?(0|[1-9](_?[0-9])*)", word.group()):
            return int(word.group().replace("_", ""))
        self.fail("an unsupported value")

    def document(self):
        out = {}
        while True:
            self.blank(lines=True)
            if not self.more():
                return out
            if self.at("["):
                self.fail("a table, which these files don't use")
            self.pair(out)
            self.blank()
            if self.more() and not self.at("\n"):
                self.fail("expected a new line")


def strict_toml(text):
    return Toml(text).document()


def heal(text):
    """Escapes what TOML forbids raw inside a one-line string: the mistake a hand-edited file makes."""
    out, inside, escaped = [], False, False
    for c in text:
        if inside:
            if escaped:
                escaped = False
            elif c == "\\":
                escaped = True
            elif c == '"':
                inside = False
            elif c in "\n\r\t":
                out.append({"\n": "\\n", "\r": "\\r", "\t": "\\t"}[c])
                continue
        elif c == '"':
            inside = True
        out.append(c)
    return "".join(out)


def parse_toml(text):
    """(its settings, whether the file itself is invalid). The app drops a task whose file is invalid."""
    try:
        return strict_toml(text), False
    except ValueError:
        pass
    try:
        return strict_toml(heal(text)), True
    except ValueError:
        return None, True


def codex_runs(errors):
    path = os.path.join(CODEX, "sqlite", "codex.db")
    if not os.path.exists(path):
        return {}
    try:
        found = rows(path, "select id, name, prompt, status, kind, rrule, next_run_at, last_run_at, cwds, target_thread_id, notification_policy, account_id from automations")
    except sqlite3.Error as e:
        errors.append(f"Codex automations: {e}")
        return {}
    return {r["id"]: r for r in found}


def codex_automations(errors, names):
    """By the app's rule: a folder with an automation.toml is a task, and a database row with no file
    does nothing. The row says only when it last ran and runs next, unless it's held by an account."""
    runs, found = codex_runs(errors), []
    root = os.path.join(CODEX, "automations")
    for task in sorted(os.listdir(root)) if os.path.isdir(root) else []:
        try:
            with open(os.path.join(root, task, "automation.toml"), encoding="utf-8", newline="") as f:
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


def scan_all():
    errors = []
    names, _ = thread_index()
    return {
        "apps": {"codex": running("ChatGPT"), "claude": running("Claude")},
        "codex": codex_automations(errors, names),
        "claudeApp": claude_app_tasks(errors),
        "claudeSessions": claude_session_jobs(errors),
        "errors": errors,
    }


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


def main(argv):
    command = argv[1] if len(argv) > 1 else "all"
    if command == "all":
        result = scan_all()
    elif command == "threads":
        result = threads(json.loads(argv[2]))
    elif command == "thread":
        result = {"name": thread_index()[0].get(argv[2])}
    elif command == "pending":
        result = pending(argv[2])
    else:
        sys.exit(f"unknown command: {command}")
    json.dump(result, sys.stdout, ensure_ascii=False)


if __name__ == "__main__":
    main(sys.argv)
