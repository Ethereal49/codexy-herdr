import SectionTabs from './tabs.js';
import Inbox from './inbox.js';
import { renderHome, homeTab, onHome, leaveHome, toggleHome, recordPulse, deskPage, openInbox } from './home.js';
import ProjectSupport from './support.js';
import { div, svg, image } from 'gpui-kit';
import { v_flex, h_flex, InputState, Input, TextareaState, Textarea, ScrollHandle } from 'gpui-base';
import { spaces, machines, panes, agents, terminals, knownAgents, focused, setAgentOrder, exec, hc, readTextFile, appHome, home, theme, run, shared, setShared, props, openOverlay, closeOverlay, pickFolder, notify, layout, settings, nextCommand } from 'herdr';
import {
  clearImport, leftOut, pickerGroups, filterPicker, pickerIds, pickerLevels, allPicked,
  setPicked, currentPicks, applyPicks, folderChoices,
} from './dialogs/selection.mjs';
import {
  RANK, sessionLead, defaults, homeSection, moved, remembered, landingIndex,
  spaceIndex, sectionFor, projectSection, removeSection, projectFolder, sessionName, agentName,
  kidStatus, subTree, topStatus, duration, canon, rootOf, placeOf,
} from './model.mjs';
import { KEY } from './profile.mjs';
import { projectsOf, homesOf, keepClosed, withHistory } from './sessions/history.mjs';
import { agentKind, resolveSessions, resumeFlag, terminalKind, threadTitle } from './sessions/identity.mjs';
import {
  managedId, conversationSlot, conversationArgs, reporting, idleCandidate, emptyPrompt, openProject,
  openSession,
} from './sessions/launch.mjs';
import { HISTORY_FIRST, projectFeed, looseItems, sectionItems, arrange, activityGroups } from './sidebar/tree.mjs';

const icon = (name, size = 14) => svg(['activity', 'inbox', 'more', 'sort', 'unarchive'].includes(name) ? `mods/codexy-projects/${name}.svg` : `mods/workspace-chrome/${name}.svg`).size(size).flex_none();
const programIcon = (p, size, color) => !p?.icon ? null : p.tint ? svg(p.icon).size(size).flex_none().text_color(color) : image(p.icon).size(size).flex_none();
const HERE = 'Open in Herdr', ELSEWHERE = 'Open in another app';
function sessionIcon(t, pic, presence) {
  if (!presence) return pic;
  return h_flex().relative().flex_none().tooltip(presence).accessibility_label(presence).child(pic)
    .child(h_flex().absolute().right(-3).bottom(-3).size(9).rounded(5).border_1().border_color(t.chrome)
      .bg(t.ansi2).items_center().justify_center()
      .when(presence === ELSEWHERE, dot => dot.child(div().size(4).rounded(2).bg(t.chrome))));
}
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
const KIND = { agy: { key: 'antigravity', name: 'AGY', icon: 'icons/antigravity.svg' }, codex: { name: 'Codex', icon: 'icons/codex.svg' }, claude: { name: 'Claude Code', icon: 'icons/claude.svg' }, pi: { name: 'Pi', icon: 'icons/pi.svg', tint: true } };
const isAgy = a => a.app === 'antigravity' || a.program?.key === 'antigravity';
const INDEX_EVERY = 300000;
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

// Keep reads of local agent stores off the UI thread.
async function readIndex(...args) {
  const r = await exec('python3', ['-I', `${appHome()}/mods/codexy-projects/importer.py`, ...args]);
  if (r.code !== 0) throw new Error(r.stderr.trim().split('\n').pop() || `importer exited ${r.code}`);
  return JSON.parse(r.stdout);
}
async function terminalDetail(address) {
  const result = await hc(['get', address, '--json']);
  if (result.code) throw new Error('Terminal unavailable');
  const out = JSON.parse(result.stdout);
  return out.terminal ?? out;
}
async function localDetails(force) {
  const shown = new Set(panes().map(p => p.terminal));
  const local = terminals().filter(k => k.state === 'live' && !k.address.includes('/') && shown.has(k.address));
  const missing = new Map();
  const details = await Promise.all(local.map(async k => {
    if (k.address !== force && k.pid && k.foreground?.pid && Array.isArray(k.foreground.argv)) return k;
    try { return await terminalDetail(k.address); }
    catch {
      if (terminals().some(t => t.address === k.address && t.state === 'live')) missing.set(k.address,k);
    }
  }));
  return { details: details.filter(Boolean), missing };
}
const bindingsKey = KEY + '.bindings';
const sessionOptions = index => ({ links:index?.links, previous:shared(bindingsKey) ?? {} });
async function currentTarget(address, id) {
  const index = await readIndex('resolve');
  const { details, missing } = await localDetails(address);
  if (missing.size || resolveSessions(index.running, details, index.sessions, sessionOptions(index)).here[id] !== address) return null;
  return details.find(k => k.address === address);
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
  for (const [name, args] of spec.commands) {
    if (args.argv) SectionTabs.launch(name, args);
    else run(name, args);
  }
}

