export const KEY = 'codexy-projects';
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
  const ids = new Set(space.tabs.map(t => t.id));
  return ps.find(p => ids.has(p.tab) && p.cwd)?.cwd || space.folder;
}
export function sessionLead(tab, ps) {
  const mine = ps.filter(p => p.tab === tab.id && p.terminal !== null);
  return mine.find(p => p.program?.agent) ?? mine.find(p => p.focused) ?? mine[0];
}
const cleanTitle = title => (title ?? '').trim().replace(/^[^\p{L}\p{N}]+/u, '').trim();
const telling = (title, program) => {
  const live = cleanTitle(title), raw = (title ?? '').trim();
  return live && live !== program?.name && !/^[~/]|^[A-Za-z]:\\/.test(raw)
    && !live.includes('@') && live.toLowerCase() !== program?.key ? live : null;
};
export function sessionName(tab, ps) {
  const lead = sessionLead(tab, ps), program = lead?.program, live = telling(lead?.title, program);
  if ((!tab.named || tab.name === program?.name) && live) return live;
  return tab.named ? tab.name : program?.name || `Session ${tab.index}`;
}
// One agent among several in a session: its own title, else its program.
export const agentName = a => telling(a.title, a.program) || a.program?.name || a.address;

export function projectSection(config, row, rows) {
  const parent = row.tree && !config.membership[row.w.id]
    ? rows.find(r => !r.tree && r.g?.repo === row.g?.repo) : null;
  return sectionFor(config, parent?.w ?? row.w);
}

export const RANK = { blocked: 4, done: 3, working: 2, idle: 1 };
export const STATUS = { 4: 'blocked', 3: 'done', 2: 'working', 1: 'idle' };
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

// A worktree stays under its checkout when projects change places.
function checkoutGroups(projects) {
  const groups = [];
  for (const p of projects) {
    if (p.row.tree && groups.at(-1)?.[0].row.g?.repo === p.row.g?.repo) groups.at(-1).push(p);
    else groups.push([p]);
  }
  return groups;
}
function byUrgency(projects) {
  const peak = group => Math.max(...group.map(p => p.urgency));
  return checkoutGroups(projects).sort((x, y) => peak(y) - peak(x)).flat();
}

// What the list draws, top to bottom: pinned agents, then section > project > session > agent.
// Pinned agents leave their session; parents take their most urgent sub-agent's rank.
export function arrange({ config, rows, agents, terminals, rank = a => RANK[a.status] ?? 0, since = () => 0, priority = false }) {
  const listed = new Map(agents.map(a => [a.address, a.status]));
  const entries = agents.map(a => {
    const subs = subTree(terminals, a.address), kids = subs.map(s => kidStatus(s.t, listed));
    return { a, subs, statuses: [a.status, ...kids], urgency: Math.max(rank(a), ...kids.map(s => RANK[s] ?? 0)) };
  });
  const urgent = (x, y) => y.urgency - x.urgency || since(y.a) - since(x.a) || y.a.seq - x.a.seq;
  const pinned = entries.filter(e => e.a.pinned);
  if (priority) pinned.sort(urgent);
  // A session filed straight in a section: its tab stays in its space, only its row moves.
  const filedTo = tab => { const id = config.filedTabs?.[tab.id]; return config.sections.some(s => s.id === id) ? id : null; };
  const session = tab => {
    const all = entries.filter(e => e.a.tab === tab.id), shown = all.filter(e => !e.a.pinned);
    if (priority) shown.sort(urgent);
    return { tab, agents: shown, hidden: all.length > 0 && !shown.length, count: all.length, top: topStatus(all.flatMap(e => e.statuses)),
      urgency: Math.max(0, ...shown.map(e => e.urgency)), since: Math.max(0, ...shown.map(e => since(e.a))) };
  };
  const ranked = (x, y) => y.urgency - x.urgency || y.since - x.since;
  const project = row => {
    const own = row.w.tabs.filter(tab => !filedTo(tab)), tabs = new Set(own.map(tab => tab.id));
    const mine = entries.filter(e => tabs.has(e.a.tab));
    const sessions = own.map(session).filter(s => !s.hidden);
    if (priority) sessions.sort(ranked);
    return { row, sessions, count: mine.length, top: topStatus(mine.flatMap(e => e.statuses)),
      urgency: Math.max(0, ...mine.map(e => e.urgency)) };
  };
  const sections = config.sections.map(section => {
    const projects = rows.filter(r => projectSection(config, r, rows) === section.id).map(project);
    const filed = rows.flatMap(r => r.w.tabs.filter(tab => filedTo(tab) === section.id).map(tab => ({ space: r.w, session: session(tab) }))).filter(x => !x.session.hidden);
    const tabs = priority ? filed.sort((x, y) => ranked(x.session, y.session)) : inOrder(filed, config.order?.sessions, x => x.session.tab.id);
    return { section, projects: priority ? byUrgency(projects) : projects, tabs,
      count: projects.reduce((n, p) => n + p.count, 0) + tabs.reduce((n, x) => n + x.session.count, 0),
      top: topStatus([...projects.map(p => p.top), ...tabs.map(x => x.session.top)]) };
  });
  const listedOrder = [...pinned, ...sections.flatMap(s => [...s.projects.flatMap(p => p.sessions.flatMap(x => x.agents)), ...s.tabs.flatMap(x => x.session.agents)])];
  // Who needs what, in list order: the counts at the top of the tree and the rail.
  const byStatus = { blocked: [], done: [], working: [], idle: [] };
  for (const e of listedOrder) byStatus[STATUS[e.urgency] ?? 'idle'].push(e);
  return { pinned, sections, byStatus, entries: listedOrder, order: listedOrder.map(e => e.a.address) };
}

