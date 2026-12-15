import { canon, defaults, placeOf, rootOf } from '../model.mjs';
import { resumeFlag } from '../sessions/identity.mjs';

// What the import dialog lists: Codex's own structure, each session once.
export function pickerGroups(index) {
  const filed = s => index.sections.some(x => x.id === s.section);
  const newest = list => [...list].sort((x, y) => y.at - x.at);
  const active = newest(index.sessions.filter(s => !s.archived));
  const project = p => ({ ...p, sessions: active.filter(s => s.project === p.folder && !filed(s)) });
  const group = section => ({
    section,
    projects: index.projects.filter(p => section ? p.section === section.id : !index.sections.some(x => x.id === p.section)).map(project),
    loose: active.filter(s => section ? s.section === section.id : !filed(s) && !index.projects.some(p => p.folder === s.project)),
  });
  return { groups: [...index.sections.map(group), group(null)], archived: newest(index.sessions.filter(s => s.archived)) };
}
// A matching section or project keeps everything under it.
export function filterPicker(picker, query) {
  const q = query.trim().toLowerCase();
  if (!q) return picker;
  const byTool = Object.hasOwn(resumeFlag, q);
  const hit = text => !byTool && text.toLowerCase().includes(q);
  const sessions = list => list.filter(s => byTool ? s.kind === q : hit(s.title));
  const narrow = g => ({ ...g, loose: sessions(g.loose),
    projects: g.projects.map(p => hit(p.name) ? p : { ...p, sessions: sessions(p.sessions) }).filter(p => hit(p.name) || p.sessions.length) });
  return {
    groups: picker.groups.map(g => g.section && hit(g.section.name) ? g : narrow(g)).filter(g => (g.section && hit(g.section.name)) || g.projects.length || g.loose.length),
    archived: sessions(picker.archived),
  };
}
const idsOf = list => list.map(s => s.id);
// A row and everything under it, by what kind of tick each is.
export function pickerIds(row) {
  if (row.folder) return { projects: [row.folder], sessions: idsOf(row.sessions) };
  return { sections: row.section ? [row.section.id] : [], projects: row.projects.map(p => p.folder),
    sessions: [...row.projects.flatMap(p => idsOf(p.sessions)), ...idsOf(row.loose)] };
}
export function pickerLevels(picker) {
  const all = picker.groups.map(pickerIds);
  return { sections: all.flatMap(i => i.sections), projects: all.flatMap(i => i.projects), sessions: all.flatMap(i => i.sessions), archived: idsOf(picker.archived) };
}
export const allPicked = (picks, ids) => Object.entries(ids).every(([level, list]) => list.every(id => picks[level][id]));
export function setPicked(picks, ids, on) {
  const next = { sections: { ...picks.sections }, projects: { ...picks.projects }, sessions: { ...picks.sessions } };
  for (const [level, list] of Object.entries(ids)) for (const id of list) {
    if (on) next[level][id] = true;
    else delete next[level][id];
  }
  return next;
}
const atLeastOne = sections => sections.length ? sections : defaults().sections;
export const currentPicks = config => ({
  sections: Object.fromEntries(Object.keys(config.imports ?? {}).map(id => [id, true])),
  projects: { ...config.picks?.projects }, sessions: { ...config.picks?.sessions },
});
// The choice, applied: what's ticked comes in, what isn't leaves. Each level stands alone: a
// project without its section goes to Projects. Projects filed by hand don't move.
export function applyPicks(config, index, picks, live = []) {
  const c = { ...config, sections: [...config.sections], membership: { ...config.membership }, folded: { ...config.folded }, places: { ...config.places }, imports: {} };
  for (const s of index.sections) {
    if (!picks.sections[s.id]) continue;
    const same = c.sections.find(x => x.id === s.id || x.name === s.name);
    if (!same) { c.sections.push({ id: s.id, name: s.name, imported: true }); if (s.folded) c.folded[s.id] = true; }
    c.imports[s.id] = same?.id ?? s.id;
  }
  const kept = new Set(Object.values(c.imports));
  const gone = new Set(c.sections.filter(s => s.imported && !kept.has(s.id)).map(s => s.id));
  c.sections = atLeastOne(c.sections.filter(s => !gone.has(s.id)));
  for (const [id, section] of Object.entries(c.membership)) if (gone.has(section)) c.membership[id] = 'projects';
  for (const p of index.projects) {
    const now = c.places[p.folder];
    if (!now || now === 'projects' || gone.has(now)) c.places[p.folder] = c.imports[p.section] ?? 'projects';
  }
  const roots = index.projects.map(p => p.folder);
  for (const { id, folder } of live) {
    const root = rootOf(canon(folder, index.links), roots);
    if (!root || !picks.projects[root]) continue;
    const mine = c.membership[id];
    if (mine && mine !== 'projects') c.places[root] = mine;
    else c.membership[id] = placeOf(c, root);
  }
  c.picks = { projects: { ...picks.projects }, sessions: { ...picks.sessions } };
  return c;
}
// Sections made by hand stay, and so do sessions archived by hand: those were never the import's.
export function clearImport(config) {
  const gone = new Set(config.sections.filter(s => s.imported).map(s => s.id));
  const rest = { ...config };
  for (const key of ['imports', 'places', 'hidden', 'opened', 'picks', 'filed', 'kept']) delete rest[key];
  const archived = Object.entries(config.archived?.sessions ?? {}).filter(([, on]) => on).map(([id]) => [id, true]);
  return { ...rest, sections: atLeastOne(config.sections.filter(s => !gone.has(s.id))),
    membership: Object.fromEntries(Object.entries(config.membership).map(([key, value]) => [key, gone.has(value) ? 'projects' : value])),
    ...(archived.length ? { picks: { projects: {}, sessions: Object.fromEntries(archived) } } : {}) };
}
export function leftOut(index) {
  const left = Object.entries(index.skipped ?? {}).map(([why, n]) => `${n} ${why}`).join(', ');
  return left ? `Not listed: ${left}.` : '';
}

// Add project's list: folders already known come first and need no disk; what's beside the open
// projects follows as it's read. Open ones go last, since picking one only files it here.
export function folderChoices({ known = [], open = [], beside = [], query = '' }) {
  const q = query.trim().toLowerCase(), seen = new Map();
  for (const k of known) seen.set(k.folder, k.name);
  for (const folder of beside) if (!seen.has(folder)) seen.set(folder, folder.split('/').pop());
  const isOpen = new Set(open);
  const all = [...seen].map(([folder, name]) => ({ folder, name, open: isOpen.has(folder), parent: folder.slice(0, folder.lastIndexOf('/')) || '/' }))
    .filter(c => !q || `${c.name} ${c.folder}`.toLowerCase().includes(q));
  // Enter takes the first row, so a folder named for the query beats one that only sits under it.
  const rank = c => { const name = c.name.toLowerCase(); return name.startsWith(q) ? 0 : name.includes(q) ? 1 : 2; };
  return all.sort((a, b) => a.open - b.open || rank(a) - rank(b));
}
