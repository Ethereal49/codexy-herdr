// Resumes Claude Code, Codex and Pi in terminals herdr-core replaced with a plain shell
// (reboot, core crash). A zero-height block in the layout runs it. Every few seconds it records,
// per terminal address, the session of the agent in the foreground. When a terminal's shell pid
// changes while its foreground is a shell again, the core re-created it: type the resume command
// into it. A normal exit keeps the shell pid, so it is left alone.
//
// Session lookup: Claude writes ~/.claude/sessions/<pid>.json, so its id is exact. Codex titles
// its terminal "<thread name> | <folder>", which is matched to its thread name. Pi has no such
// link, and Codex falls back the same way: the newest session for the terminal's folder that no
// other terminal already holds (a guess when several agents share one folder).
import { View, div } from 'gpui-kit';
import { terminals, hc, exec, home, appHome } from 'herdr';
import * as fs from 'fs/promises';

const EVERY = 5000;
const FILE = () => `${appHome()}/data/codexy-resume.json`;
const SHELLS = new Set(['zsh', 'bash', 'fish', 'sh', '-zsh', '-bash']);
const validId = id => typeof id === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9-]*$/.test(id);
const localIndex = async (...args) => {
  const r = await exec('python3', ['-I', `${appHome()}/mods/codexy-projects/importer.py`, ...args]);
  if (r.code !== 0) throw new Error(r.stderr);
  return JSON.parse(r.stdout);
};

const base = s => String(s ?? '').split('/').pop();

const AGENTS = {
  claude: { resume: id => `claude --resume ${id}` },
  codex: { resume: id => `codex --no-daemon resume ${id}` },
  pi: { resume: id => `pi --session ${id}` },
};

// Which agent runs in the foreground: its name, or the script a node wrapper runs.
function kindOf(fg) {
  for (const n of [fg?.name, ...(fg?.argv ?? []).slice(0, 2)]) if (Object.hasOwn(AGENTS, base(n))) return base(n);
  return null;
}

export default class AgentResume extends View {
  init(_props, cx) {
    this.busy = false;
    cx.spawn(async cx => { this.seen = await this.load(); await this.tick(); });
    cx.timer.every(EVERY, cx => { cx.spawn(async cx => { if (this.seen) await this.tick(); }); });
  }

  async load() {
    try { return JSON.parse(await fs.readFile(FILE(), 'utf8')); } catch { return {}; }
  }

  async tick() {
    if (this.busy) return;
    this.busy = true;
    try {
      let dirty = false;
      for (const t of terminals()) {
        if (t.state !== 'live' || t.address.includes('/')) continue;
        const kind = kindOf(t.foreground);
        const rec = this.seen[t.address];
        if (kind) {
          // a record for this very process and agent stays as it is
          if (rec && rec.pid === t.pid && rec.kind === kind) continue;
          let cwd = t.foreground.cwd ?? t.cwd;
          const sid = await this.sessionOf(kind, t.foreground.pid, cwd, t.address, t.title);
          if (sid) {
            // a session resumed from ~ must not forget the folder it belongs to
            if (rec?.sid === sid) cwd = rec.cwd;
            else if (kind === 'claude') cwd = (await this.transcriptCwd(sid)) ?? cwd;
            this.seen[t.address] = { kind, sid, pid: t.pid, cwd }; dirty = true;
          }
        } else if (rec && SHELLS.has(t.foreground?.name)) {
          delete this.seen[t.address];
          dirty = true;
          // same address, new shell process: the core replaced a lost terminal
          if (rec.pid !== t.pid && Object.hasOwn(AGENTS, rec.kind) && validId(rec.sid) &&
              (rec.cwd == null || (typeof rec.cwd === 'string' && rec.cwd.startsWith('/') && !/[\x00-\x1f\x7f]/.test(rec.cwd)))) {
            // the new shell may start in ~, and agents look sessions up by folder
            const cd = rec.cwd ? `cd -- '${rec.cwd.replace(/'/g, "'\\''")}' && ` : '';
            await hc(['send', t.address, cd + AGENTS[rec.kind].resume(rec.sid)]);
          }
        }
      }
      if (dirty) await fs.writeFile(FILE(), JSON.stringify(this.seen, null, 1));
    } catch (e) {
      console.log(`codexy-resume: ${e}`);
    } finally {
      this.busy = false;
    }
  }

  // The folder a Claude session was started in: the first "cwd" in its transcript.
  async transcriptCwd(sid) {
    try { return await localIndex('transcript-cwd', sid); } catch { return null; }
  }

  // Session ids other terminals already hold.
  claimed(address) {
    return new Set(Object.entries(this.seen).filter(([a]) => a !== address).map(([, r]) => r.sid));
  }

  async sessionOf(kind, pid, cwd, address, title) {
    try {
      if (kind === 'claude' || kind === 'codex') {
        const ids = await localIndex('resume-candidates', kind, String(pid ?? ''), cwd ?? '', title ?? '');
        return ids.find(id => validId(id) && (kind === 'claude' || !this.claimed(address).has(id))) ?? null;
      }
      const taken = this.claimed(address);
      if (kind === 'pi') {
        const dir = `${home()}/.pi/agent/sessions/--${String(cwd).replace(/^\//, '').replace(/\//g, '-')}--`;
        const r = await exec('ls', ['-t', dir]);
        return String(r.stdout ?? r).split('\n')
          .map(f => f.match(/_([^_]+)\.jsonl$/)?.[1])
          .find(id => validId(id) && !taken.has(id)) ?? null;
      }
    } catch { return null; }
    return null;
  }

  render() { return div(); }
}
