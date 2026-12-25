# Codexy Herdr

Pick up a Codex, Claude Code, AGY or Pi session from the sidebar. Schedule a follow-up in that conversation or start a new one each time.

![The project tree with open and saved sessions, and Home with eight demo agents](preview.png)

This unofficial Herdr Desktop layout includes Projects, Files, Schedules and session recovery. The screenshot uses demo data.

## Install

Use Herdr **Desktop**. The integrated layout was tested on macOS with Herdr Desktop 0.1.21 and herdr-core 0.1.23. Put `herdr-app`, `hc`, Python 3.9+, Git, `lsof` and the agent CLIs you use on your PATH.

1. Open Herdr once. Dismiss Welcome.
2. Clone or download the repository. Run these commands in its root:

   ```sh
   python3 -I install.py
   herdr-app do layout.switch --name codexy-herdr
   ```

3. Choose **Herdr ⌄ → Import sessions**. Search by title or tool and select projects or individual conversations. Open a row to continue in its original directory.

The installer adds the layout, four mods, layout-only shortcuts and the [Codex scheduling skill](skills/codexy-schedule/SKILL.md). It stops on a conflict. Add `--no-skill` to omit the skill. Start a fresh Codex session to see a newly installed skill.

The [Herdr Gallery](https://herdr.dev/layouts) uses the layout, the **complete** mod folders and the keys in `keys.json`. It does not install the skill. To add it separately, copy `skills/codexy-schedule/` to `${CODEX_HOME:-$HOME/.codex}/skills/`.

## Keep sessions in the sidebar

Herdr lists each main Codex conversation without adding separate rows for its side chats.

A **green dot** on the tool icon means open in Herdr, even if the agent is idle. A **ring** means open in another app. A saved conversation has **no marker**. These marks are separate from working, unread and approval status.

| Action | Result |
| --- | --- |
| Click a session | Focus its terminal or resume its saved conversation. Opening it again selects the same tab. |
| Option-click | Preview messages, an AGY summary or terminal output without resuming or marking the session read. Esc dismisses the preview. |
| Right-click a session → **Copy link** / **Copy session ID** / **Copy Codex link** | Copy a `herdr://` deep link for any live or saved session, the matched local agent UUID (`codex`, `claude`, `agy` or `pi`) or `codex://threads/<uuid>` for Codex threads. Multi-pane parent rows copy `herdr://tab/<tabId>`. |
| Right-click a tab → **Pin tab** | Keep a compact tab just after **Home**. Hover for the full title and project. **Unpin tab** returns it to the regular order. Sidebar pins are separate. |
| Drag a tab | A vertical line marks the new position within the same group. Release to move the tab. |
| Click **×** or right-click → **Hide from tab bar** | Hide the tab without stopping its terminal. Open **⌄** and scroll to **Hidden from tab bar → Show**, click the sidebar row or press **Shift+Cmd+T** to restore the last hidden tab. |
| Right-click → **Close session** or press **Cmd+W** | End the tab’s terminals. A matched local conversation stays in its project or chosen section. Click it to resume. |
| Choose **Archive** | Move the conversation to **Archived** in Herdr. The agent’s history stays intact. |

Closing the last session leaves the local project open. Its **Project** page runs no terminal. Click **New session** to start again, or right-click the project and choose **Close project** to close it. **Cmd+Shift+W** closes just the focused pane in a split. Neither shortcut closes the project page.

If Herdr cannot match a conversation, choose **Cancel** to keep it open. Plain shells and remote terminals have no local history row.

- **Organize.** Add projects, sections and machines from **Herdr ⌄**. Expand a project without changing tabs. Only sessions active in the last 72 hours appear by default. With fewer than five, click **Show more** to reach five. From five onward, each click doubles the limit. Folding resets the list.
- **Reorder.** Drag a project or session to the line above or below another row. Drop on a section heading to put it first. To return a session to its project, drop it in the center of the highlighted project heading. The terminal stays in its original folder. Dragging tabs changes only the tab strip.
- **Find work.** Press **Option+Cmd+U** for **Activity**. Priority groups approvals, unread results and pins. Within each date group, running sessions come first. Expand a parent for its sub-agents. **Shift+Cmd+U** toggles unread on the active session. A normal visit clears the marker.
- **Navigate.** **Cmd+B** toggles a compact rail of open agents. Click a folder to browse at full width. **Ctrl+Cmd+[** and **Ctrl+Cmd+]** or mouse back and forward revisit panes, Home, PR Inbox and Schedules, skipping closed panes. **Cmd+[** and **Cmd+]** still cycle through agents.

### Resume the right conversation

When you switch threads inside one terminal, the sidebar, Home and tab strip follow the current thread. Your custom names take precedence. Opening the previous thread uses a separate tab.

While a saved session starts, you can read recent messages and type a draft. **Send** waits for the intended session. For a pending approval, **Copy & open terminal** takes the draft to the clipboard. Closing the composer discards unsent text. Install `zstd` for compressed Codex previews.

If the core replaces a kept terminal with a new local shell, the layout resumes the identified Codex, Claude Code or AGY session. A normal exit stays closed. AGY needs one conversation lock held by the foreground process. With herdr-core 0.1.23+ and Pi 1.7.0+, the core restores Pi itself. On known older versions, fallback requires an explicit ID or an unambiguous session file.

If Codex times out during recovery, select the failed terminal and leave the shell prompt empty. Click **Retry resume** below **New session**. Herdr switches to the same thread if it's already open in another pane. Otherwise, it retries in the original terminal after checking the thread ID and folder.

After 30 minutes in the background, Herdr can release a dedicated resume terminal with a visibly empty, idle prompt. The saved row stays. This excludes manually opened terminals, pending approvals, pins, unread results and sessions with live sub-agents.

### Open `herdr://` links on macOS

Install the optional local URL handler to open `herdr://session/<kind>/<uuid>`, `herdr://tab/<tabId>` and `herdr://terminal/<address>` links from other apps or `open "herdr://..."`:

```sh
python3 -I tools/herdr-url-handler/install_handler.py
```

The installer compiles a background helper app into `~/Applications/Herdr URL Handler.app` (requires Xcode Command Line Tools / `swiftc`) and registers the `herdr://` scheme. It discovers whichever compatible Projects mod is active in the current Herdr layout, focuses live sessions (restoring hidden tabs and leaving Home, PR Inbox or Schedules) and resumes saved sessions. Run `python3 -I tools/herdr-url-handler/install_handler.py --uninstall` to unregister and remove it.

## Check progress and files

**Home** lists top-level agents in project panes, including hidden tabs. Filter by status or search by title, tool, agent, section or project. Return opens the first match. Hover for up to ten recent calls. A returned call does not mean the task succeeded.

**Wait** counts time awaiting input. **Ran** excludes waits. A tilde marks an estimate. If the start is unknown, Home shows a timestamp or a dash. On wide windows, **15m** and **1h** show observed state changes. Blank time is unobserved.

**PR Inbox** needs GitHub CLI (`gh`) signed in to github.com. Browse your PRs and direct or team review requests. Search by title, repository, author or number, or paste a PR URL and press Return. **Authored by me** includes closed PRs. **Recently merged** covers 30 days. **Refresh** fetches the list before checks. An unknown check is not a pass.

Select a PR for reviews, checks and discussion. Expand patches in **Changes**. Open a timestamp for the original comment. Remote images appear as links. Open GitHub for omitted patches and review actions. **Linked** filters configured session links. **Open session** navigates without sending a message. Esc returns to your filtered list.

**Files** previews text, CSV and TSV (up to 80 rows × 12 columns). **Source** shows text. On macOS, Quick Look can also preview images, PDFs, Office and iWork documents and videos. Click a thumbnail to enlarge it. Right-click to open the original in the default app or reveal it in Finder. Remote files use Herdr’s read-only text viewer.

## Schedule a follow-up

Open **Schedules** (**Shift+Cmd+S**). The sidebar shows the active count. Click the orange count for **Needs attention**. A task counts once even if it has several problems. Search by title, instructions, session ID or folder. Filter by status, agent or source.

1. Choose **New schedule** and select Codex, Claude Code, Antigravity or Pi. Install and sign in to the corresponding CLI first.
2. Choose **Continue session** and check the ID, or **New each run** and pick a working folder. Set a model and effort supported by that CLI, or keep its defaults.
3. Enter the instructions and a local schedule, such as `30m` or `0 9 * * 1-5`. Runs must be at least five minutes apart. Check the next run before saving.

**Keep Herdr open on this layout.** You can leave the Schedules page. The clock checks every 30 seconds. New Herdr schedules have no end date. Older schedules keep their saved stop date until you choose **Resume**, which clears the deadline and schedules the next turn from now. Three consecutive failures pause a task.

- **Continue in Codex** uses `codex queue --thread … --resume` and the thread’s model and effort. Herdr waits for busy threads or pending messages and skips a turn awaiting approval. The optional `codexy-schedule` skill only schedules this kind of follow-up.
- **Close the original Claude Code, AGY or Pi session before the run.** Herdr checks the saved ID, folder and reported owners. An external client may not report that a session is open. These runs and all new sessions use a noninteractive CLI with a nine-minute timeout. Herdr never types into the terminal.
- **When a run is missed**, Herdr considers only the latest missed turn. New schedules created on the page default to a one-hour window. Older schedules keep their existing policy. **Skip missed turns** allows one minute for the clock to notice an on-time run.
- **Precheck** runs an optional local command in the working folder. For example, `test -f ready.txt` allows the run only if the file exists. Herdr passes arguments directly, without a shell. A nonzero exit or a 15-second timeout skips the turn. **Run now · skip check** bypasses the precheck.

### Check a run

Select a schedule. **Overview** shows the target, timing and any issue. **Runs** shows the planned and actual times, status, target and available output. **Queued** means Codex accepted the message. If resume failed, open the thread from the notification instead of sending again. Herdr reports a reply only when it can match the heartbeat to that turn. A timestamp alone gives **Unknown**, not success.

For a local Codex App heartbeat, **Run in Herdr** pauses the original. Unchanged intervals keep their next turn. Fixed times and changed rules use Herdr’s clock. **Back to Codex** restores the original rule and keeps the active or paused state. Account-managed tasks and external Claude schedules are read-only. Claude cloud routines are not listed.

## Upgrade or roll back

Switch to another layout first. Review edits to packaged files. The installer leaves unrelated files and bindings alone. It stops on a conflicting shortcut.

1. Run `python3 -I install.py --upgrade`. Add `--no-skill` to leave the skill alone.
2. Keep the printed backup path. Select **codexy-herdr** again.
3. To undo that upgrade, switch away. Run `python3 -I install.py --rollback "/path/to/backup"` with the same Herdr and Codex homes. Rollback stops if you edited an affected file.

To uninstall, first return tasks marked **Herdr, from Codex app**. Otherwise, the original tasks stay paused. Switch away. Remove the Codexy layout, its four mod folders, its key scope and the optional skill. Keep `codexy-schedules/`, `backups/` and `data/` in the Herdr app home to preserve tasks, backups and recovery state.

## Permissions and local data

The mods run local commands with normal permissions. PR Inbox uses read-only GitHub requests. The sidebar reads local agent stores and Herdr’s terminal registry. The first prompt can become the title of an unnamed Claude or Pi conversation. The local index, corrected titles and recovery records stay in Herdr’s app home. They exclude registry tokens, preview transcripts and drafts.

Home keeps call metadata in memory, not tool arguments or results. Files releases temporary Quick Look thumbnails when you leave a preview. A later request clears leftovers older than a day under `data/codexy-files/`.

Schedules run unattended with your CLI permissions and can use paid quota. Use only trusted prechecks. Herdr stores instructions, settings and the last 20 runs per local task in `codexy-schedules/tasks.json`. Private files in `codexy-schedules/runs/` hold CLI receipts, including up to 16,000 characters of the final answer. Queued Codex replies are read from the latest 4 MiB of the thread, not copied into the task file.

Explicit Codex App task actions can write its local files and database. They depend on internal formats. The original controls were tested with Codex App `26.1103.41825`. Check a disposable task after an App update before relying on handoff.

Run `node --test test/*.test.mjs` with Node.js 22.15+, Python 3.9+ and the SQLite CLI. See the [layout recipe](RECIPE.md), [release checks](RELEASE.md) and [credits](NOTICE).