// Sessions from Codex and Claude. Only what was ticked in the import dialog comes in; archiving
// is this tree's own. All of this is what to draw and run: nothing here writes back to them.
export const resumeArgv = s => s.kind === 'claude' ? ['claude', '--resume', s.id] : ['codex', 'resume', s.id];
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
  const hit = text => text.toLowerCase().includes(q);
  const sessions = list => list.filter(s => hit(s.title));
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
  const { imports, places, hidden, opened, picks, filed, ...rest } = config;
  const archived = Object.entries(config.archived?.sessions ?? {}).filter(([, on]) => on).map(([id]) => [id, true]);
  return { ...rest, sections: atLeastOne(config.sections.filter(s => !gone.has(s.id))),
    membership: Object.fromEntries(Object.entries(config.membership).map(([key, value]) => [key, gone.has(value) ? 'projects' : value])),
    ...(archived.length ? { picks: { projects: {}, sessions: Object.fromEntries(archived) } } : {}) };
}
export function leftOut(index) {
  const left = Object.entries(index.skipped ?? {}).map(([why, n]) => `${n} ${why}`).join(', ');
  return left ? `Not listed: ${left}.` : '';
}
// Which open space stands for each project: its checkout before any worktree.
export function homesOf(rows, index, folderOf) {
  const roots = index.projects.map(p => p.folder), homes = new Map();
  for (const r of [...rows].sort((x, y) => Boolean(x.tree) - Boolean(y.tree))) {
    const root = r.w.machine ? null : rootOf(canon(folderOf(r.w), index.links), roots);
    if (root && !homes.has(root)) homes.set(root, r.w.id);
  }
  return homes;
}
// Adds to the tree what was picked and isn't running: projects without a space, sessions to resume,
// and the archive. A session filed straight into a section stays there; the rest go under their
// project, and without one on the list, to where that project would be.
export function withHistory(tree, { config, index, rows, folderOf, inHerdr = () => false }) {
  if (!index) return tree;
  const picks = config.picks ?? { projects: {}, sessions: {} }, archive = config.archived ?? {};
  const homes = homesOf(rows, index, folderOf), loose = {}, under = {}, attic = [];
  const roomFor = (map, key) => (map[key] ??= []);
  const newest = index.sessions.filter(s => picks.sessions[s.id] && !inHerdr(s.id)).sort((x, y) => y.pinned - x.pinned || y.at - x.at);
  const exists = id => config.sections.some(x => x.id === id);
  for (const s of inOrder(newest, config.order?.sessions, x => x.id)) {
    const section = [config.filed?.[s.id], config.imports?.[s.section]].find(exists);
    if (archive.sessions?.[s.id] ?? s.archived) attic.push(s);
    else if (section) roomFor(loose, section).push(s);
    else if (s.project && (homes.has(s.project) || picks.projects[s.project])) roomFor(under, s.project).push(s);
    else roomFor(loose, s.project ? placeOf(config, s.project) : homeSection(config)).push(s);
  }
  const rootBySpace = new Map([...homes].map(([root, id]) => [id, root]));
  const closed = index.projects.filter(p => picks.projects[p.folder] && !homes.has(p.folder)).map(p => ({ ...p, sessions: under[p.folder] ?? [] }));
  const shelved = p => Boolean(archive.projects?.[p.folder]);
  return { ...tree, archived: { projects: closed.filter(shelved), sessions: attic }, sections: tree.sections.map(entry => ({
    ...entry,
    projects: entry.projects.map(p => ({ ...p, history: under[rootBySpace.get(p.row.w.id)] ?? [] })),
    closed: closed.filter(p => !shelved(p) && placeOf(config, p.folder) === entry.section.id),
    loose: loose[entry.section.id] ?? [],
  })) };
}
// What drags leave behind. Only order within a list counts, so one flat list holds them all.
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
// A section's projects, top to bottom: open and closed mixed as dragged. Open ones fill the places
// open ones hold in their spaces' order, the order space.move changes and agent.next follows.
export function sectionItems(entry, keyOf, order) {
  const open = checkoutGroups(entry.projects).map(group => ({ key: keyOf(group[0].row), group }));
  const closed = (entry.closed ?? []).map(p => ({ key: p.folder, closed: p }));
  const spaces = [...open];
  return inOrder([...open, ...closed], order, item => item.key).map(item => item.group ? spaces.shift() : item);
}
// What sits straight in a section, running or past: running ones first until dragged.
export function looseItems(entry, order) {
  const live = (entry.tabs ?? []).map(x => ({ key: x.session.tab.id, live: x }));
  const past = (entry.loose ?? []).map(s => ({ key: s.id, past: s }));
  return inOrder([...live, ...past], order, item => item.key);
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
// Which session each terminal here shows, one to a terminal, the surest evidence first: the command
// that resumed it, then title and folder, then who holds it. Codex's CLI keeps its sessions in one
// shared process, under whichever terminal started it, so holding one doesn't mean showing it.
export function sessionsHere(running, terminals, sessions) {
  const liveTitle = k => cleanTitle(k.title).split(' | ')[0].replace(/(\.\.\.|…)$/, '');
  const open = s => running[s.id] ?? [];
  // `claude --resume <id>` spells the id out; `claude attach <id|name>` takes its 8-char prefix.
  const resumed = (s, k) => k.foreground?.argv?.some(a => a === s.id || /^[0-9a-f]{8,}$/.test(a) && s.id.startsWith(a));
  const titled = (s, k) => open(s).length > 0 && s.kind === 'codex' && k.foreground?.argv?.[0]?.endsWith('codex') && k.cwd === s.cwd && liveTitle(k) && s.title.startsWith(liveTitle(k));
  const held = (s, k) => open(s).includes(k.pid) || open(s).includes(k.foreground?.pid);
  // A session started inside another sits deeper under the terminal: the one on top is what it shows.
  const closest = [...sessions].sort((x, y) => open(x).length - open(y).length);
  const here = {}, taken = new Set();
  for (const proves of [resumed, titled, held]) for (const s of closest) {
    if (here[s.id]) continue;
    const k = terminals.find(k => !taken.has(k.address) && proves(s, k));
    if (k) { here[s.id] = k.address; taken.add(k.address); }
  }
  return here;
}
// What opening a project or a session runs. A new space joins its section when it appears.
export function openProject(project, config) {
  return { adding: { [project.folder]: placeOf(config, project.folder) }, commands: [['space.new', { name: project.name, folder: project.folder, machine: '' }]] };
}
export function openSession(s, { config, index, homes }) {
  const argv = resumeArgv(s), tab = s.title.slice(0, 60), home = homes.get(s.project);
  if (home) return { commands: [['space.select', { id: home }], ['tab.new', { space: home, folder: s.cwd, name: tab, argv }]] };
  const project = index.projects.find(p => p.folder === s.project);
  const section = project ? placeOf(config, project.folder) : config.imports?.[s.section] ?? 'projects';
  return { adding: { [s.cwd]: section }, commands: [['space.new', { name: project?.name ?? s.cwd.split('/').filter(Boolean).pop(), folder: s.cwd, tab, argv, machine: '' }]] };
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
