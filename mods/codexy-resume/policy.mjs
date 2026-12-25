import { CLAUDE_ARGS, AGY_ARGS } from './profile.mjs';

const commands = {
  agy: ['agy', '--conversation'],
  claude: ['claude', '--resume'],
  codex: ['codex', '--no-daemon', 'resume'],
  pi: ['pi', '--session'],
};
const profileArgs = { agy: AGY_ARGS, claude: CLAUDE_ARGS };
const base = word => String(word ?? '').split('/').pop();
const shells = new Set(['zsh', 'bash', 'fish', 'sh', '-zsh', '-bash']);
export const isShell = t => shells.has(t.foreground?.name);
export const validId = (id, kind) => typeof id === 'string' && (kind === 'agy'
  ? /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)
  : /^[a-zA-Z0-9][a-zA-Z0-9-]*$/.test(id));

export function kindOf(t) {
  const fg = t.foreground;
  const [exe, script] = fg?.argv ?? t.argv ?? [];
  const wrapped = ['node','nodejs','bun','env'].includes(base(exe)) ? script : null;
  for (const word of [t.report?.app, t.status?.app, fg?.name, exe, wrapped]) {
    const name = base(word);
    if (name === 'antigravity') return 'agy';
    if (name === 'claude-code') return 'claude';
    if (Object.hasOwn(commands, name)) return name;
  }
  return null;
}

export function sameProcess(t, kind, record) {
  return record?.kind === kind && record.pid === t.pid && record.created_ms === t.created_ms &&
    (!t.foreground?.pid || t.foreground.pid === record.fg);
}

export function replacementCommand(t, rec) {
  if (!rec?.pid || rec.pid === t.pid || !isShell(t) || t.keep === false) return;
  const { kind, sid, cwd } = rec;
  if (!Object.hasOwn(commands, kind) || !validId(sid, kind)) return;
  if (kind === 'codex' && !rec.verified) return;
  if ((kind === 'codex' || rec.created_ms != null) && rec.created_ms !== t.created_ms) return;
  if (cwd != null && (typeof cwd !== 'string' || !cwd.startsWith('/') || /\p{Cc}/u.test(cwd))) return;
  const cd = cwd ? `cd -- '${cwd.replace(/'/g, "'\\''")}' && ` : '';
  const [exe, ...rest] = commands[kind];
  return cd + [exe, ...(profileArgs[kind] ?? []), ...rest, sid].join(' ');
}

export function sameShell(t, live) {
  return live.address === t.address && live.state === 'live' && live.keep !== false && !live.status &&
    live.pid === t.pid && live.created_ms === t.created_ms && live.foreground?.pid === t.pid && isShell(live);
}
