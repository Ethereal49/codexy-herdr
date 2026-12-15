# Codexy Herdr

A Codex-style workspace for Herdr Desktop. Open a project, pick up an existing session, and schedule a follow-up in that same Codex thread without leaving Herdr.

![Codexy Herdr showing the Projects tree and Home with demo agents](preview.png)

Codexy Herdr is an unofficial Herdr layout. It ships the Projects, Files, Schedules and automatic recovery mods together.

## Install

Use **Herdr Desktop**, not just the terminal multiplexer. The first release is tested on **macOS with Herdr Desktop 0.1.18 and herdr-core 0.1.22**. Put `herdr-app`, `python3` (3.9+) and `git` on your PATH. Codex scheduling also needs a Codex CLI with `codex queue --thread … --resume` (`0.172.0` has it). Install the CLIs you use (Codex, Claude Code, AGY or Pi). Session preview and background resume were checked on Herdr Desktop 0.1.21 with herdr-core 0.1.23. Install `zstd` to preview compressed Codex rollouts.

1. Open Herdr once and dismiss its Welcome panel.
2. Download or clone this repository. From its root, run:

   ```sh
   python3 -I install.py
   herdr-app do layout.switch --name codexy-herdr
   ```

   Or choose **codexy-herdr** in Herdr’s layout picker. The installer adds the layout, its four mods, layout-only shortcuts and the `codexy-schedule` Codex skill. If Codex was already open, start a fresh Codex session to check that the new skill is available. Run it with `--no-skill` to omit the skill. It refuses to replace existing files or bindings with different content.

