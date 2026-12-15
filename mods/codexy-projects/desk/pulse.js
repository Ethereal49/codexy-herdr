import { shared, setShared } from 'herdr';
import { MOD } from '../profile.mjs';
import { RANK } from '../model.mjs';

export const hour = 3600000;

// The sidebar observes transitions even while the desk shows a terminal.
// Tool events stay in Home's memory.
export const pulseKey = MOD + '.pulse';
export function recordPulse(view, agents, terms, now, visible) {
  const byAddress = new Map(agents.map(a => [a.address, a]));
  const live = new Map(terms.filter(k => k.state === 'live').map(k => [k.address, k]));
  const prev = view.timeline ?? shared(pulseKey) ?? {}, next = {};
  let dirty = false;
  // A detached worker can have no parent. Only a project pane makes it a session.
  for (const id of visible) {
    if (!id) continue;
    const a = byAddress.get(id), k = live.get(id) ?? {}, saved = view.sessionOf[id];
    const attached = view.states[saved];
    if (k.parent || !(a || attached || (k.status && (k.reported || k.program?.agent)))) continue;
    const source = a?.status ?? (k.reported ? k.status : null) ?? attached ?? k.status;
    const status = source === 'error' ? 'blocked' : RANK[source] ? source : 'idle';
    const kind = saved && view.index?.sessions.find(s => s.id === saved)?.kind;
    const prior = prev[id];
    const switched = prior?.sid && saved && prior.sid !== saved;
    const old = !switched && prior?.created === k.created_ms ? prior : undefined;
    let points = old?.points ?? [], worked = old?.worked;
    const last = points.at(-1), since = a?.since ?? (saved && !k.reported ? null : k.status_ms);
    const turns = k.turn != null && old?.turn != null ? k.turn - old.turn : 0;
    if (last?.status !== status || turns) {
      const reported = since > 0 && since <= now && since >= (k.created_ms ?? 0) && (!last || since > last.at);
      const at = reported ? since : now;
      // The core advances the turn when work stops, including approval pauses.
      if (last?.status === 'working' && status !== 'working' && (turns === 0 || turns === 1)) {
        worked = { ms:(worked?.ms ?? 0) + at - last.at, estimated:!!(worked?.estimated || last.observed || !reported) };
      } else if (turns || (status === 'working' && last?.status !== 'blocked')) {
        worked = undefined;
      }
      points = [...points, reported ? { at, status } : { at, status, observed:true }];
      while (points.length > 240 || points[1]?.at < now - hour) points.shift();
      dirty = true;
    }
    if (kind !== old?.kind || old?.turn !== k.turn || saved !== old?.sid) dirty = true;
    next[id] = { created: k.created_ms, kind, sid:saved, turn:k.turn, worked, points };
  }
  view.timeline = next;
  if (dirty || Object.keys(prev).length !== Object.keys(next).length) setShared(pulseKey, next);
}
