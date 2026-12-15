// Restore a kept terminal only if the core replaced its original shell.
// An ordinary agent exit returns to the same shell PID.
import { View, div } from 'gpui-kit';
import { terminals, hc, exec, home, appHome, readTextFile, checking, shared } from 'herdr';
import * as fs from 'fs/promises';

const EVERY = 5000;
const BINDINGS = 'codexy-projects.bindings';
const FILE = () => `${appHome()}/data/codexy-resume.json`;
const SHELLS = new Set(['zsh', 'bash', 'fish', 'sh', '-zsh', '-bash']);
const validId = (id, kind) => typeof id === 'string' && (kind === 'agy'
  ? /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)
  : /^[a-zA-Z0-9][a-zA-Z0-9-]*$/.test(id));
const localIndex = async (...args) => {
  const r = await exec('python3', ['-I', `${appHome()}/mods/codexy-projects/importer.py`, ...args]);
  if (r.code !== 0) throw new Error(r.stderr);
  return JSON.parse(r.stdout);
};

const base = s => String(s ?? '').split('/').pop();

const AGENTS = {
  agy: { resume: id => `agy --conversation ${id}` },
  claude: { resume: id => `claude --resume ${id}` },
  codex: { resume: id => `codex --no-daemon resume ${id}` },
  pi: { resume: id => `pi --session ${id}` },
};

// Which agent runs in the foreground: its name, or the script a node wrapper runs.
function kindOf(t) {
  const fg = t.foreground;
  const [exe, script] = fg?.argv ?? t.argv ?? [];
  const wrapped = ['node','nodejs','bun','env'].includes(base(exe)) ? script : null;
  for (const n of [t.report?.app, t.status?.app, fg?.name, exe, wrapped]) {
    const name = base(n);
    if (name === 'antigravity') return 'agy';
    if (name === 'claude-code') return 'claude';
    if (Object.hasOwn(AGENTS, name)) return name;
  }
  return null;
}

// OSC 7577 starts Pi inside the new shell. A second command can land in Pi's editor.
async function needsPiFallback() {
  try {
    const core = await hc(['server', 'status', '--json']);
    if (core.code !== 0) return false;
    const [major, minor, patch] = JSON.parse(core.stdout).version.split('.').map(Number);
    if (major === 0 && minor === 1 && patch < 23) return true;
    const pi = await exec('pi', ['--version'], { timeout: 3000 });
    return pi.code === 0 && /^(0\.\d+|1\.[0-6])\.\d+\b/.test(pi.stdout.trim());
  } catch { return false; }
}

// The layout snapshot can be stale by the time the previous terminal has resumed.
async function stillShell(t) {
  try {
    const r = await hc(['get', t.address, '--json']);
    if (r.code !== 0) return false;
    const data = JSON.parse(r.stdout), live = data.terminal ?? data;
    return live.address === t.address && live.state === 'live' && live.keep !== false && !live.status &&
      live.pid === t.pid && live.created_ms === t.created_ms && live.foreground?.pid === t.pid && SHELLS.has(live.foreground?.name);
  } catch { return false; }
}

export default class AgentResume extends View {
  init(_props, cx) {
    if (checking()) return;
    this.busy = false;
    cx.spawn(async () => this.tick());
    cx.timer.every(EVERY, cx => cx.spawn(async () => this.tick()));
  }

  async load() {
    return JSON.parse((await readTextFile(FILE())) ?? '{}');
  }

