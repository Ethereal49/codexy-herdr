import { RANK, agentName, inOrder, kidStatus, projectSection, sessionLead, sessionName, sessionSlot, subTree, topStatus } from '../model.mjs';
import { withHistory } from '../sessions/history.mjs';

const STATUS = Object.fromEntries(Object.entries(RANK).map(([name, rank]) => [rank, name]));

// A worktree stays under its checkout when projects change places.
function checkoutGroups(projects) {
  const groups = [];
  for (const p of projects) {
    if (p.row.tree && p.row.g?.repo && groups.at(-1)?.[0].row.g?.repo === p.row.g.repo) groups.at(-1).push(p);
    else groups.push([p]);
  }
  return groups;
}
function byUrgency(projects) {
  const peak = group => Math.max(...group.map(p => p.urgency));
  return checkoutGroups(projects).sort((x, y) => peak(y) - peak(x)).flat();
}

// Pinned agents leave their session; parents take their most urgent sub-agent's rank.
export function arrange({ config, rows, agents, terminals, rank = a => RANK[a.status] ?? 0, since = () => 0, priority = false }, history) {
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
  const tree = withHistory({ pinned, sections }, { config, rows, ...history });
  const keyOf = row => tree.rootBySpace?.get(row.w.id) ?? row.w.id;
  const order = priority ? undefined : config.order;
  const items = new Map(tree.sections.map(entry => [entry.section.id, sectionItems(entry, keyOf, order?.projects, order?.sessions)]));
  const savedAgents = saved => saved?.flatMap(s => s.live?.session.agents ?? []) ?? [];
  const listedOrder = [...pinned];
  for (const section of items.values()) for (const item of section) {
    if (item.group) for (const p of item.group) listedOrder.push(...p.sessions.flatMap(x => x.agents), ...savedAgents(p.history));
    else if (item.closed) listedOrder.push(...savedAgents(item.closed.sessions));
    else listedOrder.push(...((item.live ?? item.past.live)?.session.agents ?? []));
  }
  for (const p of tree.archived?.projects ?? []) listedOrder.push(...savedAgents(p.sessions));
  // Who needs what, in list order: the counts at the top of the tree and the rail.
  const byStatus = { blocked: [], done: [], working: [], idle: [] };
  for (const e of listedOrder) byStatus[STATUS[e.urgency] ?? 'idle'].push(e);
  return { ...tree, keyOf, items, byStatus, entries: listedOrder, order: listedOrder.map(e => e.a.address) };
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

// Until a section is rearranged, its sessions follow the projects in their old order.
export function sectionItems(entry, keyOf, order, sessionOrder) {
  const open = checkoutGroups(entry.projects).map(group => ({ key: keyOf(group[0].row), group }));
  const closed = (entry.closed ?? []).map(p => ({ key: p.folder, closed: p }));
  const sessions = looseItems(entry, sessionOrder).map(item => ({ ...item, key: sessionSlot(item.key) }));
  return inOrder([...open, ...closed, ...sessions], order, item => item.key);
}
// What sits straight in a section, running or past: running ones first until dragged.
export function looseItems(entry, order) {
  const live = (entry.tabs ?? []).map(x => ({ key: x.session.tab.id, live: x }));
  const past = (entry.loose ?? []).map(s => ({ key: s.id, past: s }));
  return inOrder([...live, ...past], order, item => item.key);
}

export const HISTORY_FIRST = 5;
// Limit by recency before applying the user's order within the visible page.
export function projectFeed(sessions, saved, { at, order, priority, now = Date.now() }, limit) {
  const items = sessions.map(session => ({ key: session.tab.id, session, at: at(session), rank: session.urgency }));
  for (const past of saved) {
    const live = past.live?.session;
    const recent = past.recent ?? past.at;
    items.push({ key: past.id, past, at: live ? Math.max(recent, at(live, past)) : recent, rank: live?.urgency ?? 0 });
  }
  const pinsFirst = (a, b) => Number(!!b.past?.localPin) - Number(!!a.past?.localPin);
  items.sort((a, b) => pinsFirst(a,b) || b.at - a.at);
  // An older pin can sit ahead of recent sessions, so count through the last recent row.
  const cutoff = now - 3 * 86400000;
  limit ??= Math.max(HISTORY_FIRST, items.findLastIndex(item => item.at >= cutoff) + 1);
  const page = items.slice(0, limit);
  return { rows: priority ? page.sort((a, b) => b.rank - a.rank) : inOrder(page, order, i => i.key).sort(pinsFirst), more: items.length - page.length };
}
