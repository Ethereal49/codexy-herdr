"""Execute one claimed run. No timers, terminal input or access to provider credentials."""
import json
import os
import re
import shlex
import signal
import subprocess
import sys
import tempfile
import time
from pathlib import Path

CHECK_SECONDS = 15
AGENT_SECONDS = 9 * 60
OUTPUT_CHARS = 16000


def now():
    return int(time.time() * 1000)


def invoke(argv, folder, timeout, stdin=None, stdout=subprocess.DEVNULL):
    with subprocess.Popen(argv, cwd=folder, start_new_session=True, stdout=stdout, stderr=subprocess.DEVNULL,
                          stdin=subprocess.PIPE if stdin is not None else subprocess.DEVNULL) as process:
        try:
            process.communicate(stdin, timeout=timeout)
        except subprocess.TimeoutExpired:
            os.killpg(process.pid, signal.SIGKILL)
            raise
        return process.returncode


def check(command, cwd):
    try:
        argv = shlex.split(command)
        if not argv:
            raise ValueError("Empty command")
        code = invoke(argv, cwd, CHECK_SECONDS)
        if code:
            return dict(result="skipped", detail=f"Precheck: exit {code}", checkError=code != 1)
    except subprocess.TimeoutExpired:
        return dict(result="skipped", detail=f"Precheck timed out after {CHECK_SECONDS}s", checkError=True)
    except (ValueError, OSError) as e:
        return dict(result="skipped", detail=f"Precheck: {e}", checkError=True)


def command(task, target):
    agent, prompt = task["agent"], task["prompt"]
    if agent == "codex":
        argv = ["codex", "exec", "--json", "--skip-git-repo-check"]
    elif agent == "agy":
        argv = ["agy", "--input-format", "stream-json", "--output-format", "stream-json"]
        prompt = json.dumps({"event": "user", "message": {"content": prompt}}) + "\n"
    elif agent == "claude":
        argv = ["claude", "-p", "--output-format", "json"]
    elif agent == "pi":
        argv = ["pi", "-p", "--mode", "json"]
    else:
        raise ValueError("Unknown agent")
    if target:
        argv += [{"pi": "--session", "claude": "--resume", "agy": "--conversation"}[agent],
                 target["file"] if agent == "pi" else task["thread"]]
    if task.get("model"):
        if task["model"].startswith("-") or "\n" in task["model"]:
            raise ValueError("Invalid model name")
        argv += ["--model", task["model"]]
    effort = task.get("effort")
    if effort:
        if not re.fullmatch("[a-z]+", effort):
            raise ValueError("Invalid effort")
        if agent == "codex":
            argv += ["-c", f'model_reasoning_effort="{effort}"']
        else:
            argv += ["--thinking" if agent == "pi" else "--effort", effort]
    if agent == "codex":
        argv.append("-")
    return argv, prompt.encode("utf-8")


def reply(agent, lines, expected):
    sid = text = success = None
    for line in lines:
        try:
            event = json.loads(line)
        except ValueError:
            continue
        if not isinstance(event, dict):
            continue
        kind = event.get("type")
        if agent == "codex":
            if kind == "thread.started":
                sid = event.get("thread_id")
            item = event.get("item")
            if kind == "item.completed" and isinstance(item, dict) and item.get("type") == "agent_message":
                text = item.get("text")
            if kind in ("turn.completed", "turn.failed"):
                success = kind == "turn.completed"
        elif agent == "pi":
            if kind == "session":
                sid = event.get("id")
            msg = event.get("message")
            if kind == "message_end" and isinstance(msg, dict) and msg.get("role") == "assistant":
                success = msg.get("stopReason") == "stop"
                text = "\n".join(c["text"] for c in msg.get("content") or []
                                 if isinstance(c, dict) and c.get("type") == "text" and isinstance(c.get("text"), str))
        elif agent == "agy" and event.get("event") == "result" and isinstance(event.get("result"), dict):
            result = event["result"]
            sid, text = result.get("conversation_id"), result.get("response")
            success = result["status"] == "SUCCESS" if result.get("status") else None
        elif agent == "claude" and kind == "result":
            sid, text = event.get("session_id"), event.get("result")
            success = not event["is_error"] if isinstance(event.get("is_error"), bool) else None
    if not isinstance(sid, str) or not sid or (expected and sid != expected):
        return dict(result="unknown", detail="Could not verify the returned session ID. Check the agent before retrying.")
    if not success or not isinstance(text, str) or not text.strip():
        return dict(result="failed" if success is False else "unknown", sessionId=sid, detail="No successful final response.")
    return dict(result="completed", sessionId=sid, output=text[:OUTPUT_CHARS] + ("…" if len(text) > OUTPUT_CHARS else ""))


