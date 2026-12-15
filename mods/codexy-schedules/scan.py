#!/usr/bin/env python3
"""Prints, as JSON, what Codex and Claude Code have scheduled on this machine. Reads only.

  scan.py all                  every task it can find
  scan.py threads '["name"]'   the Codex threads with those names, newest first
  scan.py thread <id>          a Codex thread's name now
  scan.py pending <thread>     messages queued for a thread and not picked up yet
"""
import json
import os
import sys

sys.dont_write_bytecode = True
sys.path.insert(0, os.path.dirname(os.path.realpath(__file__)))
from sources import running
from sources.codex import codex_automations, pending, thread_index, threads
from sources.claude import claude_app_tasks, claude_session_jobs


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
