# Codexy Herdr

A Codex-style workbench inside Herdr Desktop. The left tree carries projects and sessions; opening Schedules lets you send the next instruction into an existing Codex thread.

![Codexy Herdr](preview.png)

## What you see

- Left: a 360 px Projects column with **New session**, **PR Inbox**, and **Schedules**. **Herdr ⌄** holds project, section, machine and import actions. Below is a tree organized by section, project, session and agent. The sidebar switch and Herdr logo stay in place when the column collapses to a 138 px rail with **Cmd+B** or the sidebar switch.
- Right: a fixed **Home** button before the session tabs, a stack for Home, PR Inbox and the active terminal, and a status bar. Files and Changes are available in a 368 px right panel, hidden initially. Pane padding and overlapping panels use the active Herdr theme.
- Schedules opens a 580 × 640 px popup. Source badges distinguish Herdr, Codex App, Claude App and Claude session jobs; filters and expanded rows show status, rules, messages and actions.

## How it behaves

- Back and Forward revisit panes and desk pages, skipping closed panes. The header owns the history; status changes and folder folds are not visits.
- **PR Inbox** uses read-only GitHub CLI queries for the github.com account. It loads all authored pages, direct and team review requests, and then current-head checks. No local PR snapshot is used. The inbox block accepts an optional `links` map from canonical GitHub PR URL to Codex thread ID for navigation only. PR data stays in memory. Summary shows recent feedback; Changes checks the head before and after reading file patches.
- Option-click previews recent turns or terminal output without switching sessions. Shift+Cmd+U toggles manual unread status in Activity. Shift+Cmd+T restores the last hidden session tab.
- **Home** and the Herdr logo open the live agent list. Show top-level agents with project panes, even when hidden from the tab strip. Exclude sub-agents and detached terminals from rows, counts, search, timelines and tool polling. Use the same section and project as the session strip. Rank rows by state (Needs you, Unread, Working, Idle), then by most recent state change. Search narrows the status counts. Filters never change live tracking or add tabs.
- Use reported times and locally observed transitions for the 15-minute and one-hour timelines. Accumulate working intervals across approval pauses. Stop the timer on completion and keep that duration when the user reads the result. Show a timestamp instead of a duration if the run start is missing. A row opens its pane. Option-click or the preview button reads output on demand. Only **Open session** in the preview changes sessions.
- The 56 px strip lists explicitly opened sessions by tab ID in first-open order. Render section / project above the title and update both when the user refiles or renames a session. A preview, background launch or status change must not create a tab. Dragging, hiding and restoring tabs change only the strip. **×** hides a tab without closing its terminal.
- **Close session** refreshes local agent IDs before closing the targeted tab. Warn before discarding an unmatched conversation or closing after a failed lookup. Transfer the tab’s position to the matching saved conversations only after the tab disappears. Keep the project or the explicitly chosen section. Cancelling either prompt must not change the list. **Archive** takes precedence over retention.
- A project header toggles its contents without switching tabs. Projects show the five most recent conversations first, including saved and live ones. **Show more** doubles the limit on each click. Folding a folder resets its limit. An explicit reorder inside a project or section overrides Priority. The rail shows section labels, colored folders and open sessions with their agent icons, titles and status. Its section folds do not change the project tree.
- **Activity view** (Option+Cmd+U) switches the sidebar from the project tree to a cross-project list. Priority comes first, then Today, Yesterday and Earlier. Within each date group, put running sessions first before pagination, newest first within each set. Show live sub-agents under their parent without consuming separate page slots. Activity has its own fold state. Only selected, unarchived history is included.
- A dot on the tool icon marks an open conversation, including idle agents. A ring marks one open outside Herdr. History alone has neither. Keep working, approval and unread marks separate. A lone agent occupies its session row; multiple agents and sub-agents have separate rows. Pin, focus, sort by priority or drag to file sessions into sections without moving their underlying terminal. Project menus expose Git worktrees.
- Import is opt-in and supports individual projects and sessions. Both views focus an open session or show its local preview and composer while the CLI resumes in its original folder. If a switched terminal still owns the old name, use a free core name and tab for the original ID. Recheck the current thread and process before sending to an idle agent or releasing a dedicated resume pane with a visible empty prompt after 30 minutes in the background. Archiving here stays local to Herdr.
- Schedules shares the sidebar count with the clock. New tasks can come from the popup or the installed Codex skill. The clock claims a due run, calls `codex queue --thread … --resume`, and records the result. A busy session defers, a blocked session skips, and a pending queue entry prevents stacking.
- Automatic recovery checks for a new shell PID at the same kept local address. Recheck the foreground process before sending. A normal exit leaves the original shell alone. Follow conversation changes even when the process stays alive. Replace stale automatic titles in the sidebar, Home and the tab strip without overwriting user names.

