# codexy-herdr

One Herdr Desktop layout for a Codex-style workspace: project/session tree, session recovery, and schedules. Keep all three features in the package.

- `layouts/`, `mods/`, `keys.json`: Herdr Gallery payload. `skills/`: same-thread scheduling for Codex. `install.py`: installs both without replacing another layout, mod, skill, or binding.
- `test/`: run `node --test test/*.test.mjs` (Node 22, Python 3 and SQLite CLI). Run `herdr-app check` against each installed mod, then switch to the layout in an isolated Herdr home/core.
- Keep generated evidence under ignored `artifacts/`. `preview.png` is the only shipped screenshot and must use demo data.
- Never copy live configuration, histories, databases, tasks, or credentials into this repo. For UI verification use a separate `HERDR_APP_HOME`, `HC_SESSION`, `XDG_STATE_HOME`, `CODEX_HOME` and `CLAUDE_CONFIG_DIR`.
- Agent launches use normal permissions. Reads of external stores must be read-only. Changes to Codex automations go through `codex_ops.py` only, from an explicit action. Do not run release tests against real tasks or open terminals.
