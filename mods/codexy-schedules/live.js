import { agents, shared, terminals } from 'herdr';
import { PROJECTS } from './profile.mjs';
import { isCodex } from './targets.mjs';

export function liveCodex() {
  const links = shared(PROJECTS + '.bindings') ?? {};
  const sessions = shared(PROJECTS + '.sessions') ?? {};
  const live = new Map(terminals().filter(t => t.state === 'live').map(t => [t.address, t]));
  return agents().filter(a => isCodex(a) && !a.address.includes('/')).map(a => {
    const link = links[a.address], t = live.get(a.address);
    if (!link) return { ...a, sid:sessions[a.address] };
    const current = t && link.kind === 'codex' && t.pid === link.pid && t.created_ms === link.created_ms &&
      (!t.foreground?.pid || t.foreground.pid === link.fg);
    return { ...a, sid:current ? link.sid : null };
  });
}
