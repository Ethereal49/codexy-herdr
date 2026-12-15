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
const telling = ({ title, program, terminal, address }) => {
  const live = cleanTitle(title), raw = (title ?? '').trim();
  return live && live !== (terminal ?? address) && live !== program?.name && !/^[~/]|^[A-Za-z]:\\/.test(raw)
    && !live.includes('@') && live.toLowerCase() !== program?.key ? live : null;
};
export function sessionName(tab, ps) {
  const lead = sessionLead(tab, ps);
  if (lead?.linkedTitle) return lead.linkedTitle;
  if (tab.named && tab.name !== lead?.program?.name) return tab.name;
  return lead?.name || (lead && telling(lead)) || lead?.sessionTitle || lead?.program?.name || `Session ${tab.index}`;
}
// One agent among several in a session: its own title, else its program.
export const agentName = a => a.pane_name || telling(a) || a.sessionTitle || a.program?.name || a.address;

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

// Selected history and sessions closed here. Nothing writes back to the agent stores.
const resumeFlag = { agy:'--conversation', claude:'--resume', codex:'resume', pi:'--session' };
export const resumeArgv = s => [s.kind, resumeFlag[s.kind], s.id];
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
  const { imports, places, hidden, opened, picks, filed, kept, ...rest } = config;
  const archived = Object.entries(config.archived?.sessions ?? {}).filter(([, on]) => on).map(([id]) => [id, true]);
  return { ...rest, sections: atLeastOne(config.sections.filter(s => !gone.has(s.id))),
    membership: Object.fromEntries(Object.entries(config.membership).map(([key, value]) => [key, gone.has(value) ? 'projects' : value])),
    ...(archived.length ? { picks: { projects: {}, sessions: Object.fromEntries(archived) } } : {}) };
}
export function leftOut(index) {
  const left = Object.entries(index.skipped ?? {}).map(([why, n]) => `${n} ${why}`).join(', ');
  return left ? `Not listed: ${left}.` : '';
}
// A local CLI project need not be registered in Codex Desktop.
export function projectsOf(index, config) {
  if (!config?.kept) return index.projects;
  const projects = [...index.projects], roots = new Set(projects.map(p => p.folder));
  for (const [id, {project}] of Object.entries(config.kept)) {
    if (!project || roots.has(project) || !config.picks?.sessions?.[id] || !index.sessions.some(s => s.id === id)) continue;
    projects.push({folder:project, name:project.split('/').pop()});
    roots.add(project);
  }
  return projects;
}
// Which open space stands for each project: its checkout before any worktree.
export function homesOf(rows, index, folderOf, config) {
  const roots = projectsOf(index,config).map(p => p.folder), homes = new Map();
  for (const r of [...rows].sort((x, y) => Boolean(x.tree) - Boolean(y.tree))) {
    const root = r.w.machine ? null : rootOf(canon(folderOf(r.w), index.links), roots);
    if (root && !homes.has(root)) homes.set(root, r.w.id);
  }
  return homes;
}
// Transfer a departed tab's position to its conversation IDs, not its folder's other sessions.
export function keepClosed(c, index, { tab, space, folder, section, ids, name, at }) {
  const valid = id => c.sections.some(s => s.id === id);
  const keep = index.sessions.filter(s => ids.includes(s.id) && !(c.archived?.sessions?.[s.id] ?? s.archived));
  if (!keep.length) return false;
  const local = canon(folder, index.links);
  const root = rootOf(local, index.projects.map(p => p.folder)) ?? local;
  const filed = c.filedTabs?.[tab];
  c.picks ??= { projects: {}, sessions: {} };
  for (const s of keep) {
    const imported = c.picks.sessions[s.id] && valid(c.imports?.[s.section]) && !c.kept?.[s.id]?.project;
    c.picks.sessions[s.id] = true;
    if (valid(filed)) (c.filed ??= {})[s.id] = filed;
    const kept = (c.kept ??= {})[s.id] ??= {};
    if (ids.length === 1 && name && name !== s.title.slice(0, 60)) kept.name = name;
    if (at > s.at) kept.at = at;
    if (imported) continue;
    // An explicit Codex assignment can point outside the project actually opened in Herdr.
    const project = root && (s.cwd === root || s.cwd?.startsWith(root + '/')) ? root : s.project;
    if (project) kept.project = project;
    if (valid(c.filed?.[s.id])) continue;
    if (!project) { (c.filed ??= {})[s.id] = section; continue; }
    c.picks.projects[project] = true;
    (c.places ??= {})[project] = section;
    (c.opened ??= {})['closed:' + project] = !c.folded[space];
    if (c.order?.projects?.includes(space) && !c.order.projects.includes(project)) c.order.projects = c.order.projects.map(k => k === space ? project : k);
  }
  if (c.filedTabs) delete c.filedTabs[tab];
  if (c.order?.sessions?.includes(tab)) {
    const saved = ids.filter(id => keep.some(s => s.id === id));
    c.order.sessions = c.order.sessions.filter(k => !saved.includes(k)).flatMap(k => k === tab ? saved : [k]);
  }
  return true;
}
// Adds to the tree what was picked and isn't running: projects without a space, sessions to resume,
// and the archive. A session filed straight into a section stays there; the rest go under their
// project, and without one on the list, to where that project would be.
export function withHistory(tree, { config, index, rows, folderOf, inHerdr = () => false, bound = {} }) {
  if (!index) return tree;
  const picks = config.picks ?? { projects: {}, sessions: {} }, archive = config.archived ?? {};
  const homes = homesOf(rows, index, folderOf, config), loose = {}, under = {}, attic = [];
  const roomFor = (map, key) => (map[key] ??= []);
  // A resumed conversation keeps its saved position, including a drag into another section.
  const attached = new Map(), replaced = new Set();
  for (const entry of tree.sections) for (const p of entry.projects) {
    for (const session of p.sessions) {
      const a = session.agents[0]?.a, id = bound[a?.address];
      if (!id || !picks.sessions[id] || session.agents.length !== 1 || session.tab.panes > 1) continue;
      attached.set(id, { space:p.row.w, session });
    }
  }
  const newest = index.sessions.filter(s => picks.sessions[s.id] && (!inHerdr(s.id) || attached.has(s.id)))
    .map(s => config.historyPins?.[s.id] == null ? s : { ...s, pinned: config.historyPins[s.id], localPin: config.historyPins[s.id] })
    .map(s => {
      const kept = config.kept?.[s.id];
      return kept ? { ...s, title:kept.name ?? s.title, project:kept.project ?? s.project, recent:Math.max(s.at,kept.at ?? 0) } : s;
    })
    .sort((x, y) => (y.recent ?? y.at) - (x.recent ?? x.at));
  const exists = id => config.sections.some(x => x.id === id);
  for (const saved of inOrder(newest, config.order?.sessions, x => x.id).sort((a,b) => Number(!!b.pinned) - Number(!!a.pinned))) {
    const live = attached.get(saved.id);
    const s = live ? { ...saved, live } : saved;
    if (live) replaced.add(live.session.tab.id);
    const section = [config.filed?.[s.id], !config.kept?.[s.id]?.project && config.imports?.[s.section]].find(exists);
    if (!live && (archive.sessions?.[s.id] ?? s.archived)) attic.push(s);
    else if (section) roomFor(loose, section).push(s);
    else if (s.project && (homes.has(s.project) || picks.projects[s.project])) roomFor(under, s.project).push(s);
    else roomFor(loose, s.project ? placeOf(config, s.project) : homeSection(config)).push(s);
  }
  const rootBySpace = new Map([...homes].map(([root, id]) => [id, root]));
  const closed = projectsOf(index, config).filter(p => picks.projects[p.folder] && !homes.has(p.folder)).map(p => ({ ...p, sessions: under[p.folder] ?? [] }));
  const shelved = p => Boolean(archive.projects?.[p.folder]);
  return { ...tree, archived: { projects: closed.filter(shelved), sessions: attic }, sections: tree.sections.map(entry => ({
    ...entry,
    projects: entry.projects.map(p => ({ ...p, sessions: p.sessions.filter(s => !replaced.has(s.tab.id)), history: under[rootBySpace.get(p.row.w.id)] ?? [] })),
    closed: closed.filter(p => !shelved(p) && placeOf(config, p.folder) === entry.section.id),
    loose: loose[entry.section.id] ?? [],
  })) };
}
// Live tabs keep their space even when filed elsewhere. History comes only from the visible import, never the raw index.
export function activityGroups(tree, { now, ps, terminals, since, sessionOf = {}, states = {}, unread = {} }) {
  const midnight = new Date(now);
  const today = midnight.setHours(0, 0, 0, 0), yesterday = midnight.setDate(midnight.getDate() - 1);
  const groups = { Priority: [], Today: [], Yesterday: [], Earlier: [], Undated: [] };
  const saved = new Map();
  for (const section of tree.sections) {
    for (const row of [...(section.loose ?? []), ...section.projects.flatMap(p => p.history ?? [])]) {
      if (row.live) saved.set(row.live.session.tab.id, row);
    }
  }
  function add(item) {
    const { at, pinned, status, entry } = item;
    const address = entry?.a.address ?? item.pane?.terminal;
    const marked = unread[item.past?.id ?? sessionOf[address] ?? address];
    const rank = entry?.urgency ?? RANK[status] ?? 0;
    const priority = rank >= RANK.done ? rank : marked ? RANK.done : pinned ? 1 : 0;
    const label = priority ? 'Priority' : at >= today ? 'Today' : at >= yesterday ? 'Yesterday' : at > 0 ? 'Earlier' : 'Undated';
    groups[label].push({ ...item, priority });
  }
  function history(sessions, project) {
    for (const past of sessions) if (!past.live) add({ past, title: past.title, at: past.at, pinned: past.pinned, project: project || past.project || past.cwd });
  }
  for (const section of tree.sections) {
    for (const { row: { w }, history: past = [] } of section.projects) {
      history(past, w.name);
      for (const tab of w.tabs) {
        const live = tree.entries.filter(e => e.a.tab === tab.id);
        for (const entry of live) {
          const { a } = entry, original = saved.get(tab.id);
          const justOpened = original && a.status === 'idle' && terminals.find(k => k.address === a.address)?.turn === 0;
          add({ entry, title: live.length === 1 ? sessionName(tab, ps) : agentName(a), project: w.name,
            pinned: a.pinned || original?.pinned, status: topStatus(entry.statuses), at: justOpened ? original.at : a.since ?? since(a) });
        }
        if (!live.length) {
          const pane = ps.find(p => p.tab === tab.id && sessionOf[p.terminal]) ?? sessionLead(tab, ps);
          const terminal = terminals.find(t => t.address === pane?.terminal);
          add({ tab, space: w, pane, title: sessionName(tab, ps), project: w.name, status: states[sessionOf[pane?.terminal]] ?? tab.status,
            at: tab.changed_at ?? terminal?.status_ms ?? terminal?.created_ms ?? 0 });
        }
      }
    }
    for (const p of section.closed ?? []) history(p.sessions, p.name);
    history(section.loose ?? []);
  }
  const running = item => (item.entry?.a.status ?? item.status) === 'working';
  return Object.entries(groups).filter(([label, items]) => items.length || label === 'Priority')
    .map(([label, items]) => {
      const rank = label === 'Priority' ? item => item.priority : running;
      return { label, items: items.sort((a, b) => rank(b) - rank(a) || b.at - a.at) };
    });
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
// Use the saved folder order even while the native spaces are still moving.
export function sectionItems(entry, keyOf, order) {
  const open = checkoutGroups(entry.projects).map(group => ({ key: keyOf(group[0].row), group }));
  const closed = (entry.closed ?? []).map(p => ({ key: p.folder, closed: p }));
  return inOrder([...open, ...closed], order, item => item.key);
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
const agentKind = name => name === 'antigravity' ? 'agy' : name === 'claude-code' ? 'claude'
  : Object.hasOwn(resumeFlag, name) ? name : null;

export function terminalKind(k) {
  const fg = k.foreground;
  const [exe, script] = (fg?.argv ?? k.argv ?? []).slice(0, 2).map(word => word.split('/').pop());
  return agentKind(k.report?.app ?? k.status?.app) ?? agentKind(fg?.name) ?? agentKind(exe)
    ?? (['node','nodejs','bun','env'].includes(exe) ? agentKind(script) : null);
}

function requestedId(k, kind, sessions) {
  const argv = k.foreground?.argv ?? k.argv ?? [];
  const flag = kind === 'claude' && argv.includes('attach') ? 'attach' : resumeFlag[kind];
  const at = argv.indexOf(flag);
  if (at < 0) return null;
  const arg = argv[at + 1];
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
    const prior = k.pid && k.created_ms && old?.kind === kind && old.pid === k.pid && old.created_ms === k.created_ms &&
      (!fg || old.fg === fg) && old.sid;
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

export function sessionsHere(running, terminals, sessions, options) {
  return resolveSessions(running, terminals, sessions, options).here;
}

const slotName = (id, slot) => {
  const compact = id.replaceAll('-', '');
  return slot ? 'c' + slot.toString(16).padStart(3,'0') + compact.slice(4) : compact;
};

// A switched terminal can still own the original core name, tab and space.
export function conversationSlot(id, space, terminals, spaces) {
  const used = new Set(terminals.filter(k => k.state === 'live').flatMap(k => [k.name,k.labels?.['herdr.tab'],k.labels?.['herdr.space']]));
  for (const w of spaces) {
    used.add(w.id);
    for (const t of w.tabs) used.add(t.id);
  }
  for (let slot = 0; slot <= 0xfff; slot++) {
    const name = slotName(id, slot), tab = 'tb' + name;
    if (!used.has(name) && !used.has(tab) && (space || !used.has('sp' + name))) return { space:space ?? 'sp' + name, tab, slot };
  }
  throw new Error('No available session name');
}

export function managedId(k) {
  const id = k.labels?.[KEY], slot = Number(k.labels?.[KEY + '.slot'] ?? 0);
  if (typeof id !== 'string' || !id || k.state !== 'live' || k.address.includes('/') ||
      !Number.isInteger(slot) || slot < 0 || slot > 0xfff || k.name !== slotName(id,slot) ||
      (slot && k.labels['herdr.tab'] !== 'tb' + k.name)) return null;
  const argv = k.argv;
  return argv?.length === 3 && argv[2] === id && Object.hasOwn(resumeFlag, argv[0]) && argv[1] === resumeFlag[argv[0]] ? id : null;
}

export function conversationArgs(s, space, tab, slot = 0) {
  const name = slotName(s.id,slot);
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(s.id) || name.length > 32 || !Object.hasOwn(resumeFlag, s.kind)) throw new Error('Invalid session');
  return ['run', '--json', '--bg', '--rm', '--no-parent', '--name', name, '--cwd', s.cwd,
    ...(slot ? ['--label', KEY + '.slot=' + slot] : []),
    '--label', KEY + '=' + s.id, '--label', 'herdr.space=' + space, '--label', 'herdr.tab=' + tab, '--', ...resumeArgv(s)];
}

export function reporting(k) {
  const app = k.report?.app ?? k.status?.app;
  return k.reported && app && (app === k.argv?.[0] || (app === 'claude-code' && k.argv?.[0] === 'claude')
    || (app === 'antigravity' && k.argv?.[0] === 'agy'));
}

export function idleCandidate(k, a, terms, focus) {
  return !!managedId(k) && a?.address === k.address && a.status === 'idle' && k.status === 'idle' && reporting(k) &&
    !a.pinned && !a.focused && !k.selection && focus?.tab !== a.tab && focus?.terminal !== k.address && focus?.shown !== k.address &&
    !terms.some(t => t.state === 'live' && t.parent === k.address);
}

// A non-empty or unrecognised editor may hold a draft. Never guess from 'idle' alone.
export function emptyPrompt(screen) {
  const lines = screen.trimEnd().split('\n').slice(-10).map(line => line.trim());
  const i = lines.findLastIndex(line => /^[›❯]/.test(line));
  if (i < 0 || !/^[›❯]$/.test(lines[i])) return false;
  const next = lines.slice(i + 1).find(Boolean);
  return !next || /^─{5,}$/.test(next);
}

// What opening a project or a session runs. A new space joins its section when it appears.
export function openProject(project, config) {
  return { adding: { [project.folder]: placeOf(config, project.folder) }, commands: [['space.new', { name: project.name, folder: project.folder, machine: '' }]] };
}
export function openSession(s, { config, index, homes }) {
  const argv = resumeArgv(s), tab = s.title.slice(0, 60), home = homes.get(s.project);
  if (home) return { commands: [['space.select', { id: home }], ['tab.new', { space: home, folder: s.cwd, name: tab, argv }]] };
  const project = projectsOf(index, config).find(p => p.folder === s.project);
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


export const HISTORY_FIRST = 5;
// Limit by recency before applying the user's order within the visible page.
export function projectFeed(sessions, saved, { at, order, priority }, limit = HISTORY_FIRST) {
  const items = sessions.map(session => ({ key: session.tab.id, session, at: at(session), rank: session.urgency }));
  for (const past of saved) {
    const live = past.live?.session;
    const recent = past.recent ?? past.at;
    items.push({ key: past.id, past, at: live ? Math.max(recent, at(live, past)) : recent, rank: live?.urgency ?? 0 });
  }
  const pinsFirst = (a, b) => Number(!!b.past?.localPin) - Number(!!a.past?.localPin);
  items.sort((a, b) => pinsFirst(a,b) || b.at - a.at);
  const page = items.slice(0, limit);
  return { rows: priority ? page.sort((a, b) => b.rank - a.rank) : inOrder(page, order, i => i.key).sort(pinsFirst), more: items.length - page.length };
}

export function initials(name) {
  const parts = name.replace(/([a-z])([A-Z])/g, '$1 $2').match(/[\p{L}\p{N}]+/gu) ?? [];
  const letters = parts.length > 1 ? parts.map(p => Array.from(p)[0]) : Array.from(parts[0] || '?');
  return letters.slice(0, 2).join('').toUpperCase();
}
