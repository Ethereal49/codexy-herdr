import { appHome, exec, hc, home } from 'herdr';
import { PROJECTS } from './profile.mjs';
import { kindOf, sameProcess, validId } from './policy.mjs';

async function index(...args) {
  const r = await exec('python3', ['-I', `${appHome()}/mods/${PROJECTS}/importer.py`, ...args]);
  if (r.code !== 0) throw new Error(r.stderr);
  return JSON.parse(r.stdout);
}

export async function agyLocks(local) {
  const pids = local.filter(t => kindOf(t) === 'agy' && t.foreground?.pid).map(t => String(t.foreground.pid));
  return pids.length ? index('agy-sessions', ...pids).catch(() => null) : {};
}

// A capable core already launches Pi using OSC 7577. Never type into its editor.
export async function needsPiFallback() {
  try {
    const core = await hc(['server', 'status', '--json']);
    if (core.code !== 0) return false;
    const [major, minor, patch] = JSON.parse(core.stdout).version.split('.').map(Number);
    if (major === 0 && minor === 1 && patch < 23) return true;
    const pi = await exec('pi', ['--version'], { timeout: 3000 });
    return pi.code === 0 && /^(0\.\d+|1\.[0-6])\.\d+\b/.test(pi.stdout.trim());
  } catch { return false; }
}

async function legacyPi(t, cwd, local) {
  const argv = t.foreground?.argv ?? t.argv ?? [], at = argv.indexOf('--session');
  if (at >= 0) {
    if (at !== argv.lastIndexOf('--session')) return;
    const arg = argv[at + 1];
    return arg?.endsWith('.jsonl') ? arg.match(/_([a-f0-9-]{36})\.jsonl$/)?.[1] : arg;
  }
  if (!cwd || local.some(k => k !== t && kindOf(k) === 'pi' && (k.foreground?.cwd || k.cwd) === cwd)) return;
  const dir = home() + '/.pi/agent/sessions/--' + cwd.replace(/^\//, '').replace(/\//g, '-') + '--';
  try {
    const r = await exec('ls', [dir]);
    const ids = r.stdout.split('\n').map(f => f.match(/_([^_]+)\.jsonl$/)?.[1]).filter(id => validId(id));
    if (r.code === 0 && ids.length === 1) return ids[0];
  } catch { return null; }
}

export async function identify(t, kind, rec, { bindings, agy, local }) {
  const fg = t.foreground?.pid, link = bindings[t.address];
  const current = sameProcess(t, kind, link);
  let cwd = t.foreground?.cwd || t.cwd || null;
  let sid;
  if (kind === 'agy') {
    if (!agy || !fg) return sameProcess(t, kind, rec) ? rec : undefined;
    sid = agy[fg];
  } else if (kind === 'pi') {
    sid = await legacyPi(t, cwd, local);
  } else if (current) {
    sid = link.sid;
  } else if (kind === 'claude') {
    if (fg) [sid] = await index('resume-candidates', 'claude', String(fg), '', '').catch(() => []);
    if (!sid && sameProcess(t, kind, rec)) return rec;
  } else if (rec?.verified && rec.kind === 'codex' && rec.pid === t.pid && rec.created_ms === t.created_ms) {
    // A second restart can precede the first sidebar scan.
    const argv = t.foreground?.argv;
    if (!fg || fg === rec.fg || (!rec.fg && argv?.at(-2) === 'resume' && argv.at(-1) === rec.sid)) return rec;
  }
  if (!validId(sid, kind)) return;
  if (current && link.sid === sid && link.cwd) cwd = link.cwd;
  else if (rec?.sid === sid && rec.cwd) cwd = rec.cwd;
  else if (kind === 'claude') cwd = await index('transcript-cwd', sid).catch(() => null) ?? cwd;
  const record = { kind, sid, pid:t.pid, created_ms:t.created_ms, cwd };
  if (kind === 'codex') Object.assign(record, { verified:true, fg:link.fg });
  if (kind === 'claude' || kind === 'agy') record.fg = fg ?? link?.fg;
  return Object.keys(record).every(key => record[key] === rec?.[key]) ? rec : record;
}
