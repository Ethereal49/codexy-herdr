# Publish Codexy Herdr

Publish the whole layout from this repository. Keep the Projects tree, automatic recovery, Schedules panel, clock and companion skill in the same release.

1. Run `node --test test/*.test.mjs`. In a clean Herdr Desktop profile, run the README install commands. Verify that `main` still works and that `codexy-herdr` can open Import and Schedules.
2. Use a disposable Codex thread to confirm that opening a history row resumes that thread and a scheduled run reaches it once. With a disposable Codex App task, confirm **Run in Herdr → Back to Codex** returns the task to its original scheduler. Do not test writes against an existing task.
3. Review the tracked file list and `preview.png` for personal data. Create a public GitHub repository named `codexy-herdr`, push the reviewed commit, and add the `herdr-layout` topic.
4. Open the project in the [Herdr Gallery](https://herdr.dev/layouts) after indexing. Check the screenshot and instructions, then try the Gallery installation in a fresh Herdr home. Keep the installer in the README: it also adds the Codex skill, which is outside the Gallery layout payload.

The local smoke test uses demo data and a stand-in for Codex. It verifies Herdr integration and the exact thread and command arguments. Use step 2 to check a live Codex App build before claiming compatibility with that build.
