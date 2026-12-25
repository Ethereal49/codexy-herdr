export const defaults = () => ({ sections: [{ id: 'projects', name: 'Projects' }], membership: {}, folded: {}, folders: {} });
// Takes whatever has no section: Projects, and once that's removed, the first section left.
// 'projects' in membership and places means this one, whichever it is now.
export const homeSection = config => config.sections.some(s => s.id === 'projects') ? 'projects' : config.sections[0].id;
export function sectionFor(config, space) {
  const id = config.membership[space.id];
  return config.sections.some(s => s.id === id) ? id : homeSection(config);
}
export function removeSection(config, id) {
  if (config.sections.length < 2) return config;
  return { ...config, sections: config.sections.filter(s => s.id !== id),
    membership: Object.fromEntries(Object.entries(config.membership).map(([key, value]) => [key, value === id ? 'projects' : value])) };
}
export function projectFolder(space, ps) {
  const ids = new Set((space.tabs ?? []).map(t => t.id));
  return ps.find(p => ids.has(p.tab) && p.cwd)?.cwd || space.folder;
}
export function sessionLead(tab, ps) {
  const mine = ps.filter(p => p.tab === tab.id && p.terminal !== null);
  return mine.find(p => p.program?.agent) ?? mine.find(p => p.focused) ?? mine[0];
}
const cleanTitle = title => (title ?? '').trim().replace(/^[^\p{L}\p{N}]+/u, '').trim();
const telling = ({ title, program, terminal, address }) => {
  const live = cleanTitle(title), raw = (title ?? '').trim();
  return live && live !== (terminal ?? address) && live !== program?.name && !/^[~/]|^[A-Za-z]:\\/.test(raw)
    && !live.includes('@') && live.toLowerCase() !== program?.key ? live : null;
};
export function sessionName(tab, ps) {
  const lead = sessionLead(tab, ps);
  if (lead?.linkedTitle) return lead.linkedTitle;
  if (tab.named && tab.name !== lead?.program?.name) return tab.name;
  return lead?.name || lead?.sessionTitle || (lead && telling(lead)) || lead?.program?.name || `Session ${tab.index}`;
}
// One agent among several in a session: its own title, else its program.
export const agentName = a => a.pane_name || a.sessionTitle || telling(a) || a.program?.name || a.address;

export function projectSection(config, row, rows) {
  const parent = row.tree && !config.membership[row.w.id]
    ? rows.find(r => !r.tree && r.g?.repo === row.g?.repo) : null;
  return sectionFor(config, parent?.w ?? row.w);
}

export const RANK = { blocked: 4, done: 3, working: 2, idle: 1 };
export const topStatus = list => list.reduce((top, s) => ((RANK[s] ?? 0) > (RANK[top] ?? 0) ? s : top), null);
// A sub-agent without a pane isn't in agents(): its raw word, error counting as
// blocked. It's never done: it reports to its parent, and the parent's done is the news.
export function kidStatus(kid, listed) {
  const s = listed.get(kid.address) ?? kid.status;
  return s === 'error' ? 'blocked' : s === 'done' ? 'idle' : s;
}
// Live sub-agents of `addr`, depth first, each with the tree lines in front of it.
export function subTree(all, addr, lead = []) {
  const kids = all.filter(k => k.parent === addr && k.state === 'live');
  return kids.flatMap((k, i) => {
    const last = i === kids.length - 1;
    return [{ t: k, lines: [...lead, last ? '└' : '├'] }, ...subTree(all, k.address, [...lead, last ? '' : '│'])];
  });
}
export function duration(ms) {
  const m = Math.floor(ms / 60000);
  if (m < 1) return '<1m';
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}h` : `${Math.floor(h / 24)}d`;
}

// A folder reached through a symlink is the same project as its real path.
export function canon(folder, links = {}) {
  for (const [link, real] of Object.entries(links)) if (folder === link || folder?.startsWith(`${link}/`)) return real + folder.slice(link.length);
  return folder;
}
export function rootOf(folder, roots) {
  let best = null;
  for (const root of roots) if ((folder === root || folder?.startsWith(`${root}/`)) && root.length > (best?.length ?? 0)) best = root;
  return best;
}
export function placeOf(config, folder) {
  const id = config.places?.[folder];
  return config.sections.some(s => s.id === id) ? id : homeSection(config);
}

// What drags leave behind. Only order within a list counts, so one flat list holds them all.
// Keep existing project keys. Only sessions need a prefix in the section order.
export const sessionSlot = id => 'session:' + id;
export function inOrder(items, order = [], keyOf = x => x) {
  const rank = new Map(order.map((key, n) => [key, n]));
  const at = x => rank.get(keyOf(x)) ?? order.length;
  return [...items].sort((x, y) => at(x) - at(y));
}
// `key` beside `target`, or at the top without one.
export function moved(list, key, target, after = false) {
  const rest = list.filter(k => k !== key), at = rest.indexOf(target);
  rest.splice(at < 0 ? 0 : at + (after ? 1 : 0), 0, key);
  return rest;
}
export function remembered(order = [], list) {
  const listed = new Set(list);
  return [...order.filter(key => !listed.has(key)), ...list];
}
// The 1-based index space.move and tab.move take: where it ends up, put in front of position `to`.
export const landingIndex = (ids, id, to) => (ids.indexOf(id) < to ? to : to + 1);
// Next to its neighbours in the section's new order. Spaces stay in their machine's block.
export function spaceIndex(spaces, id, section) {
  const machine = list => list.find(s => s.id === id).machine ?? null;
  const mine = section.filter(s => (s.machine ?? null) === machine(section));
  const n = mine.findIndex(s => s.id === id), next = mine[n + 1], prev = mine[n - 1];
  if (!next && !prev) return null;
  const ids = spaces.map(s => s.id);
  return landingIndex(ids, id, next ? ids.indexOf(next.id) : ids.indexOf(prev.id) + 1);
}

export function initials(name) {
  const parts = name.replace(/([a-z])([A-Z])/g, '$1 $2').match(/[\p{L}\p{N}]+/gu) ?? [];
  const letters = parts.length > 1 ? parts.map(p => Array.from(p)[0]) : Array.from(parts[0] || '?');
  return letters.slice(0, 2).join('').toUpperCase();
}
