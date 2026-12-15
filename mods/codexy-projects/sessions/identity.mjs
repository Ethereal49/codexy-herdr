import { canon } from '../model.mjs';

export const resumeFlag = { agy:'--conversation', claude:'--resume', codex:'resume', pi:'--session' };
export const agentKind = name => name === 'antigravity' ? 'agy' : name === 'claude-code' ? 'claude'
  : Object.hasOwn(resumeFlag, name) ? name : null;

export function boundId(k, kind, link) {
  return link && k?.pid && k.created_ms && link.kind === kind && link.pid === k.pid &&
    link.created_ms === k.created_ms && (!k.foreground?.pid || link.fg === k.foreground.pid) ? link.sid : null;
}

export function terminalKind(k) {
  const fg = k.foreground;
  const [exe, script] = (fg?.argv ?? k.argv ?? []).slice(0, 2).map(word => word.split('/').pop());
  return agentKind(k.report?.app ?? k.status?.app) ?? agentKind(fg?.name) ?? agentKind(exe)
    ?? (['node','nodejs','bun','env'].includes(exe) ? agentKind(script) : null);
}

export function requestedId(k, kind, sessions = []) {
  const argv = k.foreground?.argv ?? k.argv ?? [];
  const flag = kind === 'claude' && argv.includes('attach') ? 'attach' : resumeFlag[kind];
  const at = argv.indexOf(flag);
  if (at < 0 || at !== argv.lastIndexOf(flag)) return null;
  const arg = argv[at + 1];
  if (kind === 'pi' && arg?.endsWith('.jsonl')) return arg.match(/_([a-f0-9-]{36})\.jsonl$/)?.[1];
  if (flag === 'attach' && /^[0-9a-f]{8,}$/.test(arg)) {
    const matches = sessions.filter(s => s.kind === kind && s.id.startsWith(arg));
    if (matches.length === 1) return matches[0].id;
  }
  if (kind === 'codex' && arg?.startsWith('-')) {
    return argv.slice(at + 1).find(word => /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(word));
  }
  return arg;
}

export function threadTitle(title) {
  const text = (title ?? '').replace(/\s+/g, ' ').trim().replace(/^\[ [!.] \] Action Required \| /, '').replace(/^[⠀-⣿]+\s*/u, '');
  const end = text.lastIndexOf(' | ');
  return (end > 0 ? text.slice(0,end) : text).trim();
}

function titleMatch(k, folder, sessions, running, title, prefix) {
  if (!prefix || !folder) return;
  const matches = sessions.filter(s => s.kind === 'codex' && s.cwd === folder &&
    (prefix === title ? s.title === title : s.title.startsWith(prefix)));
  if (matches.length !== 1) return;
  const s = matches[0];
  if (running[s.id]) return running[s.id].length ? s.id : undefined;
  // An idle CLI can release its rollout. Require a complete title and a new CLI
  // thread created during this terminal's lifetime, not just a recent update.
  if (k.reported && k.turn > 0 && k.created_ms && s.cliCreated >= k.created_ms && !s.archived &&
      prefix === title && title.length < 120 && k.title.includes(' | ')) return s.id;
}

// A launch label says what was requested, not what the CLI is showing now.
export function resolveSessions(running, terminals, sessions, { links, previous = {} } = {}) {
  const byId = new Map(sessions.map(s => [s.id,s]));
  const open = Object.entries(running), choices = new Map(), bindings = {};
  for (const k of terminals) {
    if (k.address.includes('/') || (k.state && k.state !== 'live')) continue;
    const kind = terminalKind(k), fg = k.foreground?.pid, pid = fg ?? k.pid;
    if (!kind && (k.foreground?.name || k.foreground?.argv?.length || k.argv?.length)) continue;
    const old = previous[k.address], folder = canon(k.foreground?.cwd || k.cwd, links);
    const prior = boundId(k, kind, old);
    const requested = kind && requestedId(k, kind, sessions);
    const title = kind === 'codex' ? threadTitle(k.title) : '', prefix = title.replace(/(\.\.\.|…)$/, '');
    const titled = title && titleMatch(k, folder, sessions, running, title, prefix);
    const conflicts = id => prefix && k.reported && k.title.includes(' | ') && (prefix === title
      ? title.slice(0,120) !== byId.get(id)?.title : !byId.get(id)?.title?.startsWith(prefix));
    // Prefer the process nearest the foreground over its nested agents.
    const held = pid ? open.filter(([,chain]) => chain.includes(pid)) : [];
    const depth = Math.min(...held.map(([,chain]) => chain.indexOf(pid)));
    const nearest = held.filter(([,chain]) => chain.indexOf(pid) === depth);
    const owner = nearest.length === 1 && nearest[0][0];
    const shared = kind === 'codex' && nearest.length > 1 && nearest.every(([,chain]) => chain[0] === nearest[0][1][0]);
    let id, rank;
    // Even one remaining file in a shared daemon can belong to a different CLI.
    if (owner && (kind !== 'codex' || running[owner][0] === pid || (k.foreground?.argv ?? k.argv)?.includes('--no-daemon') ||
        owner === titled || ((!requested || owner === requested) && !conflicts(owner)))) {
      id = owner; rank = 3;
    } else if (!held.length || shared || (kind === 'codex' && owner)) {
      if (titled && (titled === prior || k.reported)) {
        id = titled; rank = 2;
      } else if (kind === 'codex' && prior && !titled && (!title || title === byId.get(prior)?.title)) {
        id = prior; rank = 2;
      } else if (requested && !conflicts(requested)) {
        id = requested; rank = 2;
      } else if (titled) {
        id = titled; rank = 1;
      }
    }
    const s = byId.get(id);
    if ((kind === 'codex' || kind === 'claude') && k.pid) {
      bindings[k.address] = { kind, pid:k.pid, created_ms:k.created_ms, fg:fg ?? (prior ? old.fg : undefined), sid:null };
    }
    if (!s || (kind && s.kind !== kind)) continue;
    const other = choices.get(id);
    if (!other || other.rank < rank) choices.set(id,{ rank, address:k.address });
    else if (other.rank === rank) other.address = null;
  }
  const here = {}, ambiguous = new Set();
  for (const [id,{ address }] of choices) {
    if (!address) { ambiguous.add(id); continue; }
    here[id] = address;
    if (bindings[address]) Object.assign(bindings[address], { sid:id, cwd:byId.get(id).cwd });
  }
  return { here, bindings, ambiguous };
}
