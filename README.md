# Codexy Herdr

Pick up a Codex, Claude Code, AGY or Pi session from the sidebar. See which agents need you, preview their work and schedule a follow-up in the same Codex thread.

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
| Click **×** | Hide the tab. The terminal keeps running. Click the row, use **Hidden from tab bar → Show** or press **Shift+Cmd+T** to restore the last hidden tab. |
| Right-click → **Close session** | End the terminals. A matched local conversation stays in its project or the section you chose. Reopen it without importing it again. |
| Choose **Archive** | Move the conversation to **Archived** in Herdr. The agent’s history stays intact. |

If Herdr cannot match a conversation, choose **Cancel** to keep it open. Closing the last tab also requires confirmation. Plain shells and remote terminals have no local history row.

- **Organize.** Add projects, sections and machines from **Herdr ⌄**. Expand a project without changing tabs. **Show more** doubles the initial five rows. Folding resets the limit.
- **Reorder.** Drag a project or session to the line above or below another row. Drop on a section heading to put it first. To return a session to its project, drop it in the center of the highlighted project heading. The terminal stays in its original folder. Dragging tabs changes only the tab strip.
- **Find work.** Press **Option+Cmd+U** for **Activity**. Priority groups approvals, unread results and pins. Within each date group, running sessions come first. Expand a parent for its sub-agents. **Shift+Cmd+U** toggles unread on the active session. A normal visit clears the marker.
- **Navigate.** **Cmd+B** toggles a compact rail of open agents. Click a folder to browse at full width. **Ctrl+Cmd+[** and **Ctrl+Cmd+]** or mouse back and forward revisit panes, Home and PR Inbox, skipping closed panes. **Cmd+[** and **Cmd+]** still cycle through agents.

### Resume the right conversation

When you switch threads inside one terminal, the sidebar, Home and tab strip follow the current thread. Your custom names take precedence. Opening the previous thread uses a separate tab.

While a saved session starts, you can read recent messages and type a draft. **Send** waits for the intended session. For a pending approval, **Copy & open terminal** takes the draft to the clipboard. Closing the composer discards unsent text. Install `zstd` for compressed Codex previews.

If the core replaces a kept terminal with a new local shell, the layout resumes the identified Codex, Claude Code or AGY session. A normal exit stays closed. AGY needs one conversation lock held by the foreground process. With herdr-core 0.1.23+ and Pi 1.7.0+, the core restores Pi itself. On known older versions, fallback requires an explicit ID or an unambiguous session file.

After 30 minutes in the background, Herdr can release a dedicated resume terminal with a visibly empty, idle prompt. The saved row stays. This excludes manually opened terminals, pending approvals, pins, unread results and sessions with live sub-agents.

## Check progress and files

**Home** lists top-level agents in project panes, including hidden tabs. Filter by status or search by title, tool, agent, section or project. Return opens the first match. Hover for up to ten recent calls. A returned call does not mean the task succeeded.

**Wait** counts time awaiting input. **Ran** excludes waits. A tilde marks an estimate. If the start is unknown, Home shows a timestamp or a dash. On wide windows, **15m** and **1h** show observed state changes. Blank time is unobserved.

**PR Inbox** needs GitHub CLI (`gh`) signed in to github.com. Browse your PRs and direct or team review requests. Search by title, repository, author or number, or paste a PR URL and press Return. **Authored by me** includes closed PRs. **Recently merged** covers 30 days. **Refresh** fetches the list before checks. An unknown check is not a pass.

Select a PR for reviews, checks and discussion. Expand patches in **Changes**. Open a timestamp for the original comment. Remote images appear as links. Open GitHub for omitted patches and review actions. **Linked** filters configured session links. **Open session** navigates without sending a message. Esc returns to your filtered list.

**Files** previews text, CSV and TSV (up to 80 rows × 12 columns). **Source** shows text. On macOS, Quick Look can also preview images, PDFs, Office and iWork documents and videos. Click a thumbnail to enlarge it. Right-click to open the original in the default app or reveal it in Finder. Remote files use Herdr’s read-only text viewer.

## Schedule a follow-up

Use a Codex CLI with `codex queue --thread … --resume`. Open **Schedules** (**Cmd+Shift+S**), choose **New** and select a running Codex session. Or ask Codex to use `codexy-schedule` in that thread.

**Keep Herdr open on this layout.** The clock checks every 30 seconds. It combines missed runs, waits for busy threads or pending messages, and skips a turn awaiting approval. New tasks run unattended with the session’s permissions, at least five minutes apart. They expire after seven days unless resumed.

**Queued** means Codex accepted the message. If Codex cannot resume a closed session, open the session from the notification. Do not queue the same message again.

For a local Codex App heartbeat, **Run in Herdr** pauses the original. Check the next run before saving. Unchanged intervals keep their next turn. Fixed times and changed rules use Herdr’s clock. **Back to Codex** returns the original rule and keeps the active or paused state. Account-managed tasks and Claude schedules are read-only. Claude cloud routines are not listed.

## Upgrade or roll back

Switch to another layout first. Review edits to packaged files. The installer leaves unrelated files and bindings alone. It stops on a conflicting shortcut.

1. Run `python3 -I install.py --upgrade`. Add `--no-skill` to leave the skill alone.
2. Keep the printed backup path. Select **codexy-herdr** again.
3. To undo that upgrade, switch away. Run `python3 -I install.py --rollback "/path/to/backup"` with the same Herdr and Codex homes. Rollback stops if you edited an affected file.

To uninstall, first return tasks marked **Herdr, from Codex app**. Otherwise, the original tasks stay paused. Switch away. Remove the Codexy layout, its four mod folders, its key scope and the optional skill. Keep `codexy-schedules/`, `backups/` and `data/` in the Herdr app home to preserve tasks, backups and recovery state.

## Permissions and local data

The mods run local commands with normal permissions. PR Inbox uses read-only GitHub requests. The sidebar reads local agent stores and Herdr’s terminal registry. The first prompt can become the title of an unnamed Claude or Pi conversation. The local index, corrected titles and recovery records stay in Herdr’s app home. They exclude registry tokens, preview transcripts and drafts.

Home keeps call metadata in memory, not tool arguments or results. Files releases temporary Quick Look thumbnails when you leave a preview. A later request clears leftovers older than a day under `data/codexy-files/`.

Explicit Codex App task actions can write its local files and database. They depend on internal formats. The original controls were tested with Codex App `26.1103.41825`. Check a disposable task after an App update before relying on handoff.

Run `node --test test/*.test.mjs` with Node.js 22.15+, Python 3.9+ and the SQLite CLI. See the [layout recipe](RECIPE.md), [release checks](RELEASE.md) and [credits](NOTICE).
