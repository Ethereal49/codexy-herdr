# Codexy Herdr

A Codex-style workspace for Herdr Desktop. Open a project, pick up an existing session, and schedule a follow-up in that same Codex thread without leaving Herdr.

![Codexy Herdr showing the Projects tree and a resumed demo session](preview.png)

Codexy Herdr is an unofficial Herdr layout. It ships the Projects, Schedules and automatic recovery mods together.

## Install

Use **Herdr Desktop**, not just the terminal multiplexer. The first release is tested on **macOS with Herdr Desktop 0.1.18 and herdr-core 0.1.22**. Put `herdr-app`, `python3` (3.9+) and `git` on your PATH. Codex scheduling also needs a Codex CLI with `codex queue --thread … --resume` (`0.172.0` has it). Install Claude Code or Pi if you want to resume their sessions.

1. Open Herdr once and dismiss its Welcome panel.
2. Download or clone this repository. From its root, run:

   ```sh
   python3 -I install.py
   herdr-app do layout.switch --name codexy-herdr
   ```

   Or choose **codexy-herdr** in Herdr’s layout picker. The installer adds the layout, its three mods, a layout-only shortcut and the `codexy-schedule` Codex skill. If Codex was already open, start a fresh Codex session to check that the new skill is available. Run it with `--no-skill` to omit the skill. It refuses to replace existing files or bindings with different content.

If you install through the [Herdr Gallery](https://herdr.dev/layouts), install the layout without replacing another one. The **Schedules** row works without the shortcut. To add the skill, copy `skills/codexy-schedule/` into `${CODEX_HOME:-$HOME/.codex}/skills/`.

## Use the workspace

- **Switch projects or sessions.** The sidebar groups projects, worktrees, open tabs, agents and sub-agents. **Import Codex & Claude** shows local projects and history. Select the items to show in Herdr, then open a history row to resume, or jump to its terminal if it is already open. Archive in the tree to hide a row without changing its archive state in Codex or Claude.
- **Get back to work after a restart.** When herdr-core replaces a kept local terminal with a new shell, the recovery mod tries to resume its recorded Codex, Claude Code or Pi session. It leaves a normal exit alone. Codex falls back to recent sessions in that folder if its title does not match; Pi uses the folder. Check the session if multiple agents shared the same folder.
- **Schedule a follow-up.** Open **Schedules** (or press **Cmd+Shift+S**). Choose **New** and a running Codex session, or ask Codex to use `codexy-schedule` in that session. The panel also shows local Codex App and Claude schedules. Codex App tasks can be run, edited, paused, resumed, deleted, taken over by Herdr and handed back. Claude schedules are read-only; cloud routines are not shown.

## Permissions and compatibility

- The mods are trusted code. They run local tools (including `python3`, `git`, `hc` and agent CLIs). Import reads local agent stores; it does not read credential files. It can use the first prompt as the title of an unnamed Claude session. The imported index and session recovery records stay in the Herdr app home.
- Codex App task edits and takeovers write to its local automation files and database **only when you choose those actions**. The integration depends on Codex’s internal file and database formats. The inherited automation controls were tested against Codex App `26.1103.41825`; check with a disposable task after an App update. Account-managed tasks and Claude schedules remain read-only.
- **Herdr must be open on this layout for Codexy’s clock to run.** It checks every 30 seconds; missed runs collapse to one. New Codexy tasks run unattended with the session’s permissions, at intervals of at least five minutes, and expire after seven days unless resumed. Native Codex App tasks still use the App’s clock unless you take them over.
- Session launches do not bypass permission prompts. Test the layout from a fresh configuration; it does not import the author’s existing Herdr state.

## Remove

First return any tasks marked **Herdr, from Codex app** with **Back to Codex**; otherwise the original tasks stay paused. Switch to another layout, then remove `layouts/codexy-herdr.json`, the three `mods/codexy-*/` folders, the matching section in `keys.json`, and the `codexy-schedule` skill if installed. Leave `codexy-schedules/` and `data/` in the Herdr app home to preserve local tasks, backups and recovery state.

## Develop

Run `node --test test/*.test.mjs` with Node.js 22, Python 3 and the SQLite CLI. See [RECIPE.md](RECIPE.md) for how the layout fits together and [NOTICE](NOTICE) for source attribution.
