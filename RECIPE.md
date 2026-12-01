# Codexy Herdr

A Codex-style workbench inside Herdr Desktop. The left tree carries projects and sessions; opening Schedules lets you send the next instruction into an existing Codex thread.

![Codexy Herdr](preview.png)

## What you see

- Left: a 360 px Projects column with Herdr chrome, **New session**, **New section**, **Add project**, **Machines & worktrees**, **Schedules**, and **Import Codex & Claude**. Below is a tree organized by section, project, session and agent. The column can collapse to a rail.
- Right: a tab bar, the active terminal and a status bar. Files and Changes are available in a 368 px right panel, hidden initially. Pane padding and overlapping panels use the active Herdr theme.
- Schedules opens a 580 × 640 px popup. Source badges distinguish Herdr, Codex App, Claude App and Claude session jobs; filters and expanded rows show status, rules, messages and actions.

## How it behaves

- Agent rows distinguish working, needs attention, done and idle. A lone agent occupies its session row; multiple agents and sub-agents have separate rows. Pin, focus, sort by priority or drag to file sessions into sections without moving their underlying terminal. Project menus expose Git worktrees.
- Import is opt-in and supports individual projects and sessions. Opening a history row focuses the matching terminal or resumes the session from its original folder. Archiving here stays local to Herdr.
- Schedules shares the sidebar count with the clock. New tasks can come from the popup or the installed Codex skill. The clock claims a due run, calls `codex queue --thread … --resume`, and records the result. A busy session defers, a blocked session skips, and a pending queue entry prevents stacking.
- Automatic recovery tries once when the same kept terminal address returns with a new shell PID. A normal exit should not trigger it.

## Built from

- `layouts/codexy-herdr.json`: sidebar and work columns. Reuse Herdr’s `workspace-chrome`, `tabs`, `pane`, `files`, `changes` and `workspace-status`.
- `codexy-projects`: GPUI tree and menus; calls Herdr space, tab and agent commands. The Python importer reads Codex projects and SQLite history and Claude transcripts. Its recovery lookup also serves the recovery mod.
- `codexy-schedules`: two instances. The zero-height layout block owns the clock; `mod.open` starts the panel. Python reads local task data and performs explicit Codex App mutations. The companion skill writes requests to the layout’s inbox.
- `codexy-resume`: zero-height local recovery block. It records terminal/session pairs in the app home and sends a normal-permissions resume command into the replacement shell.

## Watch out

The two zero-height blocks need to be in the active layout. Keep state names scoped to Codexy so another layout can coexist. Codex and Claude read paths depend on local app formats; matches by title or folder are approximate. A screenshot must use fictional projects, prompts and titles. The shortcut belongs to the layout scope, not the global keymap.

## Done when

- A fresh Herdr home loads the layout alongside `main` and opens Schedules, with no app status errors.
- From fixture history, importing a project exposes the right title; opening it targets the original folder and thread with normal permissions.
- An inbox request is consumed once, and a due run queues a message to that exact Codex thread. The task’s result is visible in Schedules.
- A replacement shell resumes a recorded local session once; leaving the original shell running does not trigger a resume.
