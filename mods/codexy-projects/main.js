import ProjectSupport from './support.js';
import { div, svg, image } from 'gpui-kit';
import { v_flex, h_flex, InputState, Input } from 'gpui-base';
import { spaces, panes, agents, terminals, knownAgents, focused, setAgentOrder, exec, hc, readTextFile, appHome, home, theme, run, shared, setShared, props, openOverlay, closeOverlay, pickFolder, notify, layout, nextCommand } from 'herdr';
import { KEY, RANK, defaults, homeSection, looseItems, inOrder, moved, remembered, sectionItems, landingIndex, spaceIndex, sectionFor, removeSection, projectFolder, sessionName, agentName, kidStatus, topStatus, duration, arrange, canon, rootOf, placeOf, clearImport, leftOut, homesOf, withHistory, sessionsHere, openProject, openSession, pickerGroups, filterPicker, pickerIds, pickerLevels, allPicked, setPicked, currentPicks, applyPicks, folderChoices } from './model.mjs';

const icon = (name, size = 14) => svg(['more', 'sort', 'unarchive'].includes(name) ? `mods/codexy-projects/${name}.svg` : `mods/workspace-chrome/${name}.svg`).size(size).flex_none();
const programIcon = (p, size, color) => !p?.icon ? null : p.tint ? svg(p.icon).size(size).flex_none().text_color(color) : image(p.icon).size(size).flex_none();
const config = () => shared(KEY) ?? defaults();
const save = value => setShared(KEY, value);
const homeName = c => c.sections.find(s => s.id === homeSection(c))?.name;
const POPUP_WIDTH = { 'project-menu': 240, 'closed-menu': 240, 'open-elsewhere': 260, 'new-session': 240 };
const popup = p => openOverlay({ mod: 'codexy-projects', kind: 'popup', width: POPUP_WIDTH[p.mode] ?? 220, props: p });
const nameDialog = p => openOverlay({ mod: 'codexy-projects', kind: 'dialog', width: 380, props: { mode: 'section', ...p } });
const importDialog = () => openOverlay({ mod: 'codexy-projects', kind: 'dialog', width: 640, height: 660, props: { mode: 'import' } });
const worktreeDialog = p => openOverlay({ mod: 'worktree', kind: 'dialog', ...(p.action === 'open' ? { width: 560, height: 480 } : { width: 440, height: 260 }), props: p });
const sidebarWidth = node => node?.id === 'sidebar' ? node.size?.px ?? Infinity : Math.min(...(node?.children ?? []).map(sidebarWidth), Infinity);
const stop = (_e, cx) => cx.stop_propagation();
const STATUS_WORD = { blocked: 'need you', done: 'done', working: 'working', idle: 'idle' };
const KIND = { codex: { name: 'Codex', icon: 'icons/codex.svg' }, claude: { name: 'Claude Code', icon: 'icons/claude.svg' } };
const HISTORY_STEP = 20, HISTORY_FIRST = 5, INDEX_EVERY = 300000;
const SORTS = [
  { id: 'manual', label: 'Manual order', icon: 'sort' },
  { id: 'priority', label: 'Priority', icon: 'clock' },
];

