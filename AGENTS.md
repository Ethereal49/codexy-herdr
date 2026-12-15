# codexy-herdr

Ship Projects, Files, Schedules and session recovery as one Herdr Desktop layout.

- Keep each mod self-contained. Herdr resolves relative imports inside the mod. Put its entry point in `main.js`. Share verified session bindings through Herdr, not by matching titles in each view.
- `layouts/`, complete `mods/` trees and `keys.json` form the Gallery payload. `install.py` also installs the optional `skills/codexy-schedule/`. Preserve unrelated bindings and support upgrade and rollback.
- Run `node --test test/*.test.mjs` with Node 22.15+ (`module.registerHooks`), Python 3.9+ and the SQLite CLI. Use [RELEASE.md](RELEASE.md) for isolated install, desktop and restart checks. Even `herdr-app check` can run real commands.
- Keep generated evidence under ignored `artifacts/`. `preview.png` is the only shipped screenshot and must use demo data.
- Never copy live configuration, histories, databases, tasks, or credentials into this repo. For UI verification use a separate `HOME`, `HERDR_APP_HOME`, `HC_SESSION`, `XDG_STATE_HOME`, `CODEX_HOME` and `CLAUDE_CONFIG_DIR`.
- Agent launches use normal permissions. Reads of external stores must be read-only. Changes to Codex automations go through `codex_ops.py` only, from an explicit action. Do not run release tests against real tasks or open terminals.
