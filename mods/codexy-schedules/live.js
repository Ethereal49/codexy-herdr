import { agents, shared, setShared, terminals, layout, props } from 'herdr';
import { MOD, PROJECTS } from './profile.mjs';
import { buildRows, summary } from './rows.mjs';
import { agentKind } from './targets.mjs';

export const desk = () => layout()?.children?.find(n=>n.id==='work')?.children?.find(n=>n.id==='desk');
export const visible = () => props()?.overlay !== undefined || desk()?.active === 'schedules-page';

export function publish(tasks, scan) {
  const next = summary(buildRows(tasks, scan, Date.now(), liveAgents()));
  if (scan?.errors?.length) next.incomplete=true;
  const key = MOD + '.summary', old = shared(key);
  if (!old || old.count !== next.count || old.attention !== next.attention || old.incomplete !== next.incomplete) setShared(key, next);
}

export function liveAgents() {
  const links = shared(PROJECTS + '.bindings');
  const sessions = shared(PROJECTS + '.sessions') ?? {};
  const live = new Map(terminals().filter(t => t.state === 'live').map(t => [t.address, t]));
  return agents().filter(a => !a.address.includes('/')).map(a => {
    const link = links?.[a.address], t = live.get(a.address);
    if (!link) return { ...a, sid:links ? null : sessions[a.address] };
    const current = t && link.kind === agentKind(a) && t.pid === link.pid && t.created_ms === link.created_ms &&
      (!t.foreground?.pid || t.foreground.pid === link.fg);
    return { ...a, sid:current ? link.sid : null };
  });
}