  async tick() {
    if (this.busy) return;
    this.busy = true;
    try {
      this.seen ??= await this.load();
      let dirty = false;
      const local = terminals().filter(t => t.state === 'live' && t.pid && !t.address.includes('/'));
      const bindings = shared(BINDINGS) ?? {};
      const pids = local.filter(t => kindOf(t) === 'agy' && t.foreground?.pid)
        .map(t => String(t.foreground.pid));
      const agy = pids.length ? await localIndex('agy-sessions', ...pids).catch(() => null) : {};
      for (const t of local) {
        const kind = kindOf(t);
        const rec = this.seen[t.address];
        const fg = t.foreground?.pid, link = bindings[t.address];
        const current = link?.kind === kind && link?.pid === t.pid && link.created_ms === t.created_ms && (!fg || fg === link.fg);
        if (kind === 'pi' || (!kind && rec?.kind === 'pi')) {
          // A core upgrade can replace the shell without restarting this layout.
          if (this.piFallback == null || (this.piFallback && !kind && rec.pid !== t.pid && SHELLS.has(t.foreground?.name))) {
            this.piFallback = await needsPiFallback();
          }
          if (!this.piFallback) {
            if (rec) { delete this.seen[t.address]; dirty = true; }
            continue;
          }
        }
        if (kind) {
          // A CLI can change conversations without replacing its process. Never
          // infer a Codex ID independently from the folder or launch label.
          if (kind === 'agy' && (!agy || !fg)) continue;
          if (kind === 'codex' && !current && rec?.verified && rec.pid === t.pid && rec.created_ms === t.created_ms) {
            const argv = t.foreground?.argv;
            if (!fg || fg === rec.fg || (!rec.fg && argv?.at(-2) === 'resume' && argv.at(-1) === rec.sid)) continue;
          }
          let cwd = t.foreground?.cwd || t.cwd || null;
          const sid = kind === 'agy' ? agy[fg] : kind === 'pi' ? await this.legacyPi(t, cwd, local)
            : current ? link.sid : kind === 'claude' && fg ? await this.claudeId(fg) : null;
          if (validId(sid, kind)) {
            if (current && link.cwd) cwd = link.cwd;
            else if (rec?.sid === sid && rec.cwd) cwd = rec.cwd;
            else if (kind === 'claude') cwd = (await this.transcriptCwd(sid)) ?? cwd;
            const record = { kind, sid, pid:t.pid, created_ms:t.created_ms, cwd };
            if (kind === 'codex') Object.assign(record, { verified:true, fg:link.fg });
            if (Object.keys(record).every(key => record[key] === rec?.[key])) continue;
            this.seen[t.address] = record; dirty = true;
          } else if (rec && (kind !== 'claude' || current || rec.kind !== kind)) {
            delete this.seen[t.address]; dirty = true;
          }
        } else if (rec && SHELLS.has(t.foreground?.name)) {
          delete this.seen[t.address];
          dirty = true;
          // same address, new shell process: the core replaced a lost terminal
          if (rec.pid && rec.pid !== t.pid && Object.hasOwn(AGENTS, rec.kind) && validId(rec.sid, rec.kind) &&
              (rec.kind === 'codex' ? rec.verified && rec.created_ms === t.created_ms : rec.created_ms == null || rec.created_ms === t.created_ms) &&
              (rec.cwd == null || (typeof rec.cwd === 'string' && rec.cwd.startsWith('/') && !/[\x00-\x1f\x7f]/.test(rec.cwd)))) {
            if (!(await stillShell(t))) continue;
            const cd = rec.cwd ? `cd -- '${rec.cwd.replace(/'/g, "'\\''")}' && ` : '';
            const result = await hc(['send', t.address, cd + AGENTS[rec.kind].resume(rec.sid)]);
            // Keep the ID while the new agent starts, never the old foreground PID.
            if (rec.kind !== 'pi' && result.code === 0) this.seen[t.address] = { ...rec, pid:t.pid, created_ms:t.created_ms, fg:undefined };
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

  async claudeId(pid) {
    try {
      const [id] = await localIndex('resume-candidates', 'claude', String(pid), '', '');
      return id;
    } catch { return null; }
  }

  async legacyPi(t, cwd, local) {
    const argv = t.foreground?.argv ?? t.argv ?? [], at = argv.indexOf('--session');
    if (at >= 0) return argv[at + 1];
    if (!cwd || local.some(k => k !== t && kindOf(k) === 'pi' && (k.foreground?.cwd || k.cwd) === cwd)) return null;
    const dir = home() + '/.pi/agent/sessions/--' + cwd.replace(/^\//, '').replace(/\//g, '-') + '--';
    try {
      const r = await exec('ls', [dir]);
      const ids = r.stdout.split('\n').map(f => f.match(/_([^_]+)\.jsonl$/)?.[1]).filter(id => validId(id));
      return ids.length === 1 ? ids[0] : null;
    } catch { return null; }
  }

  render() { return div(); }
}
