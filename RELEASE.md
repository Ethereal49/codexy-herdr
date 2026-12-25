# Update Codexy Herdr

Release the four mods, layout, shortcuts and optional Codex skill from one revision of [codexy-herdr](https://github.com/Ethereal49/codexy-herdr). Keep the `herdr-layout` topic.

## Test the candidate

Use Node.js 22.15+, Python 3.9+ and the SQLite CLI. From the repository root:

```sh
node --test test/*.test.mjs
git diff --check origin/main
git ls-files
```

Review the commits to publish, including the screenshot. Use fictional titles and directories. Check both Projects and recovery for normal CLI permissions.

## Install in an isolated desktop

Use a disposable user profile. Set separate `HOME`, `HERDR_APP_HOME`, `HC_SESSION`, `XDG_STATE_HOME`, `CODEX_HOME` and `CLAUDE_CONFIG_DIR` values. Keep the agent stores, CLI executables and core socket separate from your daily workspace. Confirm the core ID before testing. Even `herdr-app check` can run commands.

1. Open Herdr and dismiss Welcome. Save the initial layout and keys. Run `python3 -I install.py` twice. The second install must change nothing.
2. Check every installed mod:

   ```sh
   for mod in projects files schedules resume; do
     herdr-app check "$HERDR_APP_HOME/mods/codexy-$mod" || exit 1
   done
   herdr-app do layout.switch --name codexy-herdr
   herdr-app status
   ```

3. Verify that Import and Schedules open. Return to `main`. Check the original layout and bindings. Test the [Gallery](https://herdr.dev/layouts) file-copy path in another clean home. Copy whole mod directories and merge the layout key scope. The Gallery does not copy the Codex skill.
4. In a home with the previous release, run `python3 -I install.py --upgrade`. Check the new files, unrelated bindings and local additions. Use `--rollback` with the printed backup and compare the original files.

## Check behavior

- **Sessions.** Use the [recipe checks](RECIPE.md#done-when) for import, same-title threads, switches, tab visibility, section moves, close and reopen. Restart only the disposable core and window. Check the actual ID, directory and editor contents for each agent.
- **Session links & URL handler (macOS).** Verify **Copy link**, **Copy session ID** and **Copy Codex link** from `tab-menu` and `past-menu`. Test the URL handler build in a temporary directory without touching `~/Applications` or LaunchServices:

  ```sh
  tmp=$(mktemp -d)
  python3 -I tools/herdr-url-handler/install_handler.py --no-register --app-dir "$tmp"
  python3 -I tools/herdr-url-handler/install_handler.py --uninstall --no-register --app-dir "$tmp"
  rm -rf "$tmp"
  ```

  Verify `dispatch.py --no-activate` against an isolated `HERDR_APP_HOME` before registering `~/Applications/Herdr URL Handler.app`.
- **Workspace.** Check Home, the compact rail, Activity, back/forward, preview and unread markers. Read a sample PR and its patch. Open a text file, a table and a local thumbnail.
- **Schedules page.** Open it from the sidebar and with **Shift+Cmd+S**. Check narrow and wide layouts, search, status, agent and source filters. Click the orange count. Check that the filtered list has one row per affected task. Check **Overview** and **Runs** for times, targets and output. A timestamp alone must not imply success.
- **Delivery.** Use disposable sessions and recording CLI substitutes for Codex, Claude Code, AGY and Pi. Check both destinations, exact IDs, folders, model and effort. Verify the precheck pass, nonzero exit, timeout and manual bypass. Test catch-up inside and outside its window. Restart after a claim. Verify receipt recovery, no duplicate delivery, no terminal input and no transcript in the task file.
- **Codex ownership.** Send one skill request to a disposable thread. Inspect the queue and the receiving thread separately. If resume fails, verify the warning without a second send. On a disposable local heartbeat, check **Run in Herdr → Back to Codex** against both TOML and SQLite. Only one clock can own the task at a time.

Record what used fixtures and what ran against installed software. A fixed local response tests delivery, not a hosted model. A test database does not establish compatibility with a new Codex App build.

## Publish

After the checks pass, push the reviewed revision. Compare the remote branch with the local commit. Install from a fresh public checkout. Check the Gallery entry separately: its index and preview can lag behind GitHub.