If you install through the [Herdr Gallery](https://herdr.dev/layouts), install the layout without replacing another one. The **Schedules** row works without the shortcut. To add the skill, copy `skills/codexy-schedule/` into `${CODEX_HOME:-$HOME/.codex}/skills/`.

## Upgrade or roll back

Switch to a different layout first. If you edited Codexy files, review your edits before upgrading. The installer replaces files in the package and keeps unrelated files and key bindings. A shortcut conflict stops the upgrade.

1. Run `python3 -I install.py --upgrade`. Add `--no-skill` to leave the skill alone.
2. Keep the printed backup path. Select **codexy-herdr** again.
3. To undo this upgrade, switch away and run `python3 -I install.py --rollback "/path/to/backup"` with the same Herdr and Codex homes. Rollback stops if you edited an affected file after the upgrade.

## Use the workspace

- **Go back or forward.** The arrows beside the sidebar switch revisit open panes, Home and PR Inbox. Use **Ctrl+Cmd+[** and **Ctrl+Cmd+]** or your mouse’s back and forward buttons. Cmd+[ and Cmd+] still cycle through agents. Expanding a folder does not count as a visit. Closed panes are skipped.
- **Read PR feedback.** Open **PR Inbox** with GitHub CLI (`gh`) signed in to github.com. The list combines open PRs you authored and personal or team review requests. **Authored by me** includes closed and merged PRs too; **Recently merged** covers the last 30 days. Search by title, repository, author or number, or paste a GitHub PR URL and press Return. **Refresh** reads GitHub again. The list loads before CI. An unknown check is not a pass.
- **Inspect a PR.** Select a row for its GitHub-formatted description, reviews, checks, labels and recent discussion. Expand a section to see nested details. Click a comment timestamp to open the original. Remote images appear as links, not automatic downloads. **Changes** lists files with expandable patches. Open GitHub for the full thread, omitted patches and review actions. **Linked** filters for configured Herdr session links. **Open session** uses the existing Codex session lookup and sends no message. Escape returns to the filtered list.
- **Preview without switching.** Option-click a session for a right-side preview. Escape dismisses it. This reads recent messages, an AGY summary or terminal output without resuming an old CLI. Use **Mark as unread** in the session menu or **Shift+Cmd+U** on the active session to put it in **Activity → Priority**. A normal visit clears the marker; previewing does not.
- **Keep the sidebar compact.** Open **Herdr ⌄** for new sections, adding projects, machines and imports. Hover a session for pin, tab visibility and more actions. Press **Shift+Cmd+T** to restore the last hidden session tab.
- **See who needs you.** Open **Home** or click the Herdr logo. Home lists only top-level agents with a pane in a project. Hiding a tab does not hide its session here. Expand a session in the sidebar to see its sub-agents. Agents that need input come first, followed by unread results, working agents and idle ones. Each row shows the agent, section and project. Click a status to filter. Search by title, agent, project, section or latest tool. Press Return to open the first match.
- **Read the timer.** Working shows active time in the current run. **Wait** counts time waiting for input. **Ran** freezes the active time at completion, excluding waits. A tilde (~) marks an estimate. If the run start is unknown, Home shows the recorded status date and time or a dash.
- **Check progress without switching.** Click the preview icon or Option-click a row. Use **Open session** from the preview to act on it. Clicking a row opens its session. On wide windows, choose **15m** or **1h** to see observed state changes. Blank time is unobserved.
- **Inspect files.** In **Files**, click a file to preview it. Right-click a local file or its preview and choose **Open in Default App**. The arrow in the preview header does the same. On macOS the menu can also reveal the file in Finder.
- **Read data and documents.** Local CSV and TSV files open as tables (up to 80 rows × 12 columns). Choose **Source** for the underlying text. On macOS, Quick Look supplies thumbnails for images, PDFs, Office and iWork files, and common videos when a preview provider is available. Click the thumbnail to enlarge it. Open the original for all pages or playback. Remote files keep Herdr’s read-only text viewer.
- **Watch tool calls.** Home shows the latest reported message or tool call and its recorded outcome. Hover a row for up to ten recent calls. A dash means there is no report or matched call. A returned call is not proof that the task succeeded.
- **Open a session tab.** Click a session in the sidebar, Activity or Home. Its tab appears beside **Home**, with the section and project above the session title. Opening the same session again selects its tab. Background activity and previews do not add tabs. Drag a tab to reorder it without moving its session in the sidebar.
- **Hide a tab.** Click **×** or choose **Hide from tab bar** in the session’s context menu. The session keeps running and the current view stays put. Click the session again to bring the tab back, or use **⌄ → Hidden from tab bar → Show**.
- **Close a session.** Right-click a session and choose **Close session**. This ends its terminals. Local Codex, Claude Code, AGY and Pi conversations with a verified match stay in their project or the section you dragged them to. Click the row to resume, without importing it again. If Herdr warns that it cannot match a conversation, choose **Cancel** to keep the tab open and retry. Closing the last tab also requires confirmation. Shells and remote terminals have no local history row.
- **Move a conversation out of the list.** Choose **Archive** to move it to **Archived** in Herdr. This does not delete the agent’s history.
- **Browse without switching.** Click a folder to expand or fold it. Each project starts with its five most recent live and saved sessions together. **Show more** doubles the number shown (10, 20, 40, …). Folding the folder resets it to five. Drag sessions or folders to the insertion line to set a manual order. Drag a session to a section header to file it there without changing its working directory.
- **See what’s open.** A green dot on the tool icon means the conversation is open in Herdr, even if it’s idle or hidden from the tab bar. A ring means it’s open in another app. Saved history has no marker.
- **Save space.** Click the button above the Herdr logo or press **Cmd+B** to switch widths. The button and logo stay in place. The narrow sidebar groups open agent sessions by section and folder. Click a section to fold it here only, an agent to focus it, or a folder to browse it at full width without switching sessions.
- **Find recent sessions across projects.** Click the three lines beside **Herdr** or press **Option+Cmd+U**. **Priority** shows sessions that need you, unread results and pins. Within each date group, running sessions come first. Both running and other sessions are sorted newest first. Live sub-agents appear under their parent. Click a sub-agent to peek at its output, or use the parent’s chevron to fold the group. The icon identifies the tool. Hover for its name, project and activity time. Click to focus a live session or resume imported history. Toggle back to restore the project tree with its folds and order intact.
- **Identify live Antigravity (AGY) sessions.** If AGY sends no terminal title, both sidebar views use the title of the local conversation locked by that process. This requires `lsof` and AGY’s local summary database. Without an exact match, the program name is shown. Custom tab names take precedence.
- **Find older conversations.** Use **Herdr ⌄ → Import sessions** to choose local projects and sessions. Search by title or type `agy`, `codex`, `claude` or `pi`. Selected conversations appear alongside live tabs in the project tree and Activity.
- **Write while the session opens.** A live conversation takes you to its terminal. For a saved one, read recent Codex, Claude or Pi messages (AGY: a summary) and start typing immediately. **Send** waits for the original session to be ready, then hands off to its terminal. If the agent needs approval, **Copy & open terminal** takes your draft with you via the clipboard. Closing the preview discards unsent text.
- **Idle sessions.** After 30 minutes in the background, Herdr can close a dedicated resume terminal if its agent is idle and its prompt visibly empty. Your conversation stays in the list. Manually opened terminals, pending approvals, unread results, pins and sessions with live sub-agents stay open.
- **Switch conversations in a terminal.** The sidebar, tab strip and Home follow the current conversation. A name you set yourself takes precedence over an automatic title. Opening the previous conversation from history uses a separate tab.
- **Get back to work after a restart.** If herdr-core replaces a kept local terminal with a new shell, the layout resumes identified Codex, Claude Code and AGY conversations. A normal exit stays closed. Codex recovery uses the same thread ID as the sidebar, never the newest conversation in the folder. AGY needs one conversation lock held by the foreground process (`lsof`). If no ID was recorded, use **Herdr ⌄ → Import sessions**.
- **Pi recovery.** With herdr-core 0.1.23+ and Pi 1.7.0+, the core restores Pi’s own session ID. The layout does not type a second command. On known older versions it uses an explicit session ID, or a single session file if no other Pi terminal shares that folder.
- **Schedule a follow-up.** Open **Schedules** (or press **Cmd+Shift+S**). Choose **New** and a running Codex session, or ask Codex to use `codexy-schedule` in that session. The panel also shows local Codex App and Claude schedules. Use **Run in Herdr** on a local Codex heartbeat to pause the original and send to the same thread. Check the next run before saving: unchanged intervals keep their turn, while a new schedule or a fixed local time uses the Herdr clock. **Back to Codex** restores the original rule and keeps the active or paused state. Claude schedules are read-only; cloud routines are not shown.

## Permissions and compatibility

- The mods are trusted code. They run local tools (including `python3`, `git`, `hc` and agent CLIs). The sidebar reads local agent history and can use the first prompt as the title of an unnamed Claude or Pi session. It reads Herdr’s local terminal registry to match Pi session IDs to running processes. The index, recovery records and corrected tab titles stay in the Herdr app home. They do not include registry tokens, preview transcripts or drafts. The tool feed reads local session logs while Home is open. It keeps only call metadata in memory, not command arguments, text or results.
- The Files panel keeps private Quick Look thumbnails under `data/codexy-files/` while in use. It releases them when you leave the preview. After an interrupted session, the next thumbnail request clears leftovers older than a day.
- Codex App task edits and takeovers write to its local automation files and database **only when you choose those actions**. The integration depends on Codex’s internal file and database formats. The inherited automation controls were tested against Codex App `26.1103.41825`; check with a disposable task after an App update. Account-managed tasks and Claude schedules remain read-only.
- **Herdr must be open on this layout for Codexy’s clock to run.** It checks every 30 seconds; missed runs collapse to one. New Codexy tasks run unattended with the session’s permissions, at intervals of at least five minutes, and expire after seven days unless resumed. Native Codex App tasks still use the App’s clock unless you take them over.
- Session launches do not bypass permission prompts. Test the layout from a fresh configuration; it does not import the author’s existing Herdr state.

## Remove

First return any tasks marked **Herdr, from Codex app** with **Back to Codex**; otherwise the original tasks stay paused. Switch to another layout, then remove `layouts/codexy-herdr.json`, the four `mods/codexy-*/` folders, the matching section in `keys.json`, and the `codexy-schedule` skill if installed. Leave `codexy-schedules/` and `data/` in the Herdr app home to preserve local tasks, backups and recovery state.

## Develop

Run `node --test test/*.test.mjs` with Node.js 22, Python 3 and the SQLite CLI. See [RECIPE.md](RECIPE.md) for how the layout fits together and [NOTICE](NOTICE) for source attribution.