export default class ProjectsSidebar extends ProjectSupport {
  init(_props, cx) {
    const mode = props()?.mode;
    if (!mode || mode === 'navigator') super.init(_props, cx);
    this.handle = cx.focus_handle();
    if (mode === 'home-tab') return;
    if (mode === 'brand') {
      cx.spawn(async cx => {
        for (;;) {
          const command = await nextCommand();
          if (command === 'back' || command === 'forward') {
            this.navigate(command === 'back' ? -1 : 1);
            cx.notify();
          }
        }
      });
      return;
    }
    if (mode === 'pr-inbox') { this.inbox = new Inbox(props().links, this.handle); return; }
    if (mode === 'section-tabs' || mode === 'tab-list') {
      this.tabs = new SectionTabs();
      this.agyTitles = {};
      return;
    }
    if (mode === 'home') {
      this.pulseScroll = ScrollHandle.new();
      this.search = InputState.new({placeholder:'Search agents or projects'});
      this.search.on('change', (_e,cx) => { this.pulseScroll.scroll_to_item(0); cx.notify(); });
      this.search.on('submit', (_e,cx) => this.openFirst?.(cx));
      this.minutes = 15;
      this.bodyWidth = 960;
      this.filter = 'all';
      this.agyTitles = {};
      this.toolCache = new Map();
      cx.timer.every(1000, cx => {
        if (!onHome()) return this.toolCache.clear();
        this.pollTools(cx);
        cx.notify();
      });
      return;
    }
    this.choosingFolder = false;
    this.menuAt = 0;
    this.menuItems = [];
    if (mode === 'preview') return this.initPreview(props(), cx);
    if (mode === 'conversation') return this.initConversation(props(), cx);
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
      this.agyTitles = {};
      this.here = {};
      this.sessionOf = {};
      this.asked = {};
      this.resting = new Map();
      this.shownHistory = {};
      this.refreshIndex(cx);
      cx.timer.every(30000, cx => { cx.notify(); this.pollSessions(cx); this.idleSweep(cx); });
      cx.timer.every(5000, cx => this.syncSessions(cx));
      cx.timer.every(60000, cx => this.refreshIfDue(cx));
      cx.spawn(async cx => {
        for (;;) {
          const command = await nextCommand();
          if (command === 'home') toggleHome();
          else if (command.startsWith('pr-thread-')) this.openThread(command.slice(10), cx);
          else if (command === 'add-project') this.addProject(homeSection(config()));
          else if (command === 'restore') {
            const name = SectionTabs.restoreLast(config(), this.sessionPanes());
            notify({title:name ? 'Restored to tab bar' : 'No hidden tabs to restore',body:name ?? ''});
          }
          else if (command === 'unread') this.markCurrent();
          else if (command.startsWith('preview-past-')) {
            const past = this.index?.sessions.find(s => s.id === command.slice(13));
            if (past) this.preview({title:past.title,past});
          }
          else if (command.startsWith('preview-address-')) {
            const address = command.slice(16), agent = agents().find(a=>a.address===address);
            if (agent) this.preview({address,title:agentName(agent)});
          }
          else if (command.startsWith('preview-')) this.previewTab(command.slice(8));
          else if (command === 'sidebar') this.toggleSidebar();
          else if (command === 'activity') this.toggleActivity();
          else if (command === 'new-section') nameDialog({});
          else if (command === 'import') importDialog();
          else if (command === 'clear-import') this.clearAll();
          else if (command.startsWith('close-session-')) this.refreshIndex(cx, command.slice(14));
          else if (command === 'refresh') this.refreshIndex(cx);
          else if (command === 'browse') this.browse(cx);
          cx.notify();
        }
      });
    }
    if (mode === 'import') {
      this.filterInput('Search by title, project, Codex, Claude, AGY or Pi', cx);
      this.picks = currentPicks(config());
      this.openRows = new Set();
      cx.spawn(async cx => {
        try { this.source = await readIndex(); this.picker = pickerGroups(this.source); this.input.focus(); }
        catch (e) { this.pickerError = `Could not read Codex, Claude, AGY and Pi: ${e}`; }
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
  // AGY doesn't set a terminal title. Look up only local foreground processes, never by project.
  syncAgy(list, now, cx) {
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
  attachedProgram(pane) {
    const id = this.sessionOf[pane?.terminal];
    return id && KIND[this.index?.sessions.find(s => s.id === id)?.kind];
  }
  pollTools(cx) {
    if (this.polling || !this.toolSources) return;
    const now = Date.now(), due = [];
    for (const a of this.toolSources) {
      const cached = this.toolCache.get(a.address);
      const old = cached?.source === a.source ? cached : undefined;
      const refresh = !old || old.key !== a.key || now >= old.recheck;
      if (refresh || (a.working && old.sid)) due.push({ ...a, old, refresh });
    }
    if (!due.length) return;
    this.polling = true;
    cx.spawn(async cx => {
      try {
        const jobs = {};
        await Promise.all(due.map(async a => {
          const job = jobs[a.address] = { kind:a.kind, stamp:a.old?.stamp };
          if (!a.refresh) { job.sid = a.old.sid; return; }
          const d = await terminalDetail(a.address).catch(() => null);
          if (!d || d.created_ms !== a.created) return;
          const fg = d.foreground ?? d, argv = fg.argv ?? [];
          const flag = resumeFlag[a.kind];
          const at = argv.indexOf(flag);
          const args = at < 0 ? [] : argv.slice(at+1);
          const id = args.find(s => /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(s))
            ?? (a.kind === 'pi' && args[0]?.match(/_([a-f0-9-]{36})\.jsonl$/)?.[1]);
          job.sid = a.sid || id || (a.kind === 'codex' && d.labels?.['codex.thread']) || undefined;
          job.pid = fg.pid;
        }));
        const r = await exec('python3', ['-I', appHome()+'/mods/codexy-projects/tool_feed.py', JSON.stringify(jobs)], { timeout:5000 });
        if (r.code !== 0) throw new Error('Tool feed unavailable');
        const result = JSON.parse(r.stdout);
        for (const a of due) {
          const entry = result[a.address] ?? a.old;
          const recheck = a.refresh ? now + (a.working ? 15000 : 60000) : a.old.recheck;
          this.toolCache.set(a.address, { ...entry, source:a.source, key:a.key, recheck });
        }
      } catch {
        this.toolCache.clear();
      } finally {
        this.polling = false;
      }
    });
  }
  // Who has each session open: any process, and which of those are terminals here.
  async readRunning(running, poll = true, index) {
    const prior = this.index;
    running ??= await readIndex('running');
    const [{ details, missing }, states] = await Promise.all([localDetails(), poll ? this.readStates() : this.states]);
    if (index ? index.at < this.index?.at : prior !== this.index) return;
    if (index) this.setIndex(index);
    this.running = running;
    this.states = states;
    const options = sessionOptions(this.index);
    // A failed hc get need not erase the matching generation in the app snapshot.
    for (const k of missing.values()) if (k.pid && k.created_ms) details.push(k);
    const { here, bindings } = resolveSessions(running, details, this.index?.sessions ?? [], options);
    this.here = here;
    this.sessionOf = Object.fromEntries(Object.entries(this.here).map(([id, address]) => [address, id]));
    this.checkedSessions = new Map(details.map(k => [k.address,k.pid]));
    if (JSON.stringify(bindings) !== JSON.stringify(options.previous)) setShared(bindingsKey, bindings);
    return missing;
  }
  // A session change need not change the PID. Ignore title spinner frames.
  syncSessions(cx) {
    const signature = terminals().filter(k => k.state === 'live' && !k.address.includes('/') && terminalKind(k))
      .map(k => [k.address,k.pid,k.foreground?.pid,terminalKind(k),threadTitle(k.title),k.turn]);
    const key = JSON.stringify(signature);
    if (key === this.sessionKey || this.refreshingSessions) return;
    this.sessionKey = key;
    this.refreshIndex(cx);
  }
  // A restored shell retains its launch label and automatic tab name. Change
  // only the displayed title; a name the user assigned still wins.
  sessionPanes(ps = panes(), terms = terminals(), c = config()) {
    const ids = this.sessionOf;
    if (!ids) {
      const titles = shared(KEY+'.linkedTitles') ?? {};
      return ps.map(p => titles[p.terminal] ? { ...p, linkedTitle:titles[p.terminal] } : p);
    }
    const changed = terms.filter(k => ids[k.address] && k.labels?.[KEY] && ids[k.address] !== k.labels[KEY]);
    if (!changed.length) return ps;
    const tabs = spaces().flatMap(w => w.tabs);
    const title = id => c.kept?.[id]?.name ?? this.index?.sessions.find(s => s.id === id)?.title;
    return ps.map(p => {
      const k = changed.find(k => k.address === p.terminal);
      if (!k) return p;
      const tab = tabs.find(t => t.id === p.tab);
      if (!tab?.named || tab.panes > 1 || tab.name !== title(k.labels[KEY])?.slice(0,60)) return p;
      return { ...p, linkedTitle:title(ids[p.terminal]) };
    });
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
  // A lock or native Pi owner can change without a new title or turn.
  pollSessions(cx) {
    if (this.refreshingSessions || !Object.keys(this.sessionOf).length) return;
    cx.spawn(async cx => {
      try { await this.readRunning(); cx.notify(); }
      catch (e) { console.log(`codexy-projects: sessions not refreshed: ${e}`); }
    });
  }
  // The dialog reads for itself; this keeps what the tree draws from, and which agent is which session.
  refreshIndex(cx, closing) {
    const target = () => panes().filter(p => p.tab === closing).map(p => p.pane + ':' + p.terminal).sort().join(',');
    const before = closing && target();
    this.indexedAt = Date.now();
    cx.spawn(async cx => {
      this.refreshingSessions = (this.refreshingSessions ?? 0) + 1;
      let missing;
      try {
        const index = closing ? await readIndex('resolve') : await readIndex();
        missing = await this.readRunning(index.running, !closing, index);
        if (this.index === index) {
          // A background window can skip the frame between indexing and native close.
          this.trackTabs(config(), this.sessionPanes());
          cx.notify();
        }
      }
      catch (e) { console.log(`codexy-projects: index not refreshed: ${e}`); }
      finally { this.refreshingSessions--; }
      if (!before || before !== target()) return;
      const mine = new Set(panes().filter(p => p.tab === closing).map(p => p.terminal));
      const uncertain = !missing || terminals().some(k => mine.has(k.address) &&
        (missing.has(k.address) || ((k.reported || k.turn > 0) && terminalKind(k) && !this.sessionOf[k.address])));
      if (uncertain) {
        openOverlay({ mod:'confirm', kind:'dialog', width:420, height:175, props:{
          title:'Close without a sidebar entry?',
          detail:'Herdr could not match a session to its history. It may disappear from the sidebar. Cancel to keep the tab open.',
          command:{name:'tab.close',args:{id:closing}},
        } });
      } else run('tab.close', { id:closing });
    });
  }
  // An agent that just started isn't in the index yet, and can't be archived until it is.
  // Some never will be (automations aren't listed): a few tries each, then the slow refresh.
  refreshIfDue(cx) {
    const unknown = agents().filter(a => Object.values(KIND).some(k => k.icon === a.program?.icon) && !this.sessionOf[a.address]
      && (this.asked[a.address] = (this.asked[a.address] ?? 0) + 1) <= 3);
    if (unknown.length || Date.now() - this.indexedAt > INDEX_EVERY) this.refreshIndex(cx);
  }
  // A close request can be cancelled. Save only when the native tab actually leaves.
  trackTabs(c, ps, rows = this.ordered()) {
    if (!this.index || !machines().some(m => !m.name && m.layout === 'ready')) return;
    const next = new Map(), present = new Set();
    for (const w of spaces()) {
      if (w.machine) continue;
      const row = rows.find(r => r.w.id === w.id) ?? {w};
      for (const tab of w.tabs) {
        present.add(tab.id);
        const prior = this.trackedTabs?.get(tab.id);
        const mine = ps.filter(p => p.tab === tab.id && p.terminal && !p.terminal.includes('/'));
        const ids = mine.map(p => this.sessionOf[p.terminal]).filter(Boolean);
        if (!ids.length) {
          // The pane can leave one frame before its tab.
          if (!mine.length && prior) next.set(tab.id, prior);
          continue;
        }
        const selected = prior?.selected ?? new Set();
        for (const id of ids) if (c.picks?.sessions?.[id]) selected.add(id);
        const name = tab.named && mine.length === 1 && !mine[0].linkedTitle && tab.name !== mine[0].program?.name ? tab.name : null;
        next.set(tab.id, {tab:tab.id, space:w.id, folder:c.folders[w.id] || w.folder || mine[0].cwd,
          section:projectSection(c,row,rows), ids, selected, name, at:tab.changed_at});
      }
    }
    let changed = false;
    for (const [tab, prior] of this.trackedTabs ?? []) {
      if (present.has(tab)) continue;
      const ids = prior.ids.filter(id => !ps.some(p => p.terminal === this.here[id]) && (!prior.selected.has(id) || c.picks?.sessions?.[id]));
      if (ids.length && keepClosed(c, this.index, { ...prior, ids })) changed = true;
    }
    this.trackedTabs = next;
    if (changed) save(c);
  }
  clearAll() {
    save(clearImport(config()));
    this.shownHistory = {};
  }
  // Local archive only; the source session is unchanged.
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
  openThread(id, cx) {
    if (!/^[0-9a-f-]{36}$/.test(id)) return;
    const session = this.index?.sessions.find(s => s.kind === 'codex' && s.id === id);
    const pane = panes().find(p => p.terminal && p.terminal === this.here[id]);
    if (pane) this.focus(pane, cx);
    else if (session) this.resume(session);
    else notify({title:'Session not found', body:'Import the linked Codex session first.', level:'error'});
  }
  resume(s) {
    const c = config();
    const spec = openSession(s, { config:c, index:this.index, homes:homesOf(this.ordered(), this.index, this.folderOf(), c) });
    openOverlay({ mod: 'codexy-projects', kind: 'dialog', modal: true, width: 760, height: 600,
      props: { mode: 'conversation', session: s, spec } });
  }
  initConversation(p, cx) {
    const s = p.session;
    this.scroll = ScrollHandle.new();
    this.input = TextareaState.new({ placeholder: 'Message ' + KIND[s.kind].name + '…', rows: 2 });
    this.input.set_auto_grow(2, 5);
    this.input.on('change', (_e, cx) => { this.queued = false; cx.notify(); });
    this.input.on('submit', (e, cx) => { if (!e.shift) this.submitTurn(p, cx); });
    this.input.focus();
    cx.spawn(async cx => {
      try { this.messages = await readIndex('preview', s.kind, s.id); }
      catch { this.messages = []; }
      this.scroll.scroll_to_item(this.messages.length);
      cx.notify();
    });
    this.connect(p, cx);
  }
  connect(p, cx) {
    if (this.connecting) return;
    const s = p.session;
    this.connecting = true;
    this.warning = null;
    this.outside = false;
    this.target = null;
    this.owner = null;
    cx.spawn(async cx => {
      try {
        const [index, { details, missing }] = await Promise.all([readIndex('resolve'), localDetails()]);
        const matches = resolveSessions(index.running, details, index.sessions, sessionOptions(index));
        const here = matches.here[s.id];
        if (here) {
          this.target = here;
          run('codexy-projects.refresh');
          if (!this.input.value()) this.showTerminal(p);
          else this.warning = 'Already open. Continue in the terminal.';
        } else if (matches.ambiguous.has(s.id)) {
          this.warning = 'Multiple terminals match this conversation. Select it in the sidebar.';
        } else if (missing.size) {
          this.warning = 'Some terminals could not be checked. Retry before starting a new session.';
        } else if (!index.sessions.some(row => row.id === s.id && row.kind === s.kind)) {
          this.warning = 'Session not found. Refresh the session list.';
        } else if (index.running[s.id]) {
          this.outside = true;
          this.warning = 'Open in another app. Close it there before continuing.';
        } else {
          const dest = p.spec.commands.at(-1)[1];
          const { space, tab, slot } = conversationSlot(s.id, dest.space, terminals(), spaces());
          // A background tab is adopted by Herdr. No shell, no prompt in the launch arguments.
          cx.notify();
          const result = await hc(conversationArgs(s, space, tab, slot));
          if (result.code !== 0) throw new Error('Could not start session');
          const { address } = JSON.parse(result.stdout);
          this.target = address;
          const c = config();
          if (p.spec.adding) c.membership[space] = p.spec.adding[s.cwd];
          if (c.archived?.sessions?.[s.id]) delete c.archived.sessions[s.id];
          save(c);
          let named = false;
          for (let n = 0; n < 120; n++) {
            const term = terminals().find(t => t.address === address);
            const attached = term && managedId(term) === s.id && panes().find(k => k.terminal === address);
            if (attached) {
              if (!named) {
                named = true;
                SectionTabs.open(attached.tab);
                run('tab.rename', { id: tab, name: s.title.slice(0, 60) });
                if (!dest.space) run('space.rename', { id: space, name: dest.name });
              }
              if (reporting(term) && term.status && (term.status !== 'working' || term.turn)) {
                this.owner = term.pid;
                break;
              }
            }
            await cx.sleep(250);
          }
          if (!this.owner) this.warning = named ? 'Check startup in the terminal.' : 'Could not open the terminal.';
        }
      } catch {
        this.warning = 'Could not verify or start this session. Check the folder and CLI.';
      }
      this.connecting = false;
      const queued = this.queued;
      this.queued = false;
      if (queued && this.owner) this.submitTurn(p, cx);
      cx.notify();
    });
  }
  showTerminal(p) {
    const pane = this.target && panes().find(k => k.terminal === this.target);
    if (!pane) return;
    SectionTabs.open(pane.tab);
    closeOverlay(p.overlay);
    leaveHome();
    run('pane.focus', { terminal: this.target });
  }
  submitTurn(p, cx) {
    const draft = this.input.value();
    if (this.sending || !draft.trim()) return;
    if (this.connecting) { this.queued = true; cx.notify(); return; }
    if (!this.owner || this.warning) return;
    this.sending = true;
    cx.spawn(async cx => {
      try {
        const k = await currentTarget(this.target, p.session.id);
        if (!k || k.pid !== this.owner || managedId(k) !== p.session.id || !reporting(k) || k.status?.state !== 'idle') {
          this.warning = 'Not sent. Check the terminal first.';
        } else if (draft === this.input.value()) {
          cx.notify();
          const result = await hc(['send', '--json', '--if', 'idle', this.target, '--', draft]);
          if (result.code !== 0 || !JSON.parse(result.stdout).started) throw new Error('Unconfirmed');
          if (draft === this.input.value()) this.showTerminal(p);
          else this.warning = 'Sent. Your edits are still here.';
        }
      } catch {
        this.warning = 'Delivery unconfirmed. Check the terminal before resending.';
      }
      this.sending = false;
      cx.notify();
    });
  }
  renderConversation(t, p) {
    const { session: s } = p, kind = KIND[s.kind];
    const target = this.target && panes().some(k => k.terminal === this.target);
    const ready = target && this.owner && terminals().some(k => k.address === this.target && k.status === 'idle');
    const note = this.warning ?? (this.queued ? 'Will send when ready' : this.connecting ? 'Connecting…'
      : ready ? 'Ready' : target ? 'Continue in the terminal' : 'Session closed');
    const submit = this.queued ? (_e, cx) => { this.queued = false; cx.notify(); } : (_e, cx) => this.submitTurn(p, cx);
    const canSend = !this.warning && !this.sending && (this.connecting || ready) && this.input.value().trim();
    return v_flex().id('conversation').size_full().p(20).gap(14).bg(t.popover).text_color(t.foreground).text_size(13)
      .child(h_flex().flex_none().items_center().gap(9)
        .child(programIcon(kind, 18, t.foreground))
        .child(div().flex_1().min_w(0).truncate().text_size(15).font_semibold().tooltip(s.title).child(s.title))
        .child(div().flex_none().text_color(t.muted).text_size(12).child(kind.name))
        .child(this.tools('close-chat', 'x', () => closeOverlay(p.overlay), 'Close (Esc)')))
      .child(v_flex().id('turns').flex_1().min_h(0).border_t(1).border_color(t.border).pt(8).pr(10).overflow_y_scrollbar().track_scroll(this.scroll)
        .when(!this.messages?.length, el => el.child(div().py(18).text_color(t.muted).child(!this.messages ? 'Loading messages…' : 'No local preview. Open the terminal for the full conversation.')))
        .children((this.messages ?? []).map(({ role, text }) => v_flex().flex_none().gap(5).py(10).px(12).my(4).rounded(10)
          .when(role === 'user', el => el.ml(60).bg(t.raised))
          .child(div().text_size(11.5).font_medium().text_color(t.muted).child(role === 'user' ? 'You' : role === 'preview' ? 'AGY preview' : kind.name))
          .child(div().w_full().text_size(13.5).line_height('21px').child(text))))
        .child(div().h(1).flex_none()))
      .child(v_flex().flex_none().rounded(12).border_1().border_color(t.input).bg(t.background).p(10).gap(8)
        .child(Textarea.new(this.input).w_full().text_color(t.foreground).bg(t.background))
        .child(h_flex().items_center().gap(8)
          .child(div().flex_1().min_w(0).text_size(12).text_color(this.warning ? t.blocked : t.muted).child(note))
          .when(this.outside, el => el.child(this.dialogButton(t, 'another-app', 'Options', false, true, () => popup({mode:'open-elsewhere', spec:p.spec, source:p.overlay}))))
          .when(!target && !this.connecting, el => el.child(this.dialogButton(t, 'retry', 'Retry', false, true, (_e, cx) => this.connect(p, cx))))
          .when(target, el => el.child(this.dialogButton(t, 'terminal', this.input.value() ? 'Copy & open terminal' : 'Open terminal', false, !this.sending, (_e, cx) => {
            if (this.input.value()) cx.write_to_clipboard(this.input.value());
            this.showTerminal(p);
          })))
          .child(this.dialogButton(t, 'send', this.queued ? 'Cancel' : this.sending ? 'Sending…' : 'Send', true, Boolean(canSend), submit))));
  }
  // Only dedicated resume processes, never the shell behind a user-created tab.
  idleSweep(cx, now = Date.now()) {
    const terms = terminals(), list = agents(), current = focused();
    for (const [address] of this.resting) if (!terms.some(k => k.address === address)) this.resting.delete(address);
    for (const k of terms) {
      const a = list.find(a => a.address === k.address), id = managedId(k);
      if (!id) continue;
      if (this.sessionOf[k.address] !== id || !idleCandidate(k, a, terms, current) || !config().picks?.sessions?.[id] || this.index?.sessions.find(s => s.id === id)?.pinned) {
        this.resting.delete(k.address);
        continue;
      }
      const last = this.resting.get(k.address);
      if (!last || last.turn !== k.turn || last.pid !== k.pid || last.since !== a.since) {
        this.resting.set(k.address, { turn: k.turn, since: a.since, pid:k.pid, at:now });
        continue;
      }
      if (now - last.at < 30 * 60000) continue;
      this.resting.delete(k.address);
      cx.spawn(async cx => {
        try {
          const live = await currentTarget(k.address, id);
          if (!live) return;
          const out = await hc(['read', k.address, '--json']);
          if (out.code !== 0) return;
          const screen = JSON.parse(out.stdout);
          if (!screen.complete || !emptyPrompt(screen.text)) return;
          const all = terminals();
          const term = all.find(t => t.address === k.address), agent = agents().find(t => t.address === k.address);
          if (!live.rm || live.pid !== k.pid || live.foreground?.pid !== k.pid || live.turn !== k.turn || managedId(live) !== id || !reporting(live) || live.status?.state !== 'idle'
              || !term || !idleCandidate(term, agent, all, focused()) || agent.since !== last.since || agent.pane !== a.pane) return;
          // End only our --rm process. Closing the last pane would prompt to close the entire space.
          await hc(['kill', k.address, '--json']);
          this.indexedAt = 0;
        } catch { /* Unconfirmed idle sessions stay open. */ }
      });
    }
  }
  // New projects get their section when they appear: the space comes after the command returns.
  // While a project is open its membership decides; its place remembers that after it closes.
  adopt(rows) {
    const c = config(), waiting = Object.entries(c.adding ?? {});
    let changed = false;
    if (this.index && c.places) {
      const roots = projectsOf(this.index,c).map(p => p.folder), folderOf = this.folderOf();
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
    const c = config(); c.folded[key] = !c.folded[key];
    if (c.folded[key]) delete this.shownHistory['history:' + key];
    save(c);
  }
  toggleActivity() {
    const c = config();
    const collapsed = sidebarWidth(layout()) < 160;
    if (collapsed) this.expandSidebar();
    if (!collapsed && c.activity) delete c.activity;
    else c.activity = true;
    this.hovered = this.drag = this.drop = null;
    save(c);
  }
  // For rows that start closed: projects without a space, and histories.
  toggleOpened(key) {
    const c = config(); c.opened = { ...c.opened, [key]: !c.opened?.[key] };
    if (!c.opened[key]) delete this.shownHistory[key];
    save(c);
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
      if (this.drag?.active) return;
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
    if (a.status !== 'done') return div().w(0);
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
  mark(key, on) {
    if (!key) return;
    const c = config();
    if (Boolean(c.unread?.[key]) === on) return;
    c.unread ??= {};
    if (on) c.unread[key] = true;
    else delete c.unread[key];
    save(c);
  }
  markCurrent() {
    const f = focused(), address = panes().find(p => p.pane === f?.pane)?.terminal ?? f?.agent;
    if (!address || deskPage() !== 'work-body') return;
    const key = this.sessionOf[address] ?? address, on = !config().unread?.[key];
    this.mark(key, on);
    notify({ title: on ? 'Marked unread · Activity → Priority' : 'Marked read' });
  }
  previewTab(id) {
    const tab = spaces().flatMap(s => s.tabs).find(tab => tab.id === id), ps = this.sessionPanes();
    if (tab) this.preview({ title:sessionName(tab, ps), address:sessionLead(tab, ps)?.terminal });
  }
  preview({ title, address, past }) {
    const size = globalThis.window.viewport_size(), width = Math.min(440, size.width-28);
    const height = Math.min(640, size.height-110), session = past ?? (address && this.sessionOf?.[address] ?
      this.index?.sessions.find(s => s.id === this.sessionOf[address]) : null);
    openOverlay({ mod:'codexy-projects', kind:'popup', width, height, at:{ x:size.width-width-14, y:55 },
      props:{ mode:'preview', title, address, height, ...(session ? { session:{id:session.id,kind:session.kind} } : {}) } });
  }
  initPreview(p, cx) {
    this.handle.focus();
    this.scroll = ScrollHandle.new();
    cx.spawn(async cx => {
      try {
        const s = p.session;
        let messages = s ? await readIndex('preview', s.kind, s.id).catch(() => []) : [];
        if (!messages.length && p.address) {
          const out = await hc(['read', p.address, '--lines', '30']);
          if (!out.code && out.stdout.trim()) messages = [{role:'terminal', text:out.stdout.trimEnd().slice(-12000)}];
        }
        this.messages = messages.slice(-6);
      } catch { this.messages = []; }
      this.scroll.scroll_to_item(Math.max(0,this.messages.length-1));
      cx.notify();
    });
  }
  renderPreview(t, p) {
    const a = agents().find(a => a.address === p.address);
    const target = onHome() && p.address && panes().find(pane => pane.terminal === p.address);
    const close = () => closeOverlay(p.overlay);
    return v_flex().id('side-preview').h(p.height).w_full().p(16).gap(12).bg(t.popover).text_color(t.foreground)
      .track_focus(this.handle).on_key_down((e,cx) => {if(e.key==='escape'){cx.stop_propagation();close();}})
      .child(h_flex().items_center().gap(8).flex_none()
        .child(icon('panel-right',16).text_color(t.muted))
        .child(div().flex_1().truncate().text_size(14).font_semibold().child(p.title))
        .when(a,el=>el.child(this.status(t,a)))
        .child(this.tools('preview-close','x',close,'Close preview   Esc')))
      .child(v_flex().id('preview-turns').flex_1().min_h(0).pr(8).overflow_y_scrollbar().track_scroll(this.scroll)
        .when(!this.messages?.length,el=>el.child(div().text_size(13).text_color(t.muted)
          .child(this.messages?'No recent output available.':'Reading recent messages…')))
        .children((this.messages ?? []).map(m=>v_flex().flex_none().gap(7).py(12).border_t(1).border_color(t.border)
          .child(div().text_size(12).font_medium().text_color(t.accent).child(m.role==='user'?'You':m.role==='terminal'?'Terminal':KIND[p.session?.kind]?.name ?? 'Agent'))
          .child(div().text_size(13).child(m.text)))))
      .when(target,el=>el.child(h_flex().id('preview-open').flex_none().items_center().justify_center()
        .h(32).rounded(8).bg(t.solid).text_color(t.solid_foreground).text_size(13).font_medium()
        .cursor_pointer().hover(b=>b.opacity(.85)).on_click((_e,cx)=>{close();this.focus(target,cx);})
        .child('Open session')));
  }
  sessionClick(e, info, action) {
    if (this.suppressClick) return;
    if (e?.modifiers?.alt) return this.preview(info);
    const key = info.past?.id ?? this.sessionOf[info.address] ?? info.address;
    if (this.unread?.[key]) this.mark(key, false);
    action();
  }
  unreadDot(t, address) {
    return this.unread?.[this.sessionOf[address] ?? address]
      ? div().size(7).rounded(4).flex_none().bg(t.accent).tooltip('Marked unread') : null;
  }
  pastMenu(s) {
    popup({mode:'past-menu', id:s.id, pinned:!!s.pinned});
  }
  pinSaved(s) {
    const c = config();
    c.historyPins = {...c.historyPins,[s.id]:!s.pinned};
    save(c);
  }
  hoverTools(id, menu, a, past) {
    const tools = [];
    if (a || past) {
      const target = a ?? past;
      tools.push(this.tools('pin-'+(a?.address ?? past.id),target.pinned?'pin-off':'pin',()=>{
        if (a) run('terminal.pin',{terminal:a.address,pinned:!a.pinned});
        else this.pinSaved(past);
        this.hovered=null;
      },target.pinned?'Unpin':'Pin to the top'));
    }
    if (id) {
      const visibility = SectionTabs.visibility(id);
      tools.push(this.tools('visibility-'+(a?.address ?? id),visibility.hidden?'plus':'minus',visibility.toggle,
        visibility.hidden?'Show in tab bar':'Hide from tab bar'));
    }
    tools.push(this.tools('options-'+(a?.address ?? past?.id ?? id),'more',menu,'More actions'));
    return h_flex().items_center().flex_none().children(tools);
  }
  focus(a, cx) {
    SectionTabs.open(a.tab ?? panes().find(p => p.pane === a.pane)?.tab);
    leaveHome();
    run('pane.focus', { pane: a.pane });
    cx.notify();
  }
  peek(address) {
    leaveHome();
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
      .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(k.name || k.template || k.program?.name || k.address))
      .child(this.status(t, { status: st }, !wide));
  }
  // One agent. x: where its icon starts; name, more: its text; selected: draws it as the shown one.
  agentRow(t, e, { x, name, more, selected, shown, wide, now, menu, hold }) {
    const { a, subs } = e, key = `agent:${a.address}`, hovered = this.hovered === key, when = this.since(a);
    const pic = programIcon(a.program, 15, t.foreground) ?? icon('terminal', 15).text_color(t.muted);
    const machine = a.address.includes('/') ? a.address.split('/')[0] : null;
    const dot = this.unreadDot(t, a.address);
    const row = this.hoverable(h_flex().id(`ag-${a.address}`).h(30).flex_none().pl(x).pr(8).gap(7).rounded(7).items_center().cursor_pointer(), key)
      .when(selected, el => el.bg(t.selected)).when(!selected, el => el.hover(s => s.bg(t.hover)))
      .tooltip(more ? `${name} · ${more}` : name)
      .on_click((e, cx) => this.sessionClick(e,{title:more || name,address:a.address},()=>this.focus(a,cx)))
      .on_mouse_down('right', menu)
      .when(Boolean(hold), el => this.holds(el, hold))
      .child(sessionIcon(t, pic, HERE))
      .child(h_flex().flex_1().min_w(0).gap(5).items_center()
        .child(div().min_w(0).truncate().text_color(t.foreground).child(name))
        .when(Boolean(more), el => el.child(div().flex_1().min_w(0).truncate().text_color(t.dim).child(`· ${more}`))))
      .when(Boolean(machine), el => el.child(div().flex_none().text_size(10).text_color(t.dim).child(machine)))
      .when(subs.length > 0, el => el.child(this.foldChip(t, a.address, subs.map(s => kidStatus(s.t, this.listed)))))
      // Closing ends the agent, so not while it's at work. It's resumable from the archive.
      .when(hovered && Boolean(this.sessionOf?.[a.address]) && (a.status === 'idle' || a.status === 'done'), el => el.child(div().id(`archive-${a.address}`).flex_none().p(2).rounded(4).text_color(t.dim).cursor_pointer()
        .hover(s => s.bg(t.selected).text_color(t.foreground)).on_mouse_down('left', stop).tooltip('Archive and close')
        .on_click((_e, cx) => { cx.stop_propagation(); this.archiveLive(a); cx.notify(); })
        .child(icon('archive', 13))))
      .when(hovered, el => el.child(this.hoverTools(a.tab,menu,a)))
      .when(dot,el=>el.child(dot))
      .when(!hovered && wide && Boolean(when), el => el.child(div().flex_none().text_size(11).text_color(t.dim).child(duration(now - when))))
      .child(this.status(t, a, hovered || !wide));
    const kids = this.foldedRows.has(a.address) ? [] : subs.map(s => this.subRow(t, s, shown, x + 8, wide));
    return [row, ...kids];
  }
  // tab.move only reorders inside a space, so among projects a live session stays in its own.
  sessionRows(t, s, session, depth, ctx, list, ids) {
    const { tab } = session, key = `session:${tab.id}`;
    const hold = { kind: 'tab', id: tab.id, space: s.id, from: key, list, label: sessionName(tab, ctx.ps) };
    return [this.block(t, `session-block-${tab.id}`, key, (held, after) => {
      if (held.list !== list) return undefined;
      if (held.id === tab.id) return null;
      return () => {
        this.placeSession(held, null, moved(ids, held.id, tab.id, after));
        if (held.kind === 'tab') {
          const tabs = s.tabs.map(k => k.id);
          run('tab.move', { id: held.id, index: landingIndex(tabs, held.id, tabs.indexOf(tab.id) + (after ? 1 : 0)) });
        }
      };
    }).children(this.sessionLines(t, s, session, depth, ctx, hold))];
  }
  // A live session straight in a section. Its place there is this tree's own: the tab doesn't move.
  looseTab(t, section, { space, session }, ids, ctx) {
    const { tab } = session, key = `session:${tab.id}`;
    return this.block(t, `session-block-${tab.id}`, key, (held, after) => {
      if (held.id === tab.id) return null;
      if (!(held.kind === 'tab' || (held.kind === 'history' && held.list !== 'archived'))) return undefined;
      return () => this.placeSession(held, section, moved(ids, held.id, tab.id, after));
    }).children(this.sessionLines(t, space, session, -16, ctx, { kind: 'tab', id: tab.id, space: space.id, filed: true, list: 'loose:' + section, from: key, label: sessionName(tab, ctx.ps) }));
  }
  // What sits straight in a section. The limit on what shows is for past sessions: running ones always do.
  looseRows(t, section, items, ctx) {
    const list = `loose:${section}`, ids = items.map(i => i.key), shown = this.shownHistory[list] ?? HISTORY_FIRST;
    let past = 0;
    const rows = items.flatMap(item => item.live ? [this.looseTab(t, section, item.live, ids, ctx)]
      : item.past.live || past++ < shown ? [this.historyRow(t, item.past, 8, ctx, list, ids)] : []);
    return [...rows, ...this.moreRow(t, list, 8, shown, past - shown)];
  }
  sessionLines(t, s, session, depth, ctx, hold) {
    const { tab, agents: mine } = session, ps = ctx.ps, selected = s.active && tab.active;
    const menu = () => SectionTabs.openMenu(tab.id, s.id, mine[0]?.a.address);
    const x = 24 + depth;
    if (mine.length === 1) return this.agentRow(t, mine[0], { ...ctx, x, name: sessionName(tab, ps), selected, menu, hold });
    const title = mine.length > 1 ? (tab.named ? tab.name : `Session ${tab.index}`) : sessionName(tab, ps);
    const lead = ps.find(p => p.tab === tab.id && p.terminal !== null)?.program;
    // A tab Herdr knows no agent for can still show a Claude session whose status only Claude has.
    const shown = ps.find(p => p.tab === tab.id && p.terminal && this.sessionOf?.[p.terminal]);
    const bg = mine.length === 0 && shown ? this.states?.[this.sessionOf[shown.terminal]] : null;
    // Attached, Herdr only knows the pane's program; the store knows which one it really is.
    const kind = this.attachedProgram(shown);
    const pic = mine.length > 1 ? icon('panel-right', 15).text_color(t.muted) : programIcon(kind ?? lead, 15, t.foreground) ?? icon('terminal', 15).text_color(t.muted);
    const address = shown?.terminal ?? sessionLead(tab,ps)?.terminal, dot = this.unreadDot(t,address);
    const hoverKey = 'live-'+tab.id;
    const head = this.hoverable(h_flex(),hoverKey).id(`session-${tab.id}`).h(30).flex_none().pl(x).pr(8).gap(7).rounded(7).items_center().cursor_pointer()
      .when(selected, el => el.bg(t.selected)).when(!selected, el => el.hover(el => el.bg(t.hover)))
      .text_color(t.foreground).tooltip(title)
      .on_click(e => this.sessionClick(e,{title,address},()=>SectionTabs.select(tab.id)))
      .on_mouse_down('right', menu)
      .when(Boolean(hold), el => this.holds(el, hold))
      .child(sessionIcon(t, pic, (mine.length || bg || lead?.agent) && HERE))
      .child(div().flex_1().min_w(0).truncate().child(title))
      .when(this.hovered===hoverKey, el=>el.child(this.hoverTools(tab.id,menu)))
      .when(dot,el=>el.child(dot))
      .when(Boolean(bg), el => el.child(this.status(t, { status: bg })))
      .when(tab.settled, el => el.child(icon('archive', 12).text_color(t.muted)))
      .when(mine.length > 1, el => el.child(this.foldChip(t, tab.id, mine.flatMap(e => e.statuses))));
    if (mine.length < 2 || this.foldedRows.has(tab.id)) return [head];
    return [head, ...mine.flatMap(e => this.agentRow(t, e, { ...ctx, x: x + 22, name: agentName(e.a), selected: e.a.focused, menu:()=>SectionTabs.openMenu(tab.id,s.id,e.a.address) }))];
  }
  historyRow(t, s, x, ctx, list, ids, archived = false) {
    const kind = KIND[s.kind], elsewhere = Boolean(this.running[s.id]), key = `history-${s.id}`, hovered = this.hovered === key;
    const section = list.startsWith('loose:') ? list.slice(6) : null, at = this.drop?.key === key ? this.drop : null;
    // Codex asks before it resumes a thread archived there, and unarchives it if you say yes.
    const how = s.archived && s.kind === 'codex' ? 'Codex will ask to unarchive it' : kind.name;
    const hold = { kind: 'history', id: s.id, list, project: s.project, filed: Boolean(ctx.config.filed?.[s.id]), from: key, label: s.title };
    const row = this.hoverable(h_flex().id(key).relative().h(30).flex_none().pl(x).pr(8).gap(7).rounded(7).items_center().cursor_pointer().text_color(t.foreground), key);
    // A section takes sessions from anywhere; a project only its own, which is where they resume.
    const block = this.lands(row, key, (held, after) => {
      if (held.kind === 'tab') return (section || held.list === list) ? () => this.placeSession(held, section, moved(ids, held.id, s.id, after)) : undefined;
      if (held.kind !== 'history') return undefined;
      if (held.id === s.id) return null;
      if (held.list !== list && (!section || held.list === 'archived')) return undefined;
      return () => this.placeSession(held, section, moved(ids, held.id, s.id, after));
    })
      .when(Boolean(this.drop) && this.drag?.from === key, el => el.opacity(0.5))
      .when(Boolean(at), el => el.child(this.dropLine(t, at.after)));
    if (s.live) {
      const { session, space } = s.live;
      return block.h_auto().pl(0).pr(0).gap(0).flex_col().items_stretch()
        .children(this.sessionLines(t, space, session, x - 24, ctx, hold));
    }
    return this.holds(block, hold).hover(el => el.bg(t.hover).text_color(t.foreground))
      .tooltip(`${s.title} · ${duration(ctx.now - s.at)} ago · ${elsewhere ? `open in another app (${kind.name})` : how}`)
      .on_click(e => this.sessionClick(e,{title:s.title,past:s},()=>this.resume(s)))
      .on_mouse_down('right',()=>this.pastMenu(s))
      .child(sessionIcon(t, programIcon(kind, 15, t.foreground), elsewhere && ELSEWHERE))
      .child(div().flex_1().min_w(0).truncate().child(s.title))
      .when(hovered, el => el.child(this.tools(`archive-${s.id}`, archived ? 'unarchive' : 'archive', () => this.archiveSession(s.id, !archived), archived ? 'Unarchive' : 'Archive')))
      .when(hovered && !archived,el=>el.child(this.hoverTools(null,()=>this.pastMenu(s),null,s)))
      .when(this.unread?.[s.id],el=>el.child(this.unreadDot(t,s.id)))
      .when(!hovered && s.pinned, el => el.child(icon('pin', 11).text_color(t.dim)))
      .when(!hovered && ctx.wide, el => el.child(div().flex_none().text_size(11).text_color(t.dim).child(duration(ctx.now - s.at))));
  }
  projectSessions(t, key, space, sessions, saved, depth, ctx) {
    const limit = this.shownHistory[key] ?? HISTORY_FIRST;
    const { rows, more } = projectFeed(sessions, saved, ctx, limit);
    const ids = rows.map(item => item.key);
    const children = rows.flatMap(({ session, past }) => session
      ? this.sessionRows(t, space, session, depth, ctx, key, ids)
      : [this.historyRow(t, past, depth + 24, ctx, key, ids)]);
    return [...children, ...this.moreRow(t, key, 24 + depth, limit, more)];
  }
  historyList(t, key, sessions, x, ctx, archived = false) {
    const shown = this.shownHistory[key] ?? HISTORY_FIRST;
    const ids = sessions.map(s => s.id);
    let past = 0;
    const rows = sessions.filter(s => s.live || past++ < shown);
    if (ctx.priority) rows.sort((a, b) => (b.live?.session.urgency ?? 0) - (a.live?.session.urgency ?? 0));
    return [...rows.map(s => this.historyRow(t, s, x, ctx, key, ids, archived)), ...this.moreRow(t, key, x, shown, past - shown)];
  }
  moreRow(t, key, x, shown, rest) {
    if (rest <= 0) return [];
    const step = Math.max(shown, HISTORY_FIRST);
    return [h_flex().id(`more-${key}`).h(26).flex_none().pl(x + 21).pr(8).rounded(7).items_center().cursor_pointer().text_size(12).text_color(t.dim)
      .hover(el => el.bg(t.hover).text_color(t.muted))
      .on_click((_e, cx) => { this.shownHistory[key] = shown + step; cx.notify(); })
      .child(rest > step ? `Show ${step} more of ${rest}` : `Show ${rest} more`)];
  }
  // A project with no space yet: quiet until it's opened or a session in it is resumed.
  closedRows(t, p, ctx, archived = false, section = null) {
    const key = `closed:${p.folder}`, open = Boolean(ctx.config.opened?.[key]), n = p.sessions.length;
    const menu = () => popup({ mode: 'closed-menu', project: { folder: p.folder, name: p.name } });
    const row = this.hoverable(h_flex().id(key).h(30).flex_none().mt(2).pl(4).pr(8).rounded(7).items_center().text_color(t.foreground).cursor_pointer(), key)
      .hover(el => el.bg(t.hover)).tooltip(p.folder)
      .on_click(() => { if (!this.suppressClick) this.toggleOpened(key); })
      .when(!archived, el => this.holds(el.on_mouse_down('right', menu), { kind: 'project', key: p.folder, group: p.folder, folder: p.folder, section, from: `project-block:${p.folder}`, label: p.name }))
      .child(div().w(20).h(30).flex_none().flex().items_center().justify_center().text_color(t.dim).child(icon(open ? 'chevron-down' : 'chevron-right', 11)))
      .child(icon('folder', 15).mr(7).text_color(t.dim))
      .child(div().flex_1().min_w(0).truncate().text_size(13).font_medium().child(p.name));
    const tail = this.hovered === key
      ? row.child(archived ? this.tools(`unarchive-${key}`, 'unarchive', () => this.archiveProject(p.folder, false), 'Unarchive') : this.tools(`options-${key}`, 'more', menu, 'Project options'))
        .child(this.tools(`new-${key}`, 'square-pen', () => start(openProject(p, config())), 'Open project'))
      : row.when(n > 0, el => el.child(div().flex_none().ml(6).text_size(11).text_color(t.dim).child(String(n))));
    if (!open) return [tail];
    if (!n) return [tail, div().id(`none-${key}`).pl(45).py(5).text_size(12).text_color(t.dim).child('No sessions')];
    return [tail, ...this.projectSessions(t, key, null, [], p.sessions, 0, ctx)];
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
      const menu = () => tab && SectionTabs.openMenu(tab.id, e.a.space, e.a.address);
      return this.agentRow(t, e, { ...ctx, x: 8, name: e.a.space_name || detail, more: e.a.space_name ? detail : null, selected: e.a.focused, menu });
    })];
  }
  // Keep the first few pixels a click, not a reorder.
  holds(el, held) {
    return el.on_mouse_down('left', (e, cx) => {
      this.suppressClick = false;
      this.drag = { ...held, origin: e.position };
      this.drop = null;
      cx.notify();
    });
  }
  dragging(e) {
    const d = this.drag;
    if (!d) return false;
    if (!d.active && d.origin && Math.hypot(e.position.x - d.origin.x, e.position.y - d.origin.y) < 5) return false;
    this.hovered = null;
    d.active = true;
    return true;
  }
  follow(e, cx) {
    if (e.pressed_button !== 'left') return this.endDrag(cx);
    if (!this.dragging(e)) return;
    const { x, y } = e.local_position, z = settings().zoom;
    this.drag.y = (y + 15 > e.bounds.height - 32 ? y - 44 : y + 15) / z;
    this.drag.x = Math.max(6, Math.min(x / z - 22, e.bounds.width / z - 193));
    if (this.drop?.point && (this.drop.point.x !== e.position.x || this.drop.point.y !== e.position.y)) this.drop = null;
    cx.notify();
  }
  dragLabel(t) {
    const d = this.drag;
    return h_flex().id('drag-label').absolute().top(d.y).left(d.x).h(30).w(Math.min(186, this.snapshot.ctx.width - 12)).px(10).gap(7).items_center().rounded(8)
      .bg(t.popover).border_1().border_color(this.drop ? t.accent : t.input).shadow_md().text_size(12).text_color(t.foreground)
      .child(icon(d.kind === 'project' ? 'folder' : d.kind === 'section' ? 'layers' : 'file-text', 14).text_color(t.muted))
      .child(div().flex_1().min_w(0).truncate().child(d.label));
  }
  // A place to land. land(held, after) says what dropping here does: a function, null where it
  // already is, nothing when this place doesn't take what's held (the last place then still stands).
  lands(el, key, land) {
    return el.on_mouse_move((e, cx) => {
      if (!this.dragging(e)) return;
      const header = this.drag.kind === 'project' && key.startsWith('project-block:');
      const after = e.local_position.y > (header && e.position ? 16 * settings().zoom : e.bounds.height / 2);
      const commit = land(this.drag, after);
      if (commit === undefined) return;
      const same = commit ? this.drop?.key === key && this.drop.after === after : !this.drop;
      this.drop = commit && { key, after, commit, point: e.position };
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
    return div().absolute().left(0).right(0).h(2).rounded(1).bg(t.accent).child(div().absolute().top(-2).size(6).rounded(3).bg(t.accent)).when(after, line => line.bottom(0)).when(!after, line => line.top(0));
  }
  endDrag(cx, commit) {
    if (this.drag?.active && this.drag.origin) {
      this.suppressClick = true;
      cx.timer.after(60, () => { this.suppressClick = false; });
    }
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
    if (!ctx.priority || held.section === section) {
      if (ctx.priority) c.sort = 'manual';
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
    if (!section || held.list === 'loose:' + section) c.sort = 'manual';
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
    if (map === 'filedTabs' && c.filed) {
      for (const p of panes()) if (p.tab === id) delete c.filed[this.sessionOf[p.terminal]];
    }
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
    const { section, count, top } = entry, c = ctx.config, folded = c.folded[section.id], key = `section:${section.id}`;
    const inSection = looseItems(entry, ctx.priority ? [] : c.order?.sessions), looseIds = inSection.map(i => i.key);
    const over = this.drop?.key === `head:${section.id}`;
    const head = this.landsInSection(this.holds(this.hoverable(h_flex().id(`section-${section.id}`).h(28).mt(first ? 4 : 14).pl(8).pr(4).gap(5).rounded(7).items_center().cursor_pointer(), key), { kind: 'section', id: section.id, from: key, label: section.name }), section.id, looseIds, ctx)
      .when(over, el => el.bg(t.selected))
      .on_click(() => { if (!this.suppressClick) this.toggle(section.id); })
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
    const key = `project-block:${item.key}`, c = ctx.config;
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
      return () => this.placeProject(held, section, item.key, after, ctx);
    }).children(rows);
  }
  projectRows(t, p, sectionId, ctx, rolled, group) {
    const { w: s, g, tree } = p.row, c = ctx.config;
    const folded = c.folded[s.id], key = `project:${s.id}`, hovered = this.hovered === key, depth = tree ? 16 : 0, own = ctx.keyOf(p.row);
    const color = t[ctx.colors[s.id]] ?? ctx.colors[s.id] ?? t.muted;
    const row = this.holds(this.hoverable(h_flex().id(`project-${s.id}`).relative().h(30).mt(2).pl(4 + depth).pr(8).rounded(7).items_center().text_color(t.foreground).cursor_pointer(), key)
      .when(s.active && folded, el => el.bg(t.selected)).when(!(s.active && folded), el => el.hover(el => el.bg(t.hover)))
      .tooltip(g?.branch ? `${s.name} · ${g.branch}` : s.name)
      .on_mouse_down('right', () => popup({ mode: 'project-menu', project: s.id })),
      { kind: 'project', key: own, group, space: s.id, section: sectionId, from: `project-block:${group}`, label: s.name })
      .on_click(() => { if (!this.suppressClick) this.toggle(s.id); })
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
    const rows = folded ? [tail] : [tail, ...this.projectSessions(t, `history:${s.id}`, s, p.sessions, p.history ?? [], depth, ctx)];
    if (!tree) return rows;
    // Worktrees reorder among themselves: they follow their checkout everywhere else.
    return [this.block(t, `worktree-block-${s.id}`, `worktree:${s.id}`, (held, after) => {
      if (held.kind !== 'project' || held.group !== group || held.key === group) return undefined;
      if (held.space === s.id) return null;
      const ids = spaces().map(k => k.id);
      return () => run('space.move', { id: held.space, index: landingIndex(ids, held.space, ids.indexOf(s.id) + (after ? 1 : 0)) });
    }).children(rows)];
  }
  activityRows(t, groups, ctx) {
    return groups.flatMap(({ label, items }, i) => {
      const key = `activity:${label}`, shown = this.shownHistory[key] ?? HISTORY_FIRST;
      const head = h_flex().h(30).flex_none().mt(i ? 14 : 4).px(8).items_center().text_size(12.5).font_medium().text_color(t.muted).child(label)
        .when(label === 'Priority', el => el.id('activity-priority').tooltip('Needs you, unread results and pinned sessions'));
      if (!items.length) return [head, div().px(8).py(5).text_size(12.5).text_color(t.muted).child('No sessions need attention.')];
      const rows = items.slice(0, shown).flatMap(({ title, project, at, status, pinned, entry, tab, space, pane, past }) => {
        const a = entry?.a, selected = a ? a.focused : space?.active && tab.active;
        const id = a ? `agent-${a.address}` : past ? `history-${past.id}` : `tab-${tab.id}`;
        const elsewhere = past && this.running[past.id];
        const program = past ? KIND[past.kind] : a?.program ?? this.attachedProgram(pane) ?? pane?.program;
        const tool = program?.key === 'antigravity' ? 'AGY (Antigravity)' : program?.name;
        const pic = programIcon(program, 15, t.foreground) ?? (tool && !program.shell ? div().max_w(58).truncate().text_size(11).text_color(t.muted).child(tool) : icon('terminal', 15).text_color(t.muted));
        const family = entry?.subs ?? (pane?.terminal ? subTree(ctx.terms, pane.terminal) : []);
        const subs = family.filter(s => !this.listed.has(s.t.address));
        const own = a?.status ?? status;
        const presence = past ? elsewhere && ELSEWHERE : (a || own || pane?.program?.agent) && HERE;
        const detail = past ? (elsewhere ? 'Open elsewhere' : '') : STATUS_WORD[own];
        const tip = [title, tool, project, detail, at ? `${duration(ctx.now - at)} ago` : ''].filter(Boolean).join(' · ');
        const address = a?.address ?? pane?.terminal;
        const dot = this.unreadDot(t,past?.id ?? address);
        const menu = () => past ? this.pastMenu(past) : SectionTabs.openMenu(a?.tab ?? tab.id,a?.space ?? space.id,address);
        const key = 'activity-'+id, hovered = this.hovered===key;
        const row = this.hoverable(h_flex(),key).id(key).h(30).px(8).gap(7).flex_none().rounded(7).items_center().cursor_pointer().tooltip(tip)
          .on_mouse_down('right',menu)
          .when(selected, el => el.bg(t.selected)).when(!selected, el => el.hover(s => s.bg(t.hover)))
          .on_click((e,cx)=>this.sessionClick(e,{title,past,address},()=>{
            if (a) this.focus(a, cx);
            else if (past) this.resume(past);
            else SectionTabs.select(tab.id);
          }))
          .when(dot,el=>el.child(dot))
          .child(sessionIcon(t, pic, presence))
          .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(title))
          .when(subs.length > 0, el => el.child(this.foldChip(t, key, subs.map(s => kidStatus(s.t, this.listed)))))
          .when(hovered,el=>el.child(this.hoverTools(a?.tab ?? tab?.id,menu,a,past)))
          .when(!hovered && pinned, el => el.child(icon('pin', 12).text_color(t.muted)))
          .when(Boolean(own), el => el.child(this.status(t, { status:own }, hovered || !ctx.wide)));
        if (this.foldedRows.has(key)) return [row];
        return [row, ...subs.map(s => this.subRow(t, s, ctx.shown, 16, ctx.wide))];
      });
      return [head, ...rows, ...this.moreRow(t, key, 0, shown, items.length - shown)];
    });
  }
  // Who needs what, across every project. A click goes to the next one in that state, folded or not.
  summary(t, tree) {
    return ['blocked', 'done', 'working'].filter(st => tree.byStatus[st].length).map(st => {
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
  toggleSidebar() {
    const width = sidebarWidth(layout());
    if (width < 160) return this.expandSidebar();
    setShared('sidebar.width', width);
    setShared('sidebar.collapsed', true);
    run('layout.resize', { id: 'sidebar', px: 138 });
  }
  // Observe actual pane focus. A folder fold, background tick or title update is not a visit.
  observeDesk() {
    const page = deskPage(), f = focused(), ps = panes();
    this.visits ??= [];
    const here = this.visits[this.cursor];
    const current = page === 'work-body'
      ? ps.find(p => p.pane === f?.pane) : null;
    if (page === 'work-body' && !current) return;
    const visit = current ? { page, pane: current.pane, terminal: current.terminal } : { page };
    if (here?.page === page && here.pane === visit.pane && here.terminal === visit.terminal) return;
    this.visits.splice((this.cursor ?? -1) + 1);
    this.visits.push(visit);
    if (this.visits.length > 100) this.visits.shift();
    this.cursor = this.visits.length - 1;
  }
  neighbor(step) {
    const ps = this.sessionPanes(), tabs = spaces().flatMap(s => s.tabs);
    for (let i = this.cursor + step; i >= 0 && i < this.visits.length; i += step) {
      const visit = this.visits[i];
      const here = this.visits[this.cursor];
      if (here.page === visit.page && here.pane === visit.pane && here.terminal === visit.terminal) continue;
      if (visit.page !== 'work-body') return { ...visit, i, title: visit.page === 'home' ? 'Home' : 'PR Inbox' };
      const pane = ps.find(p => p.pane === visit.pane && p.terminal === visit.terminal);
      if (!pane) continue;
      const tab = tabs.find(tab => tab.id === pane.tab);
      return { ...visit, i, tab: pane.tab, title: tab ? sessionName(tab, ps) : pane.name || pane.title || 'Session' };
    }
  }
  navigate(step) {
    const target = this.neighbor(step);
    if (!target) return;
    this.cursor = target.i;
    if (target.pane) {
      SectionTabs.open(target.tab);
      run('pane.focus', { pane: target.pane });
    }
    if (deskPage() !== target.page) run('layout.select', { stack: 'desk', child: target.page });
  }
  renderBrand(t) {
    this.observeDesk();
    const width = sidebarWidth(layout()), narrow = width < 160, activity = config().activity;
    const button = (id, x, y, tip, fn, size=32) => h_flex().id(id).absolute().left(x).top(y).size(size).rounded(size/2)
      .items_center().justify_center().tooltip(tip).accessibility_label(tip).on_mouse_down('left', stop)
      .text_color(fn ? t.muted : t.dim).when(!fn, el => el.opacity(.5))
      .when(Boolean(fn), el => el.cursor_pointer().hover(s => s.bg(t.hover).text_color(t.foreground)).on_click(fn));
    const arrow = step => {
      const target = this.neighbor(step), back = step < 0, label = back ? 'Back   ⌃⌘[' : 'Forward   ⌃⌘]';
      const compact = width < 194;
      const x = compact && !narrow ? width - (back ? 48 : 24) : width - (back ? (narrow ? 59 : 78) : (narrow ? 31 : 41));
      return button(back ? 'go-back' : 'go-forward', x, narrow ? 52 : compact ? 9 : 5,
        target ? label + ' · ' + target.title : label, target && (() => this.navigate(step)), narrow ? 26 : compact ? 24 : 32)
        .child(icon(back ? 'chevron-left' : 'chevron-right', 17));
    };
    return div().id('herdr-brand').size_full().relative().bg(t.chrome)
      .on_window_mouse_up('back', () => this.navigate(-1))
      .on_window_mouse_up('forward', () => this.navigate(1))
      .child(button('sidebar-toggle',80,5,narrow ? 'Expand sidebar' : 'Collapse sidebar',() => this.toggleSidebar()).child(icon('sidebar',18)))
      .child(arrow(-1)).child(arrow(1))
      .child(button('herdr-icon',6,49,'Home',toggleHome).child(image('frame/welcome/herdr.png').size(21).rounded(5)))
      .child(h_flex().id('herdr-menu').absolute().top(49).left(38).h(32).gap(5).items_center().rounded(6)
        .text_size(narrow ? 13 : width < 200 ? 14 : 18).font_semibold().text_color(t.foreground).on_mouse_down('left',stop)
        .cursor_pointer().tooltip('Workspace menu').hover(el=>el.bg(t.hover))
        .on_click(() => popup({mode:'workspace-menu'})).child('Herdr')
        .when(width >= 200,el=>el.child(icon('chevron-down',14).text_color(t.muted))))
      .when(!narrow,el=>el.child(button('toggle-activity',width-78,49,(activity ? 'Projects' : 'Activity')+' view   ⌥⌘U',()=>this.toggleActivity())
        .when(activity,b=>b.bg(t.accent+'38').text_color(t.accent)).child(icon('activity',17)))
        .child(button('header-search',width-41,49,'Search   ⌘P',()=>run('mod.open',{name:'picker'})).child(icon('search',17))));
  }
  expandSidebar() {
    setShared('sidebar.collapsed', false);
    run('layout.resize', { id: 'sidebar', px: shared('sidebar.width') ?? 268 });
  }
  newSession() {
    const c = config(), s = spaces().find(s => s.active);
    if (s) popup({ mode: 'new-session', project: s.id, folder: c.folders[s.id] || s.folder });
    else this.addProject(homeSection(c));
  }
  renderRail(t, tree, items, ps, overrides) {
    const c = config(), colors = shared('space.colors') ?? {};
    const tool = (id, glyph, tip, fn) => h_flex().id(id).size(32).flex_none().items_center().justify_center().rounded(8)
      .cursor_pointer().tooltip(tip).text_color(t.muted).hover(el => el.bg(t.hover).text_color(t.foreground)).on_click(fn).child(icon(glyph, 17));
    const label = text => div().flex_1().min_w(0).truncate().child(text);
    const line = id => h_flex().id(id).h(27).flex_none().rounded(6).items_center().pr(5).gap(5)
      .text_color(t.foreground).cursor_pointer().hover(el => el.bg(t.hover));

    // Use the physical tab for membership even when the agent is pinned or its history row replaced it.
    const groups = new Map(tree.sections.map(({ section }) => [section.id, new Map()]));
    for (const [section, entries] of items) {
      for (const { group, closed } of entries) {
        if (closed) groups.get(section).set('closed:' + closed.folder, { closed, tabs: [] });
        for (const { row } of group ?? []) {
          const project = { row, parent: group[0].row.w.id, tabs: [] };
          groups.get(section).set(row.w.id, project);
          for (const tab of row.w.tabs) {
            const target = groups.get(c.filedTabs?.[tab.id]) ?? groups.get(overrides[tab.id]) ?? groups.get(section);
            if (!target.has(row.w.id)) target.set(row.w.id, { ...project, filed: true, tabs: [] });
            target.get(row.w.id).tabs.push(tab);
          }
        }
      }
    }
    const rows = [];
    for (const { section } of tree.sections) {
      const projects = groups.get(section.id), key = 'rail-section-' + section.id;
      const folded = this.foldedRows.has(key);
      rows.push(line(key).pl(5).mt(5).text_size(11.5).font_semibold().text_color(t.accent)
        .tooltip(section.name).on_click((_e, cx) => {
          folded ? this.foldedRows.delete(key) : this.foldedRows.add(key);
          cx.notify();
        })
        .child(icon('layers', 14)).child(label(section.name))
        .child(icon(folded ? 'chevron-right' : 'chevron-down', 10).text_color(t.muted)));
      if (folded) continue;
      for (const [id, { row, parent, closed, tabs, filed }] of projects) {
        const s = row?.w, name = s?.name ?? closed.name;
        const color = t[colors[id]] ?? colors[id] ?? t.ansi3;
        const path = section.name + ' · ' + name;
        rows.push(line(filed ? key + '-' + id : 'space-' + id).pl(9).mt(2).text_size(12.5).font_semibold()
          .tooltip(path + ' · Show in sidebar')
          .on_mouse_down('right', () => popup(s ? { mode: 'project-menu', project: id } : { mode: 'closed-menu', project: { name, folder: closed.folder } }))
          .on_click(() => {
            const cfg = config();
            delete cfg.activity;
            cfg.folded[section.id] = false;
            if (s) cfg.folded[id] = cfg.folded[parent] = false;
            else cfg.opened = { ...cfg.opened, [id]: true };
            save(cfg); this.expandSidebar();
          })
          .child(icon(row?.tree ? 'branch' : 'folder', 15).text_color(color)).child(label(name)));
        for (const tab of tabs) {
          const entries = tree.entries.filter(e => e.a.tab === tab.id);
          const pane = ps.find(p => p.tab === tab.id && this.sessionOf[p.terminal]) ?? sessionLead(tab, ps);
          const attached = this.attachedProgram(pane);
          if (!entries.length && !attached && (!pane?.program?.agent || tab.settled)) continue;
          for (const entry of entries.length ? entries : [null]) {
            const a = entry?.a, program = a?.program ?? attached ?? pane?.program;
            const app = a?.app ?? program?.key;
            const tool = program?.icon ? program : KIND[agentKind(app)] ?? program;
            const title = entries.length > 1 ? agentName(a) : sessionName(tab, ps);
            const status = entry ? topStatus(entry.statuses) : this.states[this.sessionOf[pane.terminal]] ?? tab.status;
            const active = a ? a.focused : s.active && tab.active;
            const tip = [path, tool?.key === 'antigravity' ? 'AGY' : tool?.name, title, STATUS_WORD[status]].filter(Boolean).join(' · ');
            rows.push(line('rail-' + (a?.address ?? pane.terminal)).pl(19).text_size(12)
              .tooltip(tip).accessibility_label(tip).when(active, el => el.bg(t.selected))
              .on_mouse_down('right', () => SectionTabs.openMenu(tab.id, id))
              .on_click((e,cx) => this.sessionClick(e,{title,address:a?.address ?? pane.terminal},()=>{
                if (a) this.focus(a, cx);
                else SectionTabs.select(tab.id);
              }))
              .child(sessionIcon(t, programIcon(tool, 16, t.foreground) ?? icon('terminal', 15).text_color(t.muted), HERE))
              .child(label(title)).when(Boolean(status) && status !== 'idle', el => el.child(this.status(t, { status }, true))));
          }
        }
      }
    }
    return v_flex().id('projects-rail').size_full().min_h(0).bg(t.chrome)
      .child(h_flex().justify_center().gap(1).flex_none().pb(5).border_b(1).border_color(t.border)
        .child(tool('rail-new', 'square-pen', 'New session', () => this.newSession()))
        .child(tool('rail-pr','inbox','PR Inbox',openInbox).when(deskPage()==='pr-inbox', el=>el.bg(t.selected).text_color(t.accent)))
        .child(tool('rail-search', 'search', 'Search', () => run('mod.open', { name: 'picker' })))
        .child(tool('rail-activity', 'activity', 'Activity view   ⌥⌘U', () => this.toggleActivity()).when(c.activity, el => el.bg(t.accent + '26').text_color(t.accent))))
      .child(v_flex().id('rail-projects').flex_1().min_h(0).px(5).pb(12).overflow_y_scrollbar().children(rows));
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
      .child(h_flex().flex_none().items_center().child(div().flex_1().text_size(15).font_semibold().child('Import from Codex, Claude, AGY and Pi')).child(div().text_size(11).text_color(t.dim).child('Esc')))
      // There from the first frame: focus given to an input that isn't drawn yet is lost.
      .child(this.filterBox(t));
    if (!this.picker) return root.child(div().pt(16).text_size(12).text_color(this.pickerError ? t.blocked : t.dim).child(this.pickerError ?? 'Reading Codex, Claude, AGY and Pi…'));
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
    if (p.mode === 'preview') return this.renderPreview(t,p);
    if (p.mode === 'conversation') return this.renderConversation(t, p);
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
      else if (p.mode === 'new-session' && /^[1-9]$/.test(e.key) && !e.modifiers?.platform && !e.modifiers?.control && !e.modifiers?.alt) {
        const n = Number(e.key);
        if (n <= (this.agents?.filter(a => a.installed).length ?? 0)) this.menuItems[n](e, cx);
      }
      else if (n && e.key === 'down') this.menuAt = (this.menuAt + 1) % n;
      else if (n && e.key === 'up') this.menuAt = (this.menuAt + n - 1) % n;
      else if (n && e.key === 'enter') this.menuItems[this.menuAt](e, cx);
      else return;
      cx.stop_propagation(); cx.notify();
    }).w_full().min_h(0).p(5).bg(t.popover).text_color(t.foreground).text_size(12.8);
    if (p.mode === 'workspace-menu') {
      return root.child(item('open-home','Home',done(toggleHome),'monitor',onHome()))
        .child(item('workspace-activity',c.activity ? 'Projects view' : 'Activity view',done(()=>run('codexy-projects.activity')),'activity'))
        .child(item('workspace-inbox','PR Inbox',done(openInbox),'inbox',deskPage()==='pr-inbox'))
        .child(item('restore-last','Restore hidden tab   ⇧⌘T',done(()=>run('codexy-projects.restore')),'unarchive'))
        .child(line())
        .child(item('new-section','New section',done(()=>nameDialog({})),'layers'))
        .child(item('global-add-project','Add project',done(()=>run('codexy-projects.add-project')),'folder-plus'))
        .child(item('workspace-machines','Machines & worktrees',done(()=>openOverlay({mod:'codexy-projects',props:{mode:'navigator'},kind:'popup',width:420,height:480})),'server'))
        .child(item('import-sessions','Import sessions',done(importDialog),'files'))
        .child(item('workspace-settings','Settings',done(()=>run('app.settings')),'settings'));
    }
    if (p.mode === 'past-menu' || p.mode === 'tab-menu') {
      const past = p.mode === 'past-menu', target = p.target;
      const tab = !past && spaces().flatMap(s=>s.tabs).find(x=>x.id===target.id);
      const address = target?.address ?? (tab && sessionLead(tab,panes())?.terminal);
      const key = past ? p.id : shared(KEY+'.sessions')?.[address] ?? address;
      root.child(item('preview-session','Preview   ⌥ click',done(()=>run('codexy-projects.preview-'+(past?'past-'+p.id:target.address && agents().some(a=>a.address===address)?'address-'+address:target.id))),'panel-right'));
      if (key) root.child(item('mark-session',c.unread?.[key]?'Mark as read':'Mark as unread',done(()=>this.mark(key,!c.unread?.[key])),'circle-check'));
      if (past) return root.child(item('pin-session',p.pinned?'Unpin':'Pin to the top',done(()=>this.pinSaved(p)),p.pinned?'pin-off':'pin'));
      return SectionTabs.sessionMenu(target,{root:root.child(line()),item,line,done});
    }
    if (p.mode === 'new-session') {
      const s = p.project ? spaces().find(s => s.id === p.project) : null;
      const start = (argv, name) => SectionTabs.launch('tab.new', { ...(s ? { space: s.id } : {}), folder: p.folder, ...(argv ? { argv, name } : {}) });
      root.child(item('new-terminal', 'Terminal', done(() => start()), 'terminal'));
      if (this.agents === null) root.child(div().px(8).py(6).text_size(11.5).text_color(t.dim).child('Checking installed agents…'));
      else {
        const installed = this.agents.filter(a => a.installed);
        if (installed.length) {
          root.child(line()).child(heading('Start an agent'));
          for (const a of installed) root.child(item(`new-agent-${a.key}`, a.name, done(() => start(a.run, a.name)), programIcon(a, 15, t.muted) ?? icon('terminal')));
        } else root.child(div().px(8).py(6).text_size(11.5).text_color(t.dim).child('No agents installed.'));
      }
      if (p.strip) {
        root.child(line()).child(item('new-space', 'New space', done(() => run('space.new')), 'plus'));
        if (s) for (const action of ['new','open']) {
          const label = action === 'new' ? 'New worktree…' : 'Open worktree…';
          root.child(item(action+'-worktree', label, done(() => worktreeDialog({ action, space:s.id, folder:panes().find(p=>p.focused)?.cwd })), 'branch'));
        }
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
        .child(line()).child(heading('Codex, Claude, AGY and Pi'))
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
        .child(item('resume-anyway', 'Resume here anyway', done(() => { if (p.source) closeOverlay(p.source); start(p.spec); }), 'square-pen'))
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
    if (this.inbox) return this.inbox.render(cx, icon);
    if (props()?.mode === 'brand') return this.renderBrand(theme());
    if (props()?.mode === 'home-tab') return homeTab(this, cx);
    if (this.tabs || props()?.mode === 'home') {
      const live = agents();
      this.syncAgy(live, Date.now(), cx);
      const titled = item => isAgy(item) ? { ...item, sessionTitle: this.agyTitles[item.address ?? item.terminal] } : item;
      const ps = this.sessionPanes().map(titled);
      if (this.tabs) return this.tabs.render(config(), ps, props().overlay);
      return renderHome(this, cx, { agents: live.map(titled), terms: terminals(), ps, tabs: SectionTabs.locations(config()),
        programIcon, kinds: KIND, icon, newSession: () => this.newSession() });
    }
    if (props()?.mode === 'navigator') {
      // A popup is as tall as its content; the list inside only scrolls within a height it's given.
      const remote = new Set(spaces().map(s => s.machine).filter(Boolean)).size;
      return v_flex().h(Math.min(440, 45 + spaces().length * 30 + (remote ? (remote + 1) * 26 : 0))).w_full().child(super.render());
    }
    if (props()?.mode) return this.renderPopup(cx);
    // Keep the rows under the pointer stable, even if an agent changes rank mid-drag.
    if (this.drag && this.snapshot) return this.sidebar(this.snapshot);
    const t = theme(), now = Date.now(), ordered = this.ordered();
    this.adopt(ordered);
    const c = config();
    this.syncColors();
    const live = agents(), terms = terminals(), raw = panes();
    const visible = new Set(raw.map(p => p.terminal)), bound = {};
    for (const [id, address] of Object.entries(this.here)) {
      if (visible.has(address)) continue;
      delete this.here[id]; delete this.sessionOf[address]; delete this.running[id];
    }
    for (const k of terms) {
      if (!visible.has(k.address)) continue;
      const launched = managedId(k), known = this.sessionOf[k.address];
      if (launched && (known || this.checkedSessions?.get(k.address) !== k.pid || !this.checkedSessions?.has(k.address))) {
        const id = known ?? launched;
        bound[k.address] = id;
        this.here[id] = k.address; this.sessionOf[k.address] = id;
      } else if (known && (c.kept?.[known] || c.filed?.[known])) bound[k.address] = known;
    }
    const titled = this.sessionPanes(raw, terms, c);
    this.trackTabs(c, titled, ordered);
    this.syncAgy(live, now, cx);
    const withTitle = item => isAgy(item) ? { ...item, sessionTitle: this.agyTitles[item.address ?? item.terminal] } : item;
    const list = live.map(withTitle), ps = titled.map(withTitle);
    this.listed = new Map(list.map(a => [a.address, a.status]));
    for (const a of list) if (a.focused || a.status !== 'idle' || a.pinned) this.resting.delete(a.address);
    this.track(list, now);
    recordPulse(this, list, terms, now, visible);
    this.hold(list);
    const priority = c.sort === 'priority', since = a => this.since(a);
    const tree = withHistory(arrange({ config: c, rows: ordered, agents: list, terminals: terms, rank: a => this.rank(a), since, priority }),
      { config: c, index: this.index, rows: ordered, folderOf: this.folderOf(), bound, inHerdr: id => Boolean(this.here[id]) });
    // The tab strip and Home have separate local storage. Share only the
    // corrected labels of switched tabs, not a second session index.
    const titles = Object.fromEntries(titled.filter(p => p.linkedTitle).map(p => [p.terminal,p.linkedTitle]));
    if (JSON.stringify(titles) !== JSON.stringify(shared(KEY+'.linkedTitles') ?? {})) setShared(KEY+'.linkedTitles', titles);
    const overrides = {};
    for (const { section, projects, loose } of tree.sections) {
      for (const p of projects) if (p.row.tree) for (const tab of p.row.w.tabs) overrides[tab.id] = section.id;
      for (const s of loose ?? []) if (s.live) overrides[s.live.session.tab.id] = section.id;
    }
    const routes = KEY + '.tabSections';
    const previous = shared(routes) ?? {};
    if (Object.keys(previous).length !== Object.keys(overrides).length || Object.keys(overrides).some(id => overrides[id] !== previous[id])) setShared(routes, overrides);
    const width = sidebarWidth(layout());
    const sessions = KEY+'.sessions';
    const known = shared(sessions) ?? {};
    if (Object.keys(known).length !== Object.keys(this.sessionOf).length || Object.keys(known).some(address=>known[address]!==this.sessionOf[address])) setShared(sessions,this.sessionOf);
    this.unread = c.unread;
    const current = focused()?.pane;
    const viewed = deskPage()==='work-body' && ps.find(p=>p.pane===current)?.terminal;
    if (viewed && this.lastViewed!==viewed && this.unread?.[this.sessionOf[viewed] ?? viewed]) this.mark(this.sessionOf[viewed] ?? viewed,false);
    this.lastViewed = viewed;
    const activity = c.activity && width >= 160
      ? activityGroups(tree, { now, ps, terminals: terms, since, sessionOf: this.sessionOf, states: this.states, unread: c.unread }) : null;
    setAgentOrder(activity ? activity.flatMap(g => g.items.filter(i => i.entry).map(i => i.entry.a.address)) : tree.order);

    const homes = this.index ? homesOf(ordered, this.index, this.folderOf(), c) : new Map();
    const roots = new Map([...homes].map(([root, id]) => [id, root]));
    const keyOf = row => roots.get(row.w.id) ?? row.w.id;
    const items = new Map(tree.sections.map(entry => [entry.section.id, sectionItems(entry, keyOf, priority ? [] : c.order?.projects)]));
    if (width < 160) return this.renderRail(t, tree, items, ps, overrides);
    const byTerminal = new Map(terms.map(k => [k.address, k])), lead = new Map(ps.map(p => [p.tab, p.terminal]));
    const at = ({ tab, agents }, saved) => {
      const k = byTerminal.get(agents[0]?.a.address ?? lead.get(tab.id));
      if (saved && k?.turn === 0 && agents[0]?.a.status === 'idle') return saved.at;
      return Math.max(tab.changed_at ?? 0, k?.status_ms ?? k?.created_ms ?? 0, ...agents.map(({ a }) => a.since ?? since(a)));
    };
    const ctx = { config: c, colors: shared('space.colors') ?? {}, ps, list, terms, now, priority, width, shown: focused()?.agent, wide: width >= 280, keyOf, items, at, order: c.order?.sessions };
    const sort = SORTS.find(s => s.id === (priority ? 'priority' : 'manual'));
    this.snapshot = { t, tree, activity, ctx, sort };
    return this.sidebar(this.snapshot);
  }
  sidebar({ t, tree, activity, ctx, sort }) {
    const { list, config: c } = ctx;
    const rows = activity ? this.activityRows(t, activity, ctx) : [
      ...(tree.pinned.length ? this.pinnedRows(t, tree, ctx) : []),
      ...tree.sections.flatMap((entry, n) => this.sectionRows(t, entry, n === 0 && !tree.pinned.length, ctx)),
      ...this.archivedRows(t, tree.archived, ctx),
    ];
    return v_flex().id('codexy-projects').relative().size_full().min_w(0).min_h(0).bg(t.chrome).text_size(13)
      .when(Boolean(this.drag), el => el.on_window_mouse_move((e, cx) => this.follow(e, cx)))
      // Released outside the list, or carried out of the sidebar: nothing moves.
      .on_hover((on, cx) => { if (!on && this.drag) this.endDrag(cx); })
      .on_mouse_up('left', (_e, cx) => { if (this.drag) this.endDrag(cx); })
      .child(v_flex().flex_none().px(8).pt(4)
        .child(this.action('global-new-session', 'New session', () => this.newSession(), 'square-pen', true))
        .child(this.action('pr-inbox', 'PR Inbox', openInbox, 'inbox')
          .when(deskPage() === 'pr-inbox', el => el.bg(t.selected).text_color(t.accent)))
        .child(this.action('schedules', 'Schedules', () => run('mod.open', { name: 'codexy-schedules' }), 'clock').child(div().flex_1()).child(div().text_size(12).text_color(shared('codexy-schedules.summary')?.attention ? t.blocked : t.dim).child(String(shared('codexy-schedules.summary')?.count ?? ''))))
      )
      .when(!activity, el => el.child(h_flex().flex_none().h(30).mt(8).pl(11).pr(8).gap(2).items_center().border_t(1).border_color(t.border)
        .children(this.summary(t, tree))
        .child(div().flex_1())
        .child(this.tools('sort-sessions', sort.icon, () => popup({ mode: 'sort' }), `Sort and import · ${sort.label}`))))
      .child(v_flex().id(activity ? 'activity-list' : 'project-list').flex_1().min_h(0).overflow_y_scrollbar().px(8).pb(16)
        .when(Boolean(activity), el => el.mt(8).border_t(1).border_color(t.border))
        .on_mouse_up('left', (_e, cx) => { if (this.drag) this.endDrag(cx, this.drop?.commit); })
        .children(rows)
        .when(!activity && list.length === 0, el => el.child(div().px(8).pt(12).text_size(12).text_color(t.dim).child('Agents appear under their session once they report a status. Older versions and agents inside tmux may not.'))))
      .when(this.drag?.y != null, el => el.child(this.dragLabel(t)));
  }
}