## Built from

- `layouts/codexy-herdr.json`: sidebar and work columns. Reuse Herdr’s `workspace-chrome`, `pane`, `changes` and `workspace-status`.
- `codexy-files`: a layout-local variant of Herdr’s Files pane. Right-click a local file to open it in the default application. Python reads bounded CSV/TSV samples and requests local thumbnails from Quick Look on macOS.
- `codexy-projects`: GPUI tree, session tabs, Home agent list and menus; calls Herdr space, tab and agent commands. The Python importer reads Codex projects and SQLite history, Claude and Pi transcripts and local AGY summaries. Map open Codex rollout paths to thread IDs via SQLite, not the UUID in the filename. Pi requires a unique filename matching the session header. Use the native resume record only if its owner belongs to the live terminal. On demand the importer reads recent visible messages (up to 24 from the last 4 MiB, 6,000 characters per message), or the AGY preview.
- `codexy-schedules`: two instances. The zero-height layout block owns the clock; `mod.open` starts the panel. Python reads local task data and performs explicit Codex App mutations. The companion skill writes requests to the layout’s inbox.
- `tool_feed.py` reads a bounded tail (1 MiB) of a matched local Codex, Claude, AGY or Pi session. It uses explicit session IDs or process ownership, never the newest file in a folder. Home polls working sessions once per second, skips unchanged files, and returns up to ten recent calls. Remote or unidentifiable sessions remain status-only. The row shows the newest call and its outcome. The tooltip retains recent calls for that session.
- `codexy-resume`: zero-height local recovery block. Share the sidebar’s verified Codex and Claude IDs with their terminal PID and creation time. Claude can also use its PID record. Resolve AGY by the foreground PID’s single presence lock. Leave Pi to native OSC 7577 recovery on herdr-core 0.1.23+ with Pi 1.7.0+. Only known older versions use an explicit session argument or a single unambiguous file.

## Watch out

The two zero-height blocks need to be in the active layout. Keep state names scoped to Codexy so another layout can coexist. Agent read paths depend on local app formats. Never infer a thread from the folder or recency alone. An idle Codex CLI can release its rollout: a new unbound thread needs a unique full title, matching folder, reported turn and CLI creation time within the terminal’s lifetime. A screenshot must use fictional projects, prompts and titles. Shortcuts belong to the layout scope, not the global keymap.

## Done when

- A fresh Herdr home loads the layout alongside `main` and opens Schedules, with no app status errors.
- From fixture history, importing a project exposes the right title; opening it targets the original folder and thread with normal permissions.
- Close a local session without importing it, both under a project and after dragging it to a different section. The same row remains without an open marker. Reopening it restores the original conversation without duplicating the row.
- An inbox request is consumed once, and a due run queues a message to that exact Codex thread. The task’s result is visible in Schedules.
- Switch Codex threads in place, including a rollout whose filename carries a different UUID. The original history and the current terminal must open separately. A draft for one must not reach the other.
- After a core restart, two same-folder sessions per tool (Codex, Claude Code, AGY and Pi) resume their own IDs once. Neither native Pi editor receives a second command. Exiting an agent normally clears its open marker and does not relaunch it.
