import { panes, shared } from 'herdr';
import { KEY } from '../profile.mjs';
import { readIndex, terminalDetail } from './local.js';

export const KIND = { agy: { key: 'antigravity', name: 'AGY', icon: 'icons/antigravity.svg' }, codex: { name: 'Codex', icon: 'icons/codex.svg' }, claude: { name: 'Claude Code', icon: 'icons/claude.svg' }, pi: { name: 'Pi', icon: 'icons/pi.svg', tint: true } };
const isAgy = a => a.app === 'antigravity' || a.program?.key === 'antigravity';

export function linkedPanes() {
  const titles = shared(KEY + '.linkedTitles') ?? {};
  return panes().map(p => titles[p.terminal] ? { ...p, linkedTitle:titles[p.terminal] } : p);
}

export class AgentTitles {
  agyTitles = {};
  apply(item) {
    return isAgy(item) ? { ...item, sessionTitle: this.agyTitles[item.address ?? item.terminal] } : item;
  }
  // AGY doesn't set a terminal title. Look up only local foreground processes, never by project.
  refresh(list, now, cx) {
    const local = list.filter(a => isAgy(a) && !a.address.includes('/'));
    const key = local.map(a => `${a.address}:${a.since}`).join(',');
    if (key === this.agyKey && now < this.agyDue) return;
    this.agyKey = key;
    this.agyDue = now + 30000;
    if (!local.length) { this.agyTitles = {}; return; }
    cx.spawn(async cx => {
      const details = await Promise.all(local.map(a => terminalDetail(a.address).catch(() => null)));
      const active = details.filter(t => t?.foreground?.pid);
      const pids = active.map(t => String(t.foreground.pid));
      const titles = pids.length ? await readIndex('agy-titles', ...pids).catch(() => ({})) : {};
      if (this.agyKey !== key) return;
      this.agyTitles = Object.fromEntries(active.map(t => [t.address, titles[t.foreground.pid]]));
      cx.notify();
    });
  }
}
