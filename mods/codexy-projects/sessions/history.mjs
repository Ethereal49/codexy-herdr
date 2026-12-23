import { canon, homeSection, inOrder, placeOf, rootOf, sessionSlot } from '../model.mjs';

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
export function keepClosed(c, index, { tab, space, folder, section, ids, name, at, partial }) {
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
    if (project) {
      kept.project = project;
      if (c.order?.projects?.includes(space) && !c.order.projects.includes(project)) c.order.projects = c.order.projects.map(k => k === space ? project : k);
    }
    if (valid(c.filed?.[s.id])) continue;
    if (!project) { (c.filed ??= {})[s.id] = section; continue; }
    c.picks.projects[project] = true;
    (c.places ??= {})[project] = section;
    (c.opened ??= {})['closed:' + project] = !c.folded[space];
  }
  if (partial) return true;
  if (c.filedTabs) delete c.filedTabs[tab];
  const saved = ids.filter(id => keep.some(s => s.id === id));
  const replace = (list, key, keys) => {
    if (c.order?.[list]?.includes(key)) c.order[list] = c.order[list].filter(k => !keys.includes(k)).flatMap(k => k === key ? keys : [k]);
  };
  replace('sessions', tab, saved);
  replace('projects', sessionSlot(tab), saved.map(sessionSlot));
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
  const closed = projectsOf(index, config).filter(p => picks.projects[p.folder] && !homes.has(p.folder))
    .map(p => ({ ...p, sessions: roomFor(under, p.folder) }));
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
    else if (s.project && (homes.has(s.project) || under[s.project])) roomFor(under, s.project).push(s);
    else roomFor(loose, s.project ? placeOf(config, s.project) : homeSection(config)).push(s);
  }
  const rootBySpace = new Map([...homes].map(([root, id]) => [id, root]));
  const shelved = p => Boolean(archive.projects?.[p.folder]);
  return { ...tree, rootBySpace, archived: { projects: closed.filter(shelved), sessions: attic }, sections: tree.sections.map(entry => ({
    ...entry,
    projects: entry.projects.map(p => ({ ...p, sessions: p.sessions.filter(s => !replaced.has(s.tab.id)), history: under[rootBySpace.get(p.row.w.id)] ?? [] })),
    closed: closed.filter(p => !shelved(p) && placeOf(config, p.folder) === entry.section.id),
    loose: loose[entry.section.id] ?? [],
  })) };
}