// A space's checkout: "main" (a repo's own), "linked" (a worktree), or null.
async function checkout(folder, on) {
  const top = await exec('git', ['rev-parse', '--show-toplevel'], { cwd: folder, on });
  const common = await exec('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd: folder, on });
  if (top.code !== 0 || common.code !== 0) return null;
  return common.stdout.trim() === `${top.stdout.trim()}/.git` ? 'main' : 'linked';
}

// Reads Codex's and Claude's stores in a process of its own: they're large, and the UI thread stays free.
async function readIndex(...args) {
  const r = await exec('python3', ['-I', `${appHome()}/mods/codexy-projects/importer.py`, ...args]);
  if (r.code !== 0) throw new Error(r.stderr.trim().split('\n').pop() || `importer exited ${r.code}`);
  return JSON.parse(r.stdout);
}
// Files an open project here, or opens the folder as a new project in this section.
function addFolder(folder, section, links) {
  const ps = panes(), c = config();
  const existing = spaces().find(s => !s.machine && canon(c.folders[s.id] || projectFolder(s, ps), links) === folder);
  if (existing) { c.membership[existing.id] = section; c.folded[existing.id] = false; c.folded[section] = false; save(c); run('space.select', { id: existing.id }); }
  else {
    c.adding = { ...c.adding, [folder]: section }; save(c);
    run('space.new', { name: folder.split('/').filter(Boolean).pop(), folder, machine: '' });
  }
}
function start(spec) {
  if (spec.adding) { const c = config(); c.adding = { ...c.adding, ...spec.adding }; save(c); }
  for (const [name, args] of spec.commands) run(name, args);
}

export default class ProjectsSidebar extends ProjectSupport {
  init(_props, cx) {
    const mode = props()?.mode;
    if (!mode || mode === 'navigator') super.init(_props, cx);
    this.handle = cx.focus_handle();
    this.choosingFolder = false;
    this.menuAt = 0;
    this.menuItems = [];
    if (mode && mode !== 'section' && mode !== 'import' && mode !== 'add-project') this.handle.focus();
    if (mode === 'project-menu') {
      const s = spaces().find(s => s.id === props().project);
      if (s) cx.spawn(async cx => { this.checkout = await checkout(projectFolder(s, panes()), s.machine).catch(() => null); cx.notify(); });
    }
    if (mode === 'new-session') {
      const s = props().project ? spaces().find(s => s.id === props().project) : null;
      this.agents = null;
      cx.spawn(async cx => {
        try { this.agents = (await knownAgents({ on: s?.machine ?? undefined })) ?? []; }
        catch { this.agents = []; }
        cx.notify();
      });
    }
    if (!mode) {
      const c = config(), ps = panes();
      for (const s of spaces()) c.folders[s.id] ??= projectFolder(s, ps);
      // Sessions now carry the agents: folds from before would hide them.
      if (!c.agentsInTree) { c.folded = {}; c.agentsInTree = true; }
      save(c);
      this.foldedRows = new Set();
      this.hovered = null;
      this.drag = null;
      this.drop = null;
      this.startTracking(cx);
      this.index = JSON.parse(localStorage.getItem('import') ?? 'null');
      this.running = this.index?.running ?? {};
      this.states = {};
      this.here = {};
      this.sessionOf = {};
      this.asked = {};
      this.shownHistory = {};
      this.refreshIndex(cx);
      cx.timer.every(30000, cx => { cx.notify(); this.pollStates(cx); });
      cx.timer.every(60000, cx => this.refreshIfDue(cx));
      cx.spawn(async cx => {
        for (;;) {
          const command = await nextCommand();
          if (command === 'new-section') nameDialog({});
          else if (command === 'import') importDialog();
          else if (command === 'clear-import') this.clearAll();
          else if (command === 'refresh') this.refreshIndex(cx);
          else if (command === 'browse') this.browse(cx);
          cx.notify();
        }
      });
    }
    if (mode === 'import') {
      this.filterInput('Search sections, projects and sessions', cx);
      this.picks = currentPicks(config());
      this.openRows = new Set();
      cx.spawn(async cx => {
        try { this.source = await readIndex(); this.picker = pickerGroups(this.source); this.input.focus(); }
        catch (e) { this.pickerError = `Could not read Codex and Claude: ${e}`; }
        cx.notify();
      });
    }
    if (mode === 'add-project') {
      this.filterInput('Filter folders', cx);
      this.input.on('submit', () => this.chooseFirst?.());
      // Popups open at once and fill in: a USB disk can take seconds to list its first folder.
      this.beside = [];
      const parents = [...new Set(props().open.map(f => f.slice(0, f.lastIndexOf('/'))))].filter(f => f && f !== home());
      this.reading = parents.length;
      for (const parent of parents) cx.spawn(async cx => {
        try {
          const r = await exec('ls', ['-1p', parent]);
          if (r.code === 0) this.beside.push(...r.stdout.split('\n').filter(l => l.endsWith('/')).map(l => `${parent}/${l.slice(0, -1)}`));
        } catch {}
        this.reading--;
        cx.notify();
      });
    }
    if (mode === 'section') {
      this.input = InputState.new({ value: props().name ?? '' });
      this.input.on('change', (_e, cx) => cx.notify());
      this.input.on('submit', () => this.submitSection());
      if (props().name) this.input.set_selected_range({ start: 0, end: props().name.length });
      this.input.focus();
      cx.timer.after(600, () => this.input.focus());
    }
  }
  filterInput(placeholder, cx) {
    this.input = InputState.new({ placeholder, value: '' });
    this.input.on('change', (_e, cx) => cx.notify());
    this.inputFocused = true;
    this.input.on('focus', (_e, cx) => { this.inputFocused = true; cx.notify(); });
    this.input.on('blur', (_e, cx) => { this.inputFocused = false; cx.notify(); });
    this.input.focus();
    cx.timer.after(600, () => this.input.focus());
  }
  dialogKey(e, cx, p) {
    if (e.key === 'escape') { closeOverlay(p.overlay); cx.stop_propagation(); }
  }
  filterBox(t) {
    return Input.new(this.input).h(34).mt(14).px(10).flex_none().rounded(9).border_1().border_color(this.inputFocused ? t.accent : t.input).bg(t.background).text_color(t.foreground);
  }
  // Each agent's last state and when it changed, kept across restarts. The first run
  // starts from what the Agents panel recorded, so running agents keep their timers.
  startTracking(cx) {
    const stored = localStorage.getItem('changed');
    this.changed = JSON.parse(stored ?? '{}');
    if (stored) return;
    cx.spawn(async cx => {
      try {
        const file = await readTextFile(`${appHome()}/data/agents/store.json`);
        const old = JSON.parse(JSON.parse(file).changed);
        for (const [address, was] of Object.entries(old)) if (!this.changed[address] || this.changed[address].s === was.s) this.changed[address] = was;
        localStorage.setItem('changed', JSON.stringify(this.changed));
        cx.notify();
      } catch {}
    });
  }
  // Done and idle count as one: looking at a finished agent turns done into idle,
  // and looking isn't the agent doing anything.
  track(list, now) {
    let dirty = false;
    for (const a of list) {
      const s = a.status === 'done' ? 'idle' : a.status;
      if (this.changed[a.address]?.s === s) continue;
      this.changed[a.address] = { s, at: now };
      dirty = true;
    }
    if (!dirty) return;
    const listed = new Set(list.map(a => a.address));
    for (const [k, c] of Object.entries(this.changed)) if (!listed.has(k) && now - c.at > 30 * 86400000) delete this.changed[k];
    localStorage.setItem('changed', JSON.stringify(this.changed));
  }
  since(a) {
    return this.changed[a.address]?.at ?? 0;
  }
  // Looking at a done agent makes it idle; it keeps Done's rank until you leave it,
  // rather than drop away under you. Any other change moves it at once.
  hold(list) {
    const cur = list.find(a => a.focused);
    const same = cur && cur.address === this.held?.address;
    if (!same || cur.status !== 'idle') this.held = cur ? { address: cur.address, rank: RANK[cur.status] ?? 0 } : null;
  }
  rank(a) {
    const sawDone = a.address === this.held?.address && this.held.rank === RANK.done && a.status === 'idle';
    return sawDone ? RANK.done : RANK[a.status] ?? 0;
  }
  setIndex(index) {
    this.index = index;
    this.running = index.running;
    localStorage.setItem('import', JSON.stringify(index));
  }
  // Who has each session open: any process, and which of those are terminals here.
  // Only `hc get` knows a terminal's processes; hc ls and terminals() don't.
  async readRunning(running) {
    this.running = running ?? await readIndex('running');
    const [details, states] = await Promise.all([
      Promise.all(terminals().filter(k => k.state === 'live' && !k.address.includes('/')).map(async k => {
        const out = JSON.parse((await hc(['get', k.address, '--json'])).stdout);
        return out.terminal ?? out;
      })),
      this.readStates(),
    ]);
    this.states = states;
    this.here = sessionsHere(this.running, details, this.index?.sessions ?? []);
    this.sessionOf = Object.fromEntries(Object.entries(this.here).map(([id, address]) => [address, id]));
  }
  // Herdr reports an agent's status itself; a session a terminal only attaches to
  // (`claude attach <id>`) reports none, so Claude has to be asked.
  async readStates() {
    try {
      const out = await exec('claude', ['agents', '--json'], { timeout: 5000 });
      if (out.code !== 0) return {};
      const known = new Set(['working', 'blocked', 'idle']);
      return Object.fromEntries(JSON.parse(out.stdout).flatMap(a => a.sessionId && known.has(a.state) ? [[a.sessionId, a.state]] : []));
    } catch { return {}; }
  }
  // Cheap enough every half minute, and only when some terminal shows a session.
  async pollStates(cx) {
    if (!Object.keys(this.sessionOf ?? {}).length) return;
    const states = await this.readStates();
    if (JSON.stringify(states) !== JSON.stringify(this.states ?? {})) { this.states = states; cx.notify(); }
  }
  // The dialog reads for itself; this keeps what the tree draws from, and which agent is which session.
  refreshIndex(cx) {
    this.indexedAt = Date.now();
    cx.spawn(async cx => {
      try { this.setIndex(await readIndex()); await this.readRunning(this.running); cx.notify(); }
      catch (e) { console.log(`codexy-projects: index not refreshed: ${e}`); }
    });
  }
  // An agent that just started isn't in the index yet, and can't be archived until it is.
  // Some never will be (automations aren't listed): a few tries each, then the slow refresh.
  refreshIfDue(cx) {
    const unknown = agents().filter(a => Object.values(KIND).some(k => k.icon === a.program?.icon) && !this.sessionOf[a.address]
      && (this.asked[a.address] = (this.asked[a.address] ?? 0) + 1) <= 3);
    if (unknown.length || Date.now() - this.indexedAt > INDEX_EVERY) this.refreshIndex(cx);
  }
  clearAll() {
    save(clearImport(config()));
    this.shownHistory = {};
  }
  // Only here: Codex and Claude keep their own state. Running sessions leave their pane too.
  archiveSession(id, on) {
    const c = config();
    c.archived = { ...c.archived, sessions: { ...c.archived?.sessions, [id]: on } };
    c.picks = { projects: { ...c.picks?.projects }, sessions: { ...c.picks?.sessions, [id]: true } };
    save(c);
    this.hovered = null;
  }
  // Its pane goes too, so the row moves to the archive now rather than at the next look.
  archiveLive(a) {
    const id = this.sessionOf[a.address];
    this.archiveSession(id, true);
    delete this.here[id]; delete this.running[id]; delete this.sessionOf[a.address];
    // A space can't lose its last pane, and archiving a session shouldn't close the project: a shell stays.
    const space = spaces().find(s => s.tabs.some(k => k.id === a.tab)), tabs = new Set(space?.tabs.map(k => k.id));
    if (space && !panes().some(p => tabs.has(p.tab) && p.pane !== a.pane)) {
      run('tab.new', { space: space.id, folder: panes().find(p => p.pane === a.pane)?.cwd ?? space.folder });
      if (!space.active) run('space.select', { id: spaces().find(s => s.active)?.id });
    }
    run('pane.close', { pane: a.pane });
  }
  archiveProject(folder, on) {
    const c = config();
    c.archived = { ...c.archived, projects: { ...c.archived?.projects, [folder]: on } };
    save(c);
    this.hovered = null;
  }
  folderOf() {
    const c = config(), ps = panes();
    return s => c.folders[s.id] || projectFolder(s, ps);
  }
  // A second process on one session would split its history, so who has it open is asked fresh.
  resume(s, cx) {
    cx.spawn(async cx => {
      try { await this.readRunning(); } catch (e) { console.log(`codexy-projects: running check failed: ${e}`); }
      const spec = openSession(s, { config: config(), index: this.index, homes: homesOf(this.ordered(), this.index, this.folderOf()) });
      if (this.here[s.id]) run('pane.focus', { terminal: this.here[s.id] });
      else if (this.running[s.id]) popup({ mode: 'open-elsewhere', title: s.title, spec });
      else {
        // Back in use: a session archived here leaves the archive. Codex asks about its own,
        // so one archived there stays until it says otherwise.
        const fresh = config();
        if (fresh.archived?.sessions?.[s.id]) { delete fresh.archived.sessions[s.id]; save(fresh); }
        start(spec);
      }
      cx.notify();
      // Once it's running it's a live row: take it off the list.
      await cx.sleep(4000);
      try { await this.readRunning(); cx.notify(); } catch {}
    });
  }
  // New projects get their section when they appear: the space comes after the command returns.
  // While a project is open its membership decides; its place remembers that after it closes.
  adopt(rows) {
    const c = config(), waiting = Object.entries(c.adding ?? {});
    let changed = false;
    if (this.index && c.places) {
      const roots = this.index.projects.map(p => p.folder), folderOf = this.folderOf();
      for (const { w, tree } of rows) {
        const root = tree || w.machine ? null : rootOf(canon(folderOf(w), this.index.links), roots);
        if (!root || !c.picks?.projects?.[root]) continue;
        const mine = c.membership[w.id];
        if (mine && c.places[root] !== mine) { c.places[root] = mine; changed = true; }
        else if (!mine && placeOf(c, root) !== homeSection(c)) { c.membership[w.id] = placeOf(c, root); changed = true; }
      }
    }
    for (const [folder, section] of waiting) {
      const made = spaces().find(s => !s.machine && s.folder === folder);
      if (!made) continue;
      c.membership[made.id] = section; c.folders[made.id] = folder; c.folded[section] = false;
      delete c.adding[folder];
      changed = true;
    }
    if (changed) save(c);
  }
  toggle(key) {
    const c = config(); c.folded[key] = !c.folded[key]; save(c);
  }
  // For rows that start closed: projects without a space, and histories.
  toggleOpened(key) {
    const c = config(); c.opened = { ...c.opened, [key]: !c.opened?.[key] }; save(c);
  }
  submitSection() {
    const name = this.input.value().trim();
    if (!name) return;
    const c = config(), p = props();
    if (p.section) c.sections = c.sections.map(s => s.id === p.section ? { ...s, name } : s);
    else c.sections.push({ id: `section-${Date.now()}`, name });
    save(c); closeOverlay(p.overlay);
  }
  addProject(section) {
    const folderOf = this.folderOf(), links = this.index?.links ?? {};
    openOverlay({ mod: 'codexy-projects', kind: 'dialog', width: 460, height: 460, props: { mode: 'add-project', section, links,
      known: (this.index?.projects ?? []).map(p => ({ folder: p.folder, name: p.name })),
      open: spaces().filter(s => !s.machine).map(s => canon(folderOf(s), links)) } });
  }
  // The system's folder panel, for anything the list doesn't have. A dialog can't wait for it: closed, its tasks stop.
  browse(cx) {
    if (this.choosingFolder) return;
    const c = config(), section = c.browsing ?? 'projects';
    delete c.browsing; save(c);
    this.choosingFolder = true; cx.notify();
    cx.spawn(async cx => {
      try {
        const folder = await pickFolder({ prompt: 'Add project' });
        if (folder) addFolder(folder, section, this.index?.links ?? {});
      } catch (e) { notify({ title: 'Could not add project', body: String(e), level: 'error' }); }
      this.choosingFolder = false; cx.notify();
    });
  }
  hoverable(el, key) {
    return el.on_hover((on, cx) => {
      if (on) this.hovered = key;
      else if (this.hovered === key) this.hovered = null;
      cx.notify();
    });
  }
  tools(id, glyph, action, label) {
    const t = theme();
    return div().id(id).size(24).flex_none().flex().items_center().justify_center().rounded(5).cursor_pointer()
      .text_color(t.muted).hover(s => s.bg(t.selected).text_color(t.foreground)).on_mouse_down('left', stop)
      .when(Boolean(label), el => el.tooltip(label))
      .on_click((e, cx) => { cx.stop_propagation(); action(e, cx); }).child(icon(glyph));
  }
  // compact: a ! for blocked where a row has no room for the words.
  status(t, a, compact = false) {
    if (a.status === 'working') return icon('spinner', 12).mx(1).text_color(t.working).spin(900);
    if (a.status === 'blocked' && compact) return div().size(14).flex_none().rounded(4).bg(t.blocked + '26').text_size(10.5).font_bold().text_color(t.blocked).flex().items_center().justify_center().child('!');
    if (a.status === 'blocked') return div().flex_none().px(6).h(18).rounded(5).bg(t.blocked + '26').text_size(10.5).font_semibold().text_color(t.blocked).flex().items_center().child('Needs you');
    if (a.status === 'idle') return div().size(7).mx(3).flex_none().rounded(4).border(1.5).border_color(t.idle ?? t.dim);
    return div().size(7).mx(3).flex_none().rounded(4).bg(t[a.status] ?? t.dim);
  }
  // A folded row says how many agents it hides and, when it isn't calm, the most urgent state.
  rollup(t, count, top) {
    return h_flex().flex_none().gap(5).items_center()
      .when(count > 0, el => el.child(div().text_size(11).text_color(t.dim).child(String(count))))
      .when(Boolean(top) && top !== 'idle', el => el.child(this.status(t, { status: top }, true)));
  }
  // The fold on a row with agents under it; folded, how many, colored by the most urgent.
  foldChip(t, key, kids) {
    const open = !this.foldedRows.has(key), top = topStatus(kids);
    return div().id(`fold-${key}`).h(18).px(3).gap(3).flex().flex_none().items_center().rounded(4).text_size(11)
      .text_color(open ? t.dim : t[top] ?? t.dim).cursor_pointer().hover(s => s.bg(t.selected).text_color(t.foreground))
      .tooltip(open ? 'Hide agents under this one' : 'Show agents under this one')
      .on_mouse_down('left', stop)
      .on_click((_e, cx) => {
        cx.stop_propagation();
        open ? this.foldedRows.add(key) : this.foldedRows.delete(key);
        cx.notify();
      })
      .child(icon(open ? 'chevron-down' : 'chevron-right', 11))
      .when(!open, el => el.child(String(kids.length)));
  }
  focus(a, cx) {
    run('pane.focus', { pane: a.pane });
    cx.notify();
  }
  peek(address) {
    run('terminal.peek', { terminal: address });
  }
  subRow(t, s, shown, x, wide) {
    const k = s.t, st = kidStatus(k, this.listed), on = k.address === shown, pic = programIcon(k.program, 14, t.foreground);
    return h_flex().id(`sub-${k.address}`).h(26).flex_none().pl(x).pr(8).rounded(7).items_center().text_size(12.5).cursor_pointer()
      .when(on, el => el.bg(t.selected)).when(!on, el => el.hover(s => s.bg(t.hover)))
      .on_click(() => this.peek(k.address))
      // A line runs on through its row while a sibling follows, so the tree reads as one piece.
      .children(s.lines.map(l => div().relative().self_start().mt(-4).w(9).h(l === '└' ? 17 : 26).mr(4).flex_none()
        .when(Boolean(l), el => el.border_l(1.5).border_color(t.input))
        .when(l === '└', el => el.border_b(1.5).rounded_bl(6))
        .when(l === '├', el => el.child(div().absolute().top(15.5).left(0).w(9).h(1.5).bg(t.input)))))
      .when(Boolean(pic), el => el.child(div().mr(7).child(pic)))
      .child(div().flex_1().min_w(0).truncate().text_color(on ? t.foreground : t.muted).child(k.name || k.template || k.program?.name || k.address))
      .child(this.status(t, { status: st }, !wide));
  }
  // One agent. x: where its icon starts; name, more: its text; selected: draws it as the shown one.
  agentRow(t, e, { x, name, more, selected, shown, wide, now, menu, hold }) {
    const { a, subs } = e, key = `agent:${a.address}`, hovered = this.hovered === key, when = this.since(a);
    const pic = programIcon(a.program, 15, t.foreground) ?? icon('terminal', 15).text_color(t.muted);
    const machine = a.address.includes('/') ? a.address.split('/')[0] : null;
    const pin = div().id(`pin-${a.address}`).flex_none().p(2).rounded(4).text_color(t.dim).cursor_pointer()
      .hover(s => s.bg(t.selected).text_color(t.foreground)).on_mouse_down('left', stop)
      .tooltip(a.pinned ? 'Unpin' : 'Pin to the top')
      .on_click((_e, cx) => {
        cx.stop_propagation();
        run('terminal.pin', { terminal: a.address, pinned: !a.pinned });
        // The row moves away from under the pointer, and no hover-out comes.
        this.hovered = null;
        cx.notify();
      })
      .child(icon(a.pinned ? 'pin-off' : 'pin', 13));
    const row = this.hoverable(h_flex().id(`ag-${a.address}`).h(30).flex_none().pl(x).pr(8).gap(7).rounded(7).items_center().cursor_pointer(), key)
      .when(selected, el => el.bg(t.selected)).when(!selected, el => el.hover(s => s.bg(t.hover)))
      .tooltip(more ? `${name} · ${more}` : name)
      .on_click((_e, cx) => this.focus(a, cx))
      .on_mouse_down('right', menu)
      .when(Boolean(hold), el => this.holds(el, hold))
      .child(pic)
      .child(h_flex().flex_1().min_w(0).gap(5).items_center()
        .child(div().min_w(0).truncate().text_color(a.status === 'idle' && !selected ? t.muted : t.foreground).child(name))
        .when(Boolean(more), el => el.child(div().flex_1().min_w(0).truncate().text_color(t.dim).child(`· ${more}`))))
      .when(Boolean(machine), el => el.child(div().flex_none().text_size(10).text_color(t.dim).child(machine)))
      .when(subs.length > 0, el => el.child(this.foldChip(t, a.address, subs.map(s => kidStatus(s.t, this.listed)))))
      // Closing ends the agent, so not while it's at work. It's resumable from the archive.
      .when(hovered && Boolean(this.sessionOf?.[a.address]) && (a.status === 'idle' || a.status === 'done'), el => el.child(div().id(`archive-${a.address}`).flex_none().p(2).rounded(4).text_color(t.dim).cursor_pointer()
        .hover(s => s.bg(t.selected).text_color(t.foreground)).on_mouse_down('left', stop).tooltip('Archive and close')
        .on_click((_e, cx) => { cx.stop_propagation(); this.archiveLive(a); cx.notify(); })
        .child(icon('archive', 13))))
      .when(hovered, el => el.child(pin))
      .when(!hovered && wide && Boolean(when), el => el.child(div().flex_none().text_size(11).text_color(t.dim).child(duration(now - when))))
      .child(this.status(t, a, !wide));
    const kids = this.foldedRows.has(a.address) ? [] : subs.map(s => this.subRow(t, s, shown, x + 8, wide));
    return [row, ...kids];
  }
  // tab.move only reorders inside a space, so among projects a live session stays in its own.
  sessionRows(t, s, session, depth, ctx) {
    const { tab } = session, key = `session:${tab.id}`;
    const hold = { kind: 'tab', id: tab.id, space: s.id, from: key };
    return [this.block(t, `session-block-${tab.id}`, key, (held, after) => {
      if (held.kind !== 'tab' || held.space !== s.id || held.filed || ctx.priority) return undefined;
      if (held.id === tab.id) return null;
      const tabs = s.tabs.map(k => k.id);
      return () => run('tab.move', { id: held.id, index: landingIndex(tabs, held.id, tabs.indexOf(tab.id) + (after ? 1 : 0)) });
    }).children(this.sessionLines(t, s, session, depth, ctx, hold))];
  }
  // A live session straight in a section. Its place there is this tree's own: the tab doesn't move.
  looseTab(t, section, { space, session }, ids, ctx) {
    const { tab } = session, key = `session:${tab.id}`;
    return this.block(t, `session-block-${tab.id}`, key, (held, after) => {
      if (held.id === tab.id) return null;
      if (ctx.priority || !(held.kind === 'tab' || (held.kind === 'history' && held.list !== 'archived'))) return undefined;
      return () => this.placeSession(held, section, moved(ids, held.id, tab.id, after));
    }).children(this.sessionLines(t, space, session, -16, ctx, { kind: 'tab', id: tab.id, space: space.id, filed: true, from: key }));
  }
  // What sits straight in a section. The limit on what shows is for past sessions: running ones always do.
  looseRows(t, section, items, ctx) {
    const list = `loose:${section}`, ids = items.map(i => i.key), shown = this.shownHistory[list] ?? HISTORY_FIRST;
    let past = 0;
    const rows = items.flatMap(item => item.live ? [this.looseTab(t, section, item.live, ids, ctx)]
      : past++ < shown ? [this.historyRow(t, item.past, 8, ctx, list, ids)] : []);
    return [...rows, ...this.moreRow(t, list, 8, shown, past - shown)];
  }
  sessionLines(t, s, session, depth, ctx, hold) {
    const { tab, agents: mine } = session, ps = ctx.ps, selected = s.active && tab.active;
    const menu = () => openOverlay({ mod: 'menu', kind: 'popup', width: 220, props: { tab: 'tab', target: { id: tab.id, space: s.id } } });
    const x = 24 + depth;
    if (mine.length === 1) return this.agentRow(t, mine[0], { ...ctx, x, name: sessionName(tab, ps), selected, menu, hold });
    const title = mine.length > 1 ? (tab.named ? tab.name : `Session ${tab.index}`) : sessionName(tab, ps);
    const lead = ps.find(p => p.tab === tab.id && p.terminal !== null)?.program;
    // A tab Herdr knows no agent for can still show a Claude session whose status only Claude has.
    const shown = ps.find(p => p.tab === tab.id && p.terminal && this.sessionOf?.[p.terminal]);
    const bg = mine.length === 0 && shown ? this.states?.[this.sessionOf[shown.terminal]] : null;
    // Attached, Herdr only knows the pane's program; the store knows which one it really is.
    const kind = bg ? KIND[this.index?.sessions.find(x => x.id === this.sessionOf[shown.terminal])?.kind] : null;
    const head = h_flex().id(`session-${tab.id}`).h(30).flex_none().pl(x).pr(8).gap(7).rounded(7).items_center().cursor_pointer()
      .when(selected, el => el.bg(t.selected)).when(!selected, el => el.hover(el => el.bg(t.hover)))
      .text_color(selected ? t.foreground : t.muted).tooltip(title)
      .on_click(() => { run('space.select', { id: s.id }); run('tab.select', { id: tab.id }); })
      .on_mouse_down('right', menu)
      .when(Boolean(hold), el => this.holds(el, hold))
      .child(mine.length > 1 ? icon('panel-right', 15).text_color(t.muted) : programIcon(kind ?? lead, 15, t.foreground) ?? icon('terminal', 15).text_color(t.muted))
      .child(div().flex_1().min_w(0).truncate().child(title))
      .when(Boolean(bg), el => el.child(this.status(t, { status: bg })))
      .when(tab.settled, el => el.child(icon('archive', 12).text_color(t.muted)))
      .when(mine.length > 1, el => el.child(this.foldChip(t, tab.id, mine.flatMap(e => e.statuses))));
    if (mine.length < 2 || this.foldedRows.has(tab.id)) return [head];
    return [head, ...mine.flatMap(e => this.agentRow(t, e, { ...ctx, x: x + 22, name: agentName(e.a), selected: e.a.focused, menu }))];
  }
  historyRow(t, s, x, ctx, list, ids, archived = false) {
    const kind = KIND[s.kind], elsewhere = Boolean(this.running[s.id]), key = `history-${s.id}`, hovered = this.hovered === key;
    const section = list.startsWith('loose:') ? list.slice(6) : null, at = this.drop?.key === key ? this.drop : null;
    // Codex asks before it resumes a thread archived there, and unarchives it if you say yes.
    const how = s.archived && s.kind === 'codex' ? 'Codex will ask to unarchive it' : `resume in ${kind.name}`;
    const row = this.holds(this.hoverable(h_flex().id(key).relative().h(28).flex_none().pl(x).pr(8).gap(7).rounded(7).items_center().cursor_pointer().text_color(t.muted), key),
      { kind: 'history', id: s.id, list, project: s.project, filed: Boolean(config().filed?.[s.id]), from: key });
    // A section takes sessions from anywhere; a project only its own, which is where they resume.
    return this.lands(row, key, (held, after) => {
      if (held.kind === 'tab') return section && !ctx.priority ? () => this.placeSession(held, section, moved(ids, held.id, s.id, after)) : undefined;
      if (held.kind !== 'history') return undefined;
      if (held.id === s.id) return null;
      if (held.list !== list && (!section || held.list === 'archived')) return undefined;
      return () => this.placeSession(held, section, moved(ids, held.id, s.id, after));
    })
      .when(Boolean(this.drop) && this.drag?.from === key, el => el.opacity(0.5))
      .when(Boolean(at), el => el.child(this.dropLine(t, at.after)))
      .hover(el => el.bg(t.hover).text_color(t.foreground))
      .tooltip(`${s.title} · ${duration(ctx.now - s.at)} ago · ${elsewhere ? `open in another app (${kind.name})` : how}`)
      .on_click((_e, cx) => this.resume(s, cx))
      // Quieter than a live agent's icon: nothing is running here.
      .child(div().flex_none().opacity(0.6).child(programIcon(kind, 14, t.foreground)))
      .child(div().flex_1().min_w(0).truncate().child(s.title))
      .when(hovered, el => el.child(this.tools(`archive-${s.id}`, archived ? 'unarchive' : 'archive', () => this.archiveSession(s.id, !archived), archived ? 'Unarchive' : 'Archive')))
      .when(!hovered && s.pinned, el => el.child(icon('pin', 11).text_color(t.dim)))
      .when(!hovered && elsewhere, el => el.child(div().size(7).mx(1).flex_none().rounded(4).border(1.5).border_color(t.dim)))
      .when(!hovered && ctx.wide, el => el.child(div().flex_none().text_size(11).text_color(t.dim).child(duration(ctx.now - s.at))));
  }
  historyList(t, key, sessions, x, ctx, archived = false) {
    const shown = this.shownHistory[key] ?? HISTORY_FIRST;
    const ids = sessions.map(s => s.id), rows = sessions.slice(0, shown).map(s => this.historyRow(t, s, x, ctx, key, ids, archived));
    return [...rows, ...this.moreRow(t, key, x, shown, sessions.length - shown)];
  }
  moreRow(t, key, x, shown, rest) {
    if (rest <= 0) return [];
    return [h_flex().id(`more-${key}`).h(26).flex_none().pl(x + 21).pr(8).rounded(7).items_center().cursor_pointer().text_size(12).text_color(t.dim)
      .hover(el => el.bg(t.hover).text_color(t.muted))
      .on_click((_e, cx) => { this.shownHistory[key] = shown + HISTORY_STEP; cx.notify(); })
      .child(rest > HISTORY_STEP ? `Show ${HISTORY_STEP} more of ${rest}` : `Show ${rest} more`)];
  }
  // An open project's past sessions: folded by default, so the agents working now stay in view.
  historyFold(t, p, depth, ctx) {
    if (!p.history?.length) return [];
    const key = `history:${p.row.w.id}`, open = Boolean(config().opened?.[key]), x = 24 + depth;
    const head = h_flex().id(key).h(28).flex_none().pl(x).pr(8).gap(7).rounded(7).items_center().cursor_pointer().text_color(t.dim)
      .hover(el => el.bg(t.hover).text_color(t.muted)).tooltip('Earlier Codex and Claude sessions')
      .on_click(() => this.toggleOpened(key))
      .child(icon('clock', 14))
      .child(div().child('History'))
      .child(icon(open ? 'chevron-down' : 'chevron-right', 11))
      .child(div().flex_1())
      .child(div().flex_none().text_size(11).child(String(p.history.length)));
    return open ? [head, ...this.historyList(t, key, p.history, x + 21, ctx)] : [head];
  }
  // A project with no space yet: quiet until it's opened or a session in it is resumed.
  closedRows(t, p, ctx, archived = false, section = null) {
    const key = `closed:${p.folder}`, open = Boolean(config().opened?.[key]), n = p.sessions.length;
    const menu = () => popup({ mode: 'closed-menu', project: { folder: p.folder, name: p.name } });
    const row = this.hoverable(h_flex().id(key).h(30).flex_none().mt(2).pl(4).pr(8).rounded(7).items_center().text_color(t.muted).cursor_pointer(), key)
      .hover(el => el.bg(t.hover)).tooltip(`${p.name} · not open · ${p.folder}`)
      .on_click(() => this.toggleOpened(key))
      .when(!archived, el => this.holds(el.on_mouse_down('right', menu), { kind: 'project', key: p.folder, group: p.folder, folder: p.folder, section, from: `project-block:${p.folder}` }))
      .child(div().w(20).h(30).flex_none().flex().items_center().justify_center().text_color(t.dim).child(icon(open ? 'chevron-down' : 'chevron-right', 11)))
      .child(icon('folder', 15).mr(7).text_color(t.dim))
      .child(div().flex_1().min_w(0).truncate().text_size(13).font_medium().child(p.name));
    const tail = this.hovered === key
      ? row.child(archived ? this.tools(`unarchive-${key}`, 'unarchive', () => this.archiveProject(p.folder, false), 'Unarchive') : this.tools(`options-${key}`, 'more', menu, 'Project options'))
        .child(this.tools(`new-${key}`, 'square-pen', () => start(openProject(p, config())), 'Open project'))
      : row.when(n > 0, el => el.child(div().flex_none().ml(6).text_size(11).text_color(t.dim).child(String(n))));
    if (!open) return [tail];
    if (!n) return [tail, div().id(`none-${key}`).pl(45).py(5).text_size(12).text_color(t.dim).child('No sessions')];
    return [tail, ...this.historyList(t, key, p.sessions, 24, ctx)];
  }
  // Out of the way but still there: folded at the bottom, each row resumable.
  archivedRows(t, archived, ctx) {
    const n = archived ? archived.projects.length + archived.sessions.length : 0;
    if (!n) return [];
    const open = Boolean(config().opened?.archived);
    const head = h_flex().id('section-archived').h(28).flex_none().mt(14).pl(8).pr(12).gap(5).rounded(7).items_center().cursor_pointer().text_size(12).font_medium().text_color(t.muted)
      .hover(s => s.text_color(t.foreground)).on_click(() => this.toggleOpened('archived'))
      .child(div().child('Archived')).child(icon(open ? 'chevron-down' : 'chevron-right', 11).text_color(t.dim)).child(div().flex_1())
      .child(div().flex_none().text_size(11).text_color(t.dim).child(String(n)));
    if (!open) return [head];
    return [head, ...archived.projects.flatMap(p => this.closedRows(t, p, ctx, true)), ...this.historyList(t, 'archived', archived.sessions, 8, ctx, true)];
  }
  pinnedRows(t, tree, ctx) {
    const c = config(), open = !c.folded.pinned, tabs = spaces().flatMap(s => s.tabs);
    const head = h_flex().id('section-pinned').h(28).mt(4).pl(8).pr(4).gap(5).items_center().text_size(12).font_medium().text_color(t.muted).cursor_pointer()
      .hover(s => s.text_color(t.foreground)).on_click(() => this.toggle('pinned'))
      .child(div().child('Pinned')).child(icon(open ? 'chevron-down' : 'chevron-right', 11)).child(div().flex_1())
      .when(!open, el => el.child(this.rollup(t, tree.pinned.length, topStatus(tree.pinned.flatMap(e => e.statuses)))));
    if (!open) return [head];
    return [head, ...tree.pinned.flatMap(e => {
      const tab = tabs.find(tab => tab.id === e.a.tab);
      const detail = tab && ctx.list.filter(a => a.tab === tab.id).length === 1 ? sessionName(tab, ctx.ps) : agentName(e.a);
      const menu = () => tab && openOverlay({ mod: 'menu', kind: 'popup', width: 220, props: { tab: 'tab', target: { id: tab.id, space: e.a.space } } });
      return this.agentRow(t, e, { ...ctx, x: 8, name: e.a.space_name || detail, more: e.a.space_name ? detail : null, selected: e.a.focused, menu });
    })];
  }
  // A press holds a row; `from` is the block it dims while it's on its way.
  holds(el, held) {
    return el.on_mouse_down('left', () => { this.drag = held; this.drop = null; });
  }
  // A place to land. land(held, after) says what dropping here does: a function, null where it
  // already is, nothing when this place doesn't take what's held (the last place then still stands).
  lands(el, key, land) {
    return el.on_mouse_move((e, cx) => {
      if (!this.drag) return;
      const after = e.local_position.y > e.bounds.height / 2, commit = land(this.drag, after);
      if (commit === undefined) return;
      const same = commit ? this.drop?.key === key && this.drop.after === after : !this.drop;
      this.drop = commit && { key, after, commit };
      if (!same) cx.notify();
    });
  }
  // A block something lands beside: the line on the edge it would take, dimmed while it's what's held.
  block(t, id, key, land) {
    const at = this.drop?.key === key ? this.drop : null;
    return this.lands(v_flex().id(id).relative().flex_none(), key, land)
      .when(Boolean(this.drop) && this.drag?.from === key, el => el.opacity(0.5))
      .when(Boolean(at), el => el.child(this.dropLine(t, at.after)));
  }
  dropLine(t, after) {
    return div().absolute().left(0).right(0).h(2).bg(t.accent).when(after, line => line.bottom(0)).when(!after, line => line.top(0));
  }
  endDrag(cx, commit) {
    this.drag = null; this.drop = null;
    commit?.();
    cx.notify();
  }
  // In a new section it takes that section's order; Priority sets the order itself, so there only the section changes.
  placeProject(held, section, target, after, ctx) {
    const c = config();
    if (held.space) c.membership[held.space] = section;
    else c.places = { ...c.places, [held.folder]: section };
    c.folded[section] = false;
    if (!ctx.priority) {
      const items = ctx.items.get(section), list = moved(items.map(i => i.key), held.key, target, after);
      c.order = { ...c.order, projects: remembered(c.order?.projects, list) };
      if (held.space) {
        const all = spaces(), open = new Map(items.filter(i => i.group).map(i => [i.key, i.group[0].row.w]));
        open.set(held.key, all.find(s => s.id === held.space));
        const index = spaceIndex(all, held.space, list.map(k => open.get(k)).filter(Boolean));
        if (index) run('space.move', { id: held.space, index });
      }
    }
    save(c);
  }
  // section: the one it's dropped into, for a session that now sits there.
  placeSession(held, section, list) {
    const c = config();
    if (section) {
      const map = held.kind === 'tab' ? 'filedTabs' : 'filed';
      c[map] = { ...c[map], [held.id]: section };
      c.folded[section] = false;
    }
    c.order = { ...c.order, sessions: remembered(c.order?.sessions, list) };
    save(c);
  }
  unfile(map, id) {
    const c = config();
    delete c[map][id];
    save(c);
  }
  // The heading takes projects and sessions, at the top of the section.
  landsInSection(el, section, loose, ctx) {
    return this.lands(el, `head:${section}`, held => {
      if (held.kind === 'project') return () => this.placeProject(held, section, null, false, ctx);
      if (held.kind === 'tab' || (held.kind === 'history' && held.list !== 'archived')) return () => this.placeSession(held, section, [held.id, ...loose.filter(id => id !== held.id)]);
    });
  }
  sectionRows(t, entry, first, ctx) {
    const { section, count, top } = entry, c = config(), folded = c.folded[section.id], key = `section:${section.id}`;
    const inSection = looseItems(entry, ctx.priority ? [] : c.order?.sessions), looseIds = inSection.map(i => i.key);
    const over = this.drop?.key === `head:${section.id}`;
    const head = this.landsInSection(this.holds(this.hoverable(h_flex().id(`section-${section.id}`).h(28).mt(first ? 4 : 14).pl(8).pr(4).gap(5).rounded(7).items_center().cursor_pointer(), key), { kind: 'section', id: section.id, from: key }), section.id, looseIds, ctx)
      .when(over, el => el.bg(t.selected))
      .on_click(() => this.toggle(section.id))
      .child(div().min_w(0).truncate().text_size(12).font_medium().text_color(t.muted).child(section.name))
      .child(icon(folded ? 'chevron-right' : 'chevron-down', 11).text_color(t.dim))
      .child(div().flex_1())
      .when(folded && this.hovered !== key, el => el.child(this.rollup(t, count, top)))
      .when(this.hovered === key, el => el
        .child(this.tools(`section-options-${section.id}`, 'more', () => popup({ mode: 'section-menu', section: section.id, name: section.name }), 'Section options'))
        .child(this.tools(`add-${section.id}`, 'plus', () => this.addProject(section.id), 'Add project to this section')));
    const block = rows => [this.block(t, `section-block-${section.id}`, key, (held, after) => {
      if (held.kind !== 'section') return undefined;
      if (held.id === section.id) return null;
      return () => {
        const fresh = config(), ids = moved(fresh.sections.map(s => s.id), held.id, section.id, after);
        save({ ...fresh, sections: ids.map(id => fresh.sections.find(s => s.id === id)) });
      };
    }).children(rows)];
    if (folded) return block([head]);
    const items = ctx.items.get(section.id), loose = this.looseRows(t, section.id, inSection, ctx);
    if (!items.length && !loose.length) return block([head, this.landsInSection(div().id(`empty-${section.id}`).pl(8).py(6).text_size(12).text_color(t.dim), section.id, looseIds, ctx).child('No projects')]);
    return block([head, ...items.map(item => this.projectBlock(t, item, section.id, ctx)), ...loose]);
  }
  // One place in a section's order: a closed project, or a checkout with its worktrees.
  projectBlock(t, item, section, ctx) {
    const key = `project-block:${item.key}`, c = config();
    const rolled = list => ({ count: list.reduce((sum, p) => sum + p.count, 0), top: topStatus(list.map(p => p.top)) });
    const lead = item.group?.[0], hidden = lead && c.folded[lead.row.w.id] && !lead.row.tree;
    const rows = item.closed ? this.closedRows(t, item.closed, ctx, false, section)
      : hidden ? this.projectRows(t, lead, section, ctx, rolled(item.group), item.key)
      : item.group.flatMap(p => this.projectRows(t, p, section, ctx, rolled([p]), item.key));
    return this.block(t, key, key, (held, after) => {
      if (held.kind === 'history') return held.filed && held.project === item.key ? () => this.unfile('filed', held.id) : undefined;
      if (held.kind === 'tab') return held.filed && item.group?.some(p => p.row.w.id === held.space) ? () => this.unfile('filedTabs', held.id) : undefined;
      if (held.kind !== 'project') return undefined;
      if (held.group === item.key) return held.key === item.key ? null : undefined;
      if (ctx.priority && held.section === section) return undefined;
      return () => this.placeProject(held, section, item.key, after, ctx);
    }).children(rows);
  }
  projectRows(t, p, sectionId, ctx, rolled, group) {
    const { w: s, g, tree } = p.row, c = config();
    const folded = c.folded[s.id], key = `project:${s.id}`, hovered = this.hovered === key, depth = tree ? 16 : 0, own = ctx.keyOf(p.row);
    const shared_colors = shared('space.colors') ?? {}, color = t[shared_colors[s.id]] ?? shared_colors[s.id] ?? t.muted;
    const row = this.hoverable(h_flex().id(`project-${s.id}`).relative().h(30).mt(2).pl(4 + depth).pr(8).rounded(7).items_center().text_color(t.foreground).cursor_pointer(), key)
      .when(s.active && folded, el => el.bg(t.selected)).when(!(s.active && folded), el => el.hover(el => el.bg(t.hover)))
      .tooltip(g?.branch ? `${s.name} · ${g.branch}` : s.name)
      .on_mouse_down('right', () => popup({ mode: 'project-menu', project: s.id }))
      .on_mouse_down('left', () => { this.drag = { kind: 'project', key: own, group, space: s.id, section: sectionId, from: `project-block:${group}` }; this.drop = null; })
      .on_click((_e, cx) => {
        run('space.select', { id: s.id });
        if (folded) this.toggle(s.id);
        cx.notify();
      })
      .child(div().id(`fold-${s.id}`).w(20).h(30).flex_none().flex().items_center().justify_center().text_color(t.dim).hover(s => s.text_color(t.foreground))
        .on_mouse_down('left', stop).on_click((_e, cx) => { cx.stop_propagation(); this.toggle(s.id); })
        .child(icon(folded ? 'chevron-right' : 'chevron-down', 11)))
      .child(icon(tree ? 'branch' : 'folder', 15).mr(7).text_color(color))
      .child(div().flex_1().min_w(0).truncate().text_size(13).font_medium().child(s.name));
    const tail = hovered
      ? row.child(this.tools(`options-${s.id}`, 'more', () => popup({ mode: 'project-menu', project: s.id }), 'Project options'))
        .child(this.tools(`new-${s.id}`, 'square-pen', () => popup({ mode: 'new-session', project: s.id, folder: c.folders[s.id] || s.folder }), 'New session'))
      : row.when(Boolean(s.machine), el => el.child(div().flex_none().ml(6).text_size(11).text_color(t.dim).child(s.machine)))
        // The name comes first: the branch gets what a wide sidebar has to spare.
        .when(Boolean(g) && ctx.wide, el => el.child(this.gitTail(g, tree, s.name, t).flex_none().flex_grow(0).max_w(Math.min(128, ctx.width - 200)).ml(6)))
        .when(folded, el => el.child(div().ml(6).child(this.rollup(t, rolled.count, rolled.top))));
    const rows = folded ? [tail] : [tail, ...p.sessions.flatMap(session => this.sessionRows(t, s, session, depth, ctx)), ...this.historyFold(t, p, depth, ctx)];
    if (!tree) return rows;
    // Worktrees reorder among themselves: they follow their checkout everywhere else.
    return [this.block(t, `worktree-block-${s.id}`, `worktree:${s.id}`, (held, after) => {
      if (held.kind !== 'project' || held.group !== group || held.key === group) return undefined;
      if (held.space === s.id) return null;
      if (ctx.priority) return undefined;
      const ids = spaces().map(k => k.id);
      return () => run('space.move', { id: held.space, index: landingIndex(ids, held.space, ids.indexOf(s.id) + (after ? 1 : 0)) });
    }).children(rows)];
  }
  // Who needs what, across every project. A click goes to the next one in that state, folded or not.
  summary(t, tree) {
    return ['blocked', 'done', 'working', 'idle'].filter(st => tree.byStatus[st].length).map(st => {
      const group = tree.byStatus[st];
      return h_flex().id(`count-${st}`).h(22).px(5).gap(4).rounded(5).flex_none().items_center().cursor_pointer().text_size(11.5).text_color(st === 'idle' ? t.dim : t[st] ?? t.dim)
        .hover(el => el.bg(t.hover))
        .tooltip(`${group.length} ${STATUS_WORD[st]}`)
        .on_click((_e, cx) => {
          const at = group.findIndex(e => e.a.focused), { a } = group[(at + 1) % group.length];
          const c = config(), home = tree.sections.find(x => x.tabs.some(k => k.session.tab.id === a.tab)) ?? tree.sections.find(x => x.projects.some(p => p.row.w.tabs.some(tab => tab.id === a.tab)));
          c.folded[a.space] = false;
          if (a.pinned) c.folded.pinned = false;
          else if (home) c.folded[home.section.id] = false;
          save(c);
          this.focus(a, cx);
        })
        .child(this.status(t, { status: st }, true))
        .child(div().child(String(group.length)));
    });
  }
  action(id, text, action, glyph, primary = false) {
    const t = theme();
    return h_flex().id(id).h(30).flex_none().px(8).gap(9).items_center().rounded(7).cursor_pointer()
      .text_color(primary ? t.foreground : t.muted).hover(s => s.bg(t.hover).text_color(t.foreground))
      .on_click(action).child(icon(glyph)).child(div().min_w(0).truncate().child(text));
  }
  // The narrow rail: the numbered project list, then one icon per agent, and the way back out.
  renderRail(t, tree) {
    return v_flex().id('projects-rail').size_full().min_h(0).bg(t.chrome).text_size(13)
      .child(div().flex_1().min_h(0).child(super.render()))
      .when(tree.entries.length > 0, el => el.child(v_flex().id('rail-agents').flex_none().max_h(280).py(4).overflow_y_scrollbar().border_t(1).border_color(t.border)
        .children(tree.entries.map(({ a }, i) => h_flex().id(`rail-${a.address}`).h(26).mx(6).rounded(6).flex_none().justify_center().gap(4).items_center().cursor_pointer()
          .when(a.focused, el => el.bg(t.selected)).hover(s => s.bg(t.hover)).tooltip(`${a.space_name} · ${agentName(a)}`)
          .on_click((_e, cx) => this.focus(a, cx))
          .child(programIcon(a.program, 14, t.foreground) ?? div().text_color(t.muted).child(String(i + 1)))
          .child(h_flex().w(14).flex_none().items_center().justify_center().child(this.status(t, a, true)))))))
      .child(h_flex().h(28).flex_none().items_center().justify_center().child(div().id('rail-expand').size(24).flex().items_center().justify_center().rounded(5).text_color(t.dim).cursor_pointer()
        .hover(s => s.bg(t.hover).text_color(t.foreground)).tooltip('Expand sidebar')
        .on_click(() => { setShared('sidebar.collapsed', false); run('layout.resize', { id: 'sidebar', px: shared('sidebar.width') ?? 268 }); })
        .child(icon('chevron-right', 14))));
  }
  dialogButton(t, id, text, primary, enabled, action) {
    return h_flex().id(id).h(32).px(14).flex_none().items_center().rounded(8)
      .border_1().border_color(primary ? t.solid : t.input).bg(primary ? t.solid : t.raised).text_color(primary ? t.solid_foreground : t.foreground)
      .text_size(12.5).font_medium().when(enabled, el => el.cursor_pointer().hover(s => s.opacity(0.88)).on_click(action)).when(!enabled, el => el.opacity(0.5)).child(text);
  }
  applyPicker(p) {
    const folderOf = this.folderOf(), live = spaces().filter(s => !s.machine).map(s => ({ id: s.id, folder: folderOf(s) }));
    const any = Object.values(this.picks).some(level => Object.keys(level).length);
    save(any ? applyPicks(config(), this.source, this.picks, live) : clearImport(config()));
    run('codexy-projects.refresh');
    closeOverlay(p.overlay);
  }
  // Each tick stands alone; All takes a row and everything under it.
  renderPicker(t, p) {
    const query = this.input.value().trim();
    const root = v_flex().id('import-picker').track_focus(this.handle).on_key_down((e, cx) => this.dialogKey(e, cx, p))
      .h(660).w_full().min_h(0).p(18).bg(t.popover).text_color(t.foreground).text_size(12.8)
      .child(h_flex().flex_none().items_center().child(div().flex_1().text_size(15).font_semibold().child('Import from Codex and Claude')).child(div().text_size(11).text_color(t.dim).child('Esc')))
      // There from the first frame: focus given to an input that isn't drawn yet is lost.
      .child(this.filterBox(t));
    if (!this.picker) return root.child(div().pt(16).text_size(12).text_color(this.pickerError ? t.blocked : t.dim).child(this.pickerError ?? 'Reading Codex and Claude…'));
    const shown = filterPicker(this.picker, query), levels = pickerLevels(shown);
    const isOpen = key => Boolean(query) || this.openRows.has(key);
    const flip = (ids, on) => (_e, cx) => { cx.stop_propagation(); this.picks = setPicked(this.picks, ids, on); cx.notify(); };
    const tick = (id, ids) => {
      const on = allPicked(this.picks, ids);
      return div().id(`tick-${id}`).size(15).flex_none().rounded(4).flex().items_center().justify_center().cursor_pointer()
        .when(on, el => el.bg(t.solid).text_color(t.solid_foreground).child(icon('check', 11))).when(!on, el => el.border_1().border_color(t.input))
        .on_mouse_down('left', stop).on_click(flip(ids, !on));
    };
    const fold = (key, level) => {
      const open = isOpen(key);
      return { open, row: this.hoverable(h_flex().id(`row-${key}`).h(30).flex_none().pl(level * 22).pr(8).gap(7).rounded(7).items_center().cursor_pointer(), key)
        .hover(el => el.bg(t.hover))
        .on_click((_e, cx) => { this.openRows.has(key) ? this.openRows.delete(key) : this.openRows.add(key); cx.notify(); })
        .child(icon(open ? 'chevron-down' : 'chevron-right', 11).text_color(t.dim)) };
    };
    const every = (key, ids) => {
      const on = allPicked(this.picks, ids);
      return div().id(`all-${key}`).flex_none().px(6).h(20).rounded(5).flex().items_center().text_size(11).text_color(t.muted).cursor_pointer()
        .hover(el => el.bg(t.selected).text_color(t.foreground)).on_mouse_down('left', stop).on_click(flip(ids, !on)).child(on ? 'None' : 'All');
    };
    const tally = ids => {
      const list = ids.sessions, on = list.filter(id => this.picks.sessions[id]).length;
      return div().flex_none().text_size(11).text_color(on ? t.foreground : t.dim).child(!list.length ? '' : on ? `${on}/${list.length}` : String(list.length));
    };
    const sessionRow = (s, level, note) => {
      const on = Boolean(this.picks.sessions[s.id]), ids = { sessions: [s.id] };
      return h_flex().id(`pick-${s.id}`).h(28).flex_none().pl(level * 22).pr(8).gap(7).rounded(7).items_center().cursor_pointer().hover(el => el.bg(t.hover))
        .tooltip(`${s.title} · ${s.cwd}`).on_click(flip(ids, !on))
        .child(tick(s.id, ids)).child(div().flex_none().opacity(0.7).child(programIcon(KIND[s.kind], 14, t.foreground)))
        .child(div().flex_1().min_w(0).truncate().text_color(on ? t.foreground : t.muted).child(s.title))
        .when(Boolean(note), el => el.child(div().flex_none().max_w(150).truncate().text_size(11).text_color(t.dim).child(note)))
        .child(div().flex_none().text_size(11).text_color(t.dim).child(duration(Date.now() - s.at)));
    };
    const projectRows = (p, level) => {
      const key = `project:${p.folder}`, ids = pickerIds(p), own = { projects: [p.folder] }, { open, row } = fold(key, level);
      const head = row.tooltip(p.folder).child(tick(key, own)).child(icon('folder', 15).text_color(t.dim)).child(div().flex_1().min_w(0).truncate().child(p.name))
        .when(this.hovered === key && ids.sessions.length > 0, el => el.child(every(key, ids))).child(tally(ids));
      return open ? [head, ...p.sessions.map(s => sessionRow(s, level + 1))] : [head];
    };
    const rows = shown.groups.flatMap(g => {
      const key = `section:${g.section?.id ?? 'none'}`, ids = pickerIds(g), own = { sections: g.section ? [g.section.id] : [] }, { open, row } = fold(key, 0);
      // Closed, this is all that shows what's ticked inside.
      const foldersOn = ids.projects.filter(id => this.picks.projects[id]).length;
      const head = row.mt(4).when(Boolean(g.section), el => el.child(tick(key, own)))
        .child(div().flex_1().min_w(0).truncate().font_medium().text_color(g.section ? t.foreground : t.muted).child(g.section?.name ?? 'No section'))
        .when(this.hovered === key, el => el.child(every(key, ids)))
        .when(foldersOn > 0, el => el.child(div().flex_none().text_size(11).text_color(t.foreground).child(foldersOn === 1 ? '1 project' : `${foldersOn} projects`)))
        .child(tally(ids));
      return open ? [head, ...g.projects.flatMap(p => projectRows(p, 1)), ...g.loose.map(s => sessionRow(s, 1))] : [head];
    });
    const shelfKey = 'section:archived', shelf = { sessions: levels.archived }, archivedFold = fold(shelfKey, 0);
    const archivedHead = archivedFold.row.mt(4).child(icon('archive', 14).text_color(t.dim))
      .child(div().flex_1().min_w(0).truncate().font_medium().text_color(t.muted).child('Archived in Codex'))
      .when(this.hovered === shelfKey, el => el.child(every(shelfKey, shelf))).child(tally(shelf));
    const chip = (name, label, ids) => {
      const list = Object.values(ids)[0], level = Object.keys(ids)[0], on = list.filter(id => this.picks[level][id]).length, all = list.length > 0 && on === list.length;
      return h_flex().id(`chip-${name}`).h(26).px(9).gap(6).flex_none().rounded(7).border_1().border_color(all ? t.accent : t.input).items_center().cursor_pointer()
        .text_size(11.5).text_color(all ? t.foreground : t.muted).hover(el => el.bg(t.hover)).tooltip(all ? 'Untick all listed' : 'Tick all listed')
        .on_click(flip(ids, !all)).child(label).child(div().text_color(t.dim).child(`${on}/${list.length}`));
    };
    const empty = !Object.values(this.picks).some(level => Object.keys(level).length) && !config().imports;
    const note = leftOut(this.source);
    return root
      .child(h_flex().flex_none().pt(10).gap(6).items_center()
        .child(chip('sections', 'Sections', { sections: levels.sections }))
        .child(chip('projects', 'Projects', { projects: levels.projects }))
        .child(chip('sessions', 'Sessions', { sessions: levels.sessions }))
        .child(chip('archived', 'Archived', { sessions: levels.archived })))
      .child(div().flex_none().pt(9).pb(6).text_size(11).text_color(t.dim).child(`A project without its section goes to ${homeName(config())}. A session without its project stays in its section, or ${homeName(config())}.`))
      .child(v_flex().id('picker-list').flex_1().min_h(0).pr(10).overflow_y_scrollbar().mode('always')
        .children(rows).when(levels.archived.length > 0, el => el.child(archivedHead).children(archivedFold.open ? shown.archived.map(s => sessionRow(s, 1, (s.project ?? s.cwd).split('/').pop())) : []))
        .when(!rows.length && !levels.archived.length, el => el.child(div().px(8).py(10).text_size(12).text_color(t.dim).child('Nothing matches.'))))
      .child(h_flex().flex_none().pt(12).gap(8).items_center()
        .child(div().id('picker-left-out').flex_1().min_w(0).truncate().text_size(11).text_color(t.dim).tooltip(note).child(note))
        .child(this.dialogButton(t, 'picker-cancel', 'Cancel', false, true, () => closeOverlay(p.overlay)))
        .child(this.dialogButton(t, 'picker-apply', config().imports ? 'Apply' : 'Import', true, !empty, () => this.applyPicker(p))));
  }
  renderAddProject(t, p) {
    const choices = folderChoices({ known: p.known, open: p.open, beside: this.beside, query: this.input.value() });
    const choose = folder => { closeOverlay(p.overlay); addFolder(folder, p.section, p.links); };
    this.chooseFirst = choices.length ? () => choose(choices[0].folder) : null;
    return v_flex().id('add-project').track_focus(this.handle).on_key_down((e, cx) => this.dialogKey(e, cx, p))
      .h(460).w_full().min_h(0).p(18).bg(t.popover).text_color(t.foreground).text_size(12.8)
      .child(h_flex().flex_none().items_center().child(div().flex_1().text_size(15).font_semibold().child('Add project')).child(div().text_size(11).text_color(t.dim).child('Esc')))
      .child(this.filterBox(t))
      .child(h_flex().id('add-browse').h(32).mt(8).flex_none().px(8).gap(9).rounded(7).items_center().cursor_pointer().text_color(t.foreground).hover(el => el.bg(t.hover))
        .tooltip('Opens the system folder panel')
        .on_click(() => { closeOverlay(p.overlay); const c = config(); c.browsing = p.section; save(c); run('codexy-projects.browse'); })
        .child(icon('folder-plus').text_color(t.muted)).child(div().child('Choose another folder…')))
      .child(div().flex_none().mx(7).my(5).h(1).bg(t.border))
      .child(v_flex().id('add-list').flex_1().min_h(0).pr(10).overflow_y_scrollbar().mode('always')
        .children(choices.map((c, i) => h_flex().id(`add-${c.folder}`).h(32).flex_none().px(8).gap(9).rounded(7).items_center().cursor_pointer().when(i === 0, el => el.bg(t.selected)).hover(el => el.bg(t.hover))
          .tooltip(c.folder).on_click(() => choose(c.folder))
          .child(icon('folder', 15).text_color(c.open ? t.dim : t.muted))
          .child(div().flex_none().max_w(200).truncate().text_color(c.open ? t.muted : t.foreground).child(c.name))
          .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.dim).child(c.parent))
          .when(c.open, el => el.child(div().flex_none().text_size(11).text_color(t.dim).child('Open')))))
        .when(this.reading > 0, el => el.child(div().px(8).py(8).text_size(11.5).text_color(t.dim).child('Reading nearby folders…')))
        .when(!choices.length && !this.reading, el => el.child(div().px(8).py(8).text_size(12).text_color(t.dim).child('No matching folder. Choose another folder above.'))));
  }
  renderPopup(_cx) {
    const p = props(), t = theme(), c = config();
    if (p.mode === 'import') return this.renderPicker(t, p);
    if (p.mode === 'add-project') return this.renderAddProject(t, p);
    this.menuItems = [];
    const done = fn => () => { closeOverlay(p.overlay); fn(); };
    const line = () => div().mx(7).my(4).h(1).bg(t.border);
    const heading = text => div().px(8).pt(4).pb(6).text_size(11).text_color(t.dim).child(text);
    const item = (id, text, action, glyph, checked = false) => {
      const index = this.menuItems.push(action) - 1;
      return h_flex().id(id).h(31).flex_none().px(8).gap(9).items_center().rounded(7).cursor_pointer().text_color(t.foreground)
        .when(index === this.menuAt, el => el.bg(t.selected)).hover(s => s.bg(t.hover))
        .on_mouse_down('left', stop).on_click(action)
        .child(typeof glyph === 'string' ? icon(glyph).text_color(t.muted) : glyph).child(div().flex_1().min_w(0).truncate().child(text))
        .when(checked, el => el.child(icon('check')));
    };
    const root = v_flex().id('projects-popup').track_focus(this.handle).on_key_down((e, cx) => {
      const n = this.menuItems.length;
      if (e.key === 'escape') closeOverlay(p.overlay);
      else if (p.mode === 'section') return;
      else if (n && e.key === 'down') this.menuAt = (this.menuAt + 1) % n;
      else if (n && e.key === 'up') this.menuAt = (this.menuAt + n - 1) % n;
      else if (n && e.key === 'enter') this.menuItems[this.menuAt](e, cx);
      else return;
      cx.stop_propagation(); cx.notify();
    }).w_full().min_h(0).p(5).bg(t.popover).text_color(t.foreground).text_size(12.8);
    if (p.mode === 'new-session') {
      const s = p.project ? spaces().find(s => s.id === p.project) : null;
      const start = (argv, name) => run('tab.new', { ...(s ? { space: s.id } : {}), folder: p.folder, ...(argv ? { argv, name } : {}) });
      root.child(item('new-terminal', 'Terminal', done(() => start()), 'terminal'));
      if (this.agents === null) root.child(div().px(8).py(6).text_size(11.5).text_color(t.dim).child('Checking installed agents…'));
      else {
        const installed = this.agents.filter(a => a.installed);
        if (installed.length) {
          root.child(line()).child(heading('Start an agent'));
          for (const a of installed) root.child(item(`new-agent-${a.key}`, a.name, done(() => start(a.run, a.name)), programIcon(a, 15, t.muted) ?? icon('terminal')));
        } else root.child(div().px(8).py(6).text_size(11.5).text_color(t.dim).child('No agents installed.'));
      }
      return root;
    }
    if (p.mode === 'section') {
      const empty = !this.input.value().trim();
      const button = (id, text, primary, action) => this.dialogButton(t, id, text, primary, !(primary && empty), action);
      return root.p(18)
        .child(h_flex().items_center().child(div().flex_1().text_size(15).font_semibold().child(p.section ? 'Rename section' : 'New section')).child(div().text_size(11).text_color(t.dim).child('Esc')))
        .child(div().pt(16).pb(7).text_size(11.5).text_color(t.dim).child('Name'))
        .child(Input.new(this.input).h(36).px(10).rounded(9).border_1().border_color(t.accent).bg(t.background).text_color(t.foreground))
        .child(h_flex().pt(20).gap(8).justify_end()
          .child(button('section-cancel', 'Cancel', false, () => closeOverlay(p.overlay)))
          .child(button('section-save', 'Save', true, () => this.submitSection())));
    }
    if (p.mode === 'sort') {
      const on = c.sort === 'priority' ? 'priority' : 'manual';
      return root.child(heading('Sort sessions')).children(SORTS.map(s => item(`sort-${s.id}`, s.label, done(() => { const fresh = config(); fresh.sort = s.id; save(fresh); }), s.icon, s.id === on)))
        .child(line()).child(heading('Codex and Claude'))
        .child(item('import-choose', 'Choose what to import…', done(() => run('codexy-projects.import')), 'files'))
        .when(Boolean(c.imports), el => el.child(item('clear-import', 'Remove imported', done(() => run('codexy-projects.clear-import')), 'x')));
    }
    if (p.mode === 'closed-menu') {
      const { folder, name } = p.project;
      root.child(item('open-project', 'Open project', done(() => start(openProject(p.project, config()))), 'folder-plus'));
      if (c.sections.length > 1) {
        root.child(line()).child(heading('Move to section'));
        for (const section of c.sections) root.child(item(`move-${section.id}`, section.name, done(() => {
          const fresh = config(); fresh.places = { ...fresh.places, [folder]: section.id }; fresh.folded[section.id] = false; save(fresh);
        }), 'layers', placeOf(c, folder) === section.id));
      }
      return root.child(line()).child(item('archive-project', `Archive ${name}`, done(() => {
        const fresh = config(); fresh.archived = { ...fresh.archived, projects: { ...fresh.archived?.projects, [folder]: true } }; save(fresh);
      }), 'archive'));
    }
    if (p.mode === 'open-elsewhere') {
      return root.child(div().px(8).pt(4).text_size(12.8).font_medium().child('Open in another app'))
        .child(div().px(8).pt(3).pb(7).text_size(11.5).text_color(t.muted).child('Two apps on one session can split its history. Close it there first if you can.'))
        .child(item('resume-anyway', 'Resume here anyway', done(() => start(p.spec)), 'square-pen'))
        .child(item('resume-cancel', 'Cancel', done(() => {}), 'x'));
    }
    if (p.mode === 'section-menu') {
      root.child(item('rename-section', 'Rename section', done(() => nameDialog({ section: p.section, name: p.name })), 'square-pen'));
      const note = text => div().px(8).pt(2).pb(4).text_size(11).text_color(t.dim).child(text);
      if (c.sections.length < 2) return root.child(note('The last section stays: projects need one.'));
      return root.child(item('remove-section', 'Remove section', done(() => save(removeSection(config(), p.section))), 'x'))
        .child(note(`Its projects go to ${homeName(removeSection(c, p.section))}.`));
    }
    if (p.mode === 'project-menu') {
      const s = spaces().find(s => s.id === p.project);
      if (!s) return root.child(div().px(8).py(6).text_color(t.muted).child('Project is no longer open.'));
      root.child(item('new-session', 'New session', done(() => popup({ mode: 'new-session', project: s.id, folder: c.folders[s.id] || s.folder })), 'plus'))
        .child(item('rename-project', 'Rename project', done(() => run('space.rename', { id: s.id })), 'square-pen'));
      if (this.checkout) root.child(line())
        .child(item('new-worktree', 'New worktree', done(() => worktreeDialog({ space: s.id, action: 'new' })), 'git-branch'))
        .child(item('open-worktree', 'Open worktree', done(() => worktreeDialog({ space: s.id, action: 'open' })), 'git-branch'));
      if (this.checkout === 'linked') root.child(item('remove-worktree', 'Remove worktree', done(() => worktreeDialog({ space: s.id, action: 'remove' })), 'x'));
      if (c.sections.length > 1) {
        root.child(line()).child(heading('Move to section'));
        for (const section of c.sections) root.child(item(`move-${section.id}`, section.name, done(() => {
          const fresh = config(); fresh.membership[s.id] = section.id; fresh.folded[section.id] = false; save(fresh);
        }), 'layers', sectionFor(c, s) === section.id));
      }
      return root.child(line()).child(item('close-project', 'Close project', done(() => run('space.close', { id: s.id })), 'x'));
    }
    return root;
  }
  render(cx) {
    if (props()?.mode === 'navigator') {
      // A popup is as tall as its content; the list inside only scrolls within a height it's given.
      const remote = new Set(spaces().map(s => s.machine).filter(Boolean)).size;
      return v_flex().h(Math.min(440, 45 + spaces().length * 30 + (remote ? (remote + 1) * 26 : 0))).w_full().child(super.render());
    }
    if (props()?.mode) return this.renderPopup(cx);
    const t = theme(), c = config(), all = spaces(), ps = panes(), now = Date.now(), ordered = this.ordered();
    this.adopt(ordered);
    this.syncColors();
    const list = agents();
    this.listed = new Map(list.map(a => [a.address, a.status]));
    this.track(list, now);
    this.hold(list);
    const priority = c.sort === 'priority';
    const tree = withHistory(arrange({ config: c, rows: ordered, agents: list, terminals: terminals(), rank: a => this.rank(a), since: a => this.since(a), priority }),
      { config: c, index: this.index, rows: ordered, folderOf: this.folderOf(), inHerdr: id => Boolean(this.here[id]) });
    setAgentOrder(tree.order);
    const width = sidebarWidth(layout());
    if (width < 160) return this.renderRail(t, tree);
    const homes = this.index ? homesOf(ordered, this.index, this.folderOf()) : new Map();
    const roots = new Map([...homes].map(([root, id]) => [id, root]));
    const keyOf = row => roots.get(row.w.id) ?? row.w.id;
    const items = new Map(tree.sections.map(entry => [entry.section.id, sectionItems(entry, keyOf, priority ? [] : c.order?.projects)]));
    const ctx = { ps, list, now, priority, width, shown: focused()?.agent, wide: width >= 280, keyOf, items };
    const sort = SORTS.find(s => s.id === (priority ? 'priority' : 'manual'));
    const rows = [
      ...(tree.pinned.length ? this.pinnedRows(t, tree, ctx) : []),
      ...tree.sections.flatMap((entry, n) => this.sectionRows(t, entry, n === 0 && !tree.pinned.length, ctx)),
      ...this.archivedRows(t, tree.archived, ctx),
    ];
    return v_flex().id('codexy-projects').size_full().min_w(0).min_h(0).bg(t.chrome).text_size(13)
      // Released outside the list, or carried out of the sidebar: nothing moves.
      .on_hover((on, cx) => { if (!on && this.drag) this.endDrag(cx); })
      .on_mouse_up('left', (_e, cx) => { if (this.drag) this.endDrag(cx); })
      .child(v_flex().flex_none().px(8).pt(4)
        .child(this.action('global-new-session', 'New session', (_e, cx) => {
          const s = all.find(s => s.active);
          if (s) popup({ mode: 'new-session', project: s.id, folder: c.folders[s.id] || s.folder });
          else this.addProject(homeSection(c));
        }, 'square-pen', true))
        .child(this.action('new-section', 'New section', () => nameDialog({}), 'layers'))
        .child(this.action('global-add-project', this.choosingFolder ? 'Choosing folder…' : 'Add project', () => this.addProject(homeSection(c)), 'folder-plus'))
        .child(this.action('project-navigator', 'Machines & worktrees', () => openOverlay({ mod: 'codexy-projects', props: { mode: 'navigator' }, kind: 'popup', width: 420, height: 480 }), 'server'))
        .child(this.action('schedules', 'Schedules', () => run('mod.open', { name: 'codexy-schedules' }), 'clock').child(div().flex_1()).child(div().text_size(12).text_color(shared('codexy-schedules.summary')?.attention ? t.blocked : t.dim).child(String(shared('codexy-schedules.summary')?.count ?? ''))))
        .child(this.action('import-sessions', 'Import Codex & Claude', () => importDialog(), 'files')))
      .child(h_flex().flex_none().h(30).mt(8).pl(11).pr(8).gap(2).items_center().border_t(1).border_color(t.border)
        .children(this.summary(t, tree))
        .child(div().flex_1())
        .child(this.tools('sort-sessions', sort.icon, () => popup({ mode: 'sort' }), `Sort and import · ${sort.label}`)))
      .child(v_flex().id('project-list').flex_1().min_h(0).overflow_y_scrollbar().px(8).pb(16)
        .on_mouse_up('left', (_e, cx) => { if (this.drag) this.endDrag(cx, this.drop?.commit); })
        .children(rows)
        .when(list.length === 0, el => el.child(div().px(8).pt(12).text_size(12).text_color(t.dim).child('Agents appear under their session once they report a status. Older versions and agents inside tmux may not.'))));
  }
}
