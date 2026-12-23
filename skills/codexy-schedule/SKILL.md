---
name: codexy-schedule
description: "Use when the user asks this Codex session to do something on a schedule or repeatedly: every N minutes, daily at a time, a cron line, a heartbeat, or /loop-style requests. Creates a Herdr schedule that sends the message back into this same thread."
---

# Codexy Schedule

Herdr's `codexy-schedules` mod keeps the clock and sends each run into this thread with `codex queue`. You ask for a schedule by dropping a JSON file in its inbox. Herdr must be open for it to fire; the person sees and manages schedules from the Schedules row in its sidebar.

## Create

1. Confirm `$CODEX_THREAD_ID` is set. If it's empty, stop and tell the person to create the schedule from the panel instead.
2. Choose `schedule`: `5m`, `2h`, `1d`, or a five-field cron line in local time such as `0 9 * * 1-5`. Runs must be at least 5 minutes apart.
3. Write `prompt` so it makes sense on its own later: it arrives as a new message with no reminder of why it was set.
4. Run this, filling in the three values:

```sh
python3 - <<'PY'
import json, os, uuid
home = os.environ.get("HERDR_APP_HOME") or os.path.join(os.environ.get("XDG_CONFIG_HOME") or os.path.expanduser("~/.config"), "herdr-app")
inbox = os.path.join(home, "codexy-schedules", "inbox")
os.makedirs(inbox, exist_ok=True)
task = {
    "name": "SHORT NAME",
    "schedule": "30m",
    "prompt": "WHAT TO DO EACH TIME",
    "thread": os.environ["CODEX_THREAD_ID"],
    "cwd": os.getcwd(),
}
name = uuid.uuid4().hex
with open(os.path.join(inbox, name + ".tmp"), "w", encoding="utf-8") as f:
    json.dump(task, f, ensure_ascii=False)
os.rename(os.path.join(inbox, name + ".tmp"), os.path.join(inbox, name + ".json"))
PY
```

5. Herdr takes the file within 30 seconds and shows a notification. If the file is still there after a minute, Herdr isn't open or the `codexy-herdr` layout isn't showing.
6. Tell the person the schedule, that it has no end date, and that it runs unattended with this session's permissions. They can pause or delete it in Schedules.

## List or delete

Tasks are in `<Herdr app home>/codexy-schedules/tasks.json`; read it, don't edit it. To delete one, drop `{"op": "delete", "id": "<task id>"}` in the inbox the same way.

## When a run arrives

A run looks like `<heartbeat><automation_id>…</automation_id><current_time_iso>…</current_time_iso><instructions>…</instructions></heartbeat>`. Do what the instructions say and report briefly. If there's nothing new, say so in one line.