def execute(root, key, run_id, importer):
    def current():
        with (root / "tasks.json").open(encoding="utf-8") as f:
            return next((t for t in json.load(f)["tasks"] if t["id"] == key), None)

    task = current()
    run = (task.get("runs") or [{}])[0] if task else {}
    if run.get("id") != run_id or run.get("result") != "pending":
        return dict(result="skipped", detail="Run is no longer pending")
    manual = run["scheduledAt"] is None
    if not manual and task["status"] != "active":
        return dict(result="skipped", detail="Schedule paused")
    cwd, agent, mode = task.get("cwd"), task["agent"], task.get("sessionMode", "same")
    if mode not in ("same", "new") or (mode == "same" and not task.get("thread")):
        return dict(result="failed", detail="Missing or invalid session target")
    if not cwd or not os.path.isabs(cwd) or not os.path.isdir(cwd):
        return dict(result="failed", detail="Choose an existing absolute working folder")
    if not manual and task.get("precheck"):
        stopped = check(task["precheck"], cwd)
        if stopped:
            return stopped
    target, expected = None, None
    if mode == "same":
        if agent == "codex":
            return dict(result="ready")  # The caller uses the existing queue transport.
        expected = task["thread"]
        info = subprocess.check_output([sys.executable, "-I", importer, "schedule-target", agent, expected],
                                       stderr=subprocess.DEVNULL, timeout=20)
        target = json.loads(info)
        if not target or os.path.realpath(cwd) != target["cwd"]:
            return dict(result="failed", detail="Saved session or folder no longer matches. No new session was started.")
        if target["busy"]:
            return dict(result="skipped", detail="Session is already open. Close it before retrying.", busy=True)
    if current() != task or (run.get("deadline") and now() >= run["deadline"]):
        return dict(result="skipped", detail="Schedule changed before launch")
    if agent == "pi" and target and not os.path.isfile(target["file"]):
        return dict(result="failed", detail="Pi session file no longer exists")
    argv, prompt = command(task, target)
    started = now()
    with tempfile.TemporaryFile() as output:
        try:
            code = invoke(argv, cwd, AGENT_SECONDS, prompt, output)
        except subprocess.TimeoutExpired:
            return dict(result="unknown", startedAt=started, detail="Agent timed out after 9 minutes. Check the session.")
        if code:
            return dict(result="failed", startedAt=started, detail=f"{agent} exited with code {code}")
        output.seek(0)
        return dict(startedAt=started, **reply(agent, output, expected))


def main(root, key, run_id, importer):
    if not re.fullmatch("[a-z0-9]+", run_id):
        sys.exit("Invalid run ID")
    try:
        result = execute(root, key, run_id, importer)
    except (OSError, subprocess.SubprocessError, ValueError) as e:
        result = dict(result="failed", detail=str(e)[:300])
    if result["result"] != "ready":
        result["endedAt"] = now()
        directory = root / "runs"
        directory.mkdir(mode=0o700, exist_ok=True)
        with tempfile.NamedTemporaryFile(mode="w", dir=directory, delete=False) as f:
            json.dump(result, f)
        os.replace(f.name, directory / (run_id + ".json"))
        result["hasOutput"] = bool(result.pop("output", None))
    json.dump(result, sys.stdout)


if __name__ == "__main__":
    main(Path(sys.argv[1]), *sys.argv[2:])
