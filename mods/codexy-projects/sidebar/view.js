import { div } from 'gpui-kit';
import { v_flex, h_flex } from 'gpui-base';
import {
  spaces, panes, agents, terminals, focused, setAgentOrder, readTextFile,
  appHome, theme, run, shared, setShared, openOverlay, closeOverlay, pickFolder, notify,
  layout, nextCommand, props, machines, terminalRows, hc,
} from 'herdr';
import { MOD, KEY, SCHEDULES } from '../profile.mjs';
import { homeSection, projectFolder, sessionLead, sessionName, agentName, RANK, canon, rootOf, placeOf } from '../model.mjs';
import { arrange, activityGroups } from './tree.mjs';
import { projectsOf, homesOf } from '../sessions/history.mjs';
import { readIndex, localDetails, sessionOptions } from '../sessions/local.js';
import { resolveSessions, terminalKind, agentKind } from '../sessions/identity.mjs';
import { openSession, managedId } from '../sessions/launch.mjs';
import { decodeLinkCommand } from '../sessions/links.mjs';
import { clearImport } from '../dialogs/selection.mjs';
import { config, save, SORTS, projectFolders, mark, shareMap } from '../preferences.js';
import { dialogButton, STATUS_WORD, icon, toolButton, statusBadge } from '../widgets.js';
import { recordPulse } from '../desk/pulse.js';
import SectionTabs, { focus, peek, isProjectPage, addProjectPage } from '../desk/tabs.js';
import { deskPage, openInbox, openSchedules, toggleHome, sidebarWidth, toggleSidebar, toggleActivity } from '../desk/pages.js';
import { AgentTitles } from '../sessions/titles.js';
import { popup, nameDialog, importDialog, addFolder, addProject, newSession, openPreview } from '../dialogs/open.js';
import Workspaces from './workspaces.js';
import SessionIndex from '../sessions/index.js';
import Drag from './drag.js';
import { pinnedRows, activityRows } from './rows.js';
import { sectionRows, archivedRows } from './sections.js';
import { renderRail } from './rail.js';


// zsh can add a Git segment after cd. Anything typed after that segment is still a draft.
const promptBase = text => text.replace(/ +git:\([^\s()]+\)(?: ✗)?$/, '');

function failedResume(k, index) {
  if (!index || !k?.pid || !k.created_ms || k.state !== 'live' || k.status || k.keep === false ||
      k.address.includes('/') || k.address !== focused()?.terminal || deskPage() !== 'work-body' ||
      k.foreground?.pid !== k.pid || !/^-?(zsh|bash|fish|sh)$/.test(k.foreground.name)) return;
  const total = terminalRows(k.address, 0, 0)?.total;
  if (!total) return;
  const count = Math.min(128, (k.rows ?? 100) + 8);
  const rows = terminalRows(k.address, Math.max(0, total - count), count)?.rows ?? [];
  const lines = [''];
  for (const row of rows) {
    const text = row.cells.map(c => c.text || ' ').join('');
    lines[lines.length - 1] += row.wrapped ? text : text.trimEnd();
    if (!row.wrapped) lines.push('');
  }
  const [command, error, prompt] = lines.filter(Boolean).slice(-3);
  if (!prompt || !error?.startsWith('Error:')) return;
  const match = command.match(/^(.+?) +(?:cd -- '.*' && )?codex --no-daemon resume ([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/);
  if (!match || promptBase(match[1]) !== promptBase(prompt)) return;
  return index.sessions.find(s => s.kind === 'codex' && s.id === match[2] && s.cwd === canon(k.foreground.cwd || k.cwd, index.links));
}

export class ProjectHome {
  render() {
    const t = theme(), s = spaces().find(s => s.id === props().project);
    if (!s) return div();
    const folder = config().folders[s.id] || s.folder;
    return v_flex().size_full().items_center().justify_center().gap(10).bg(t.background)
      .child(icon('folder', 28).text_color(t.dim))
      .child(div().max_w(460).truncate().text_size(22).font_semibold().text_color(t.foreground).child(s.name))
      .child(div().max_w(460).truncate().text_size(13).text_color(t.muted).tooltip(folder).child(folder))
      .child(dialogButton(t, 'project-new-session', 'New session', true, true,
        () => popup({ mode:'new-session', project:s.id, folder })).mt(10));
  }
}

export default class Sidebar extends Workspaces {
  // Herdr removes a space with its last tab, even on process exit. Keep a non-terminal page behind it.
  checkNew(cx) {
    super.checkNew(cx);
    if (!machines().some(m => !m.name && m.layout === 'ready')) return;
    const ps = panes(), pending = new Set();
    for (const w of spaces()) {
      if (w.machine) continue;
      if (w.tabs.length === 1 && ps.some(p => p.tab === w.tabs[0].id && p.terminal)) {
        pending.add(w.id);
        if (!this.pendingPages?.has(w.id)) addProjectPage(w.id);
      }
      for (const tab of w.tabs) {
        if (!tab.active && !tab.settled && isProjectPage(tab, ps)) run('tab.settle', { id:tab.id });
      }
    }
    this.pendingPages = pending;
  }
  init(p, cx) {
    super.init(p, cx);
    setShared(KEY + '.resuming', {});
    this.resumeSeq = 0;
    this.titles = new AgentTitles();
    const c = config(), ps = panes();
    for (const s of spaces()) c.folders[s.id] ??= projectFolder(s, ps);
    // Sessions now carry the agents: folds from before would hide them.
    if (!c.agentsInTree) { c.folded = {}; c.agentsInTree = true; }
    save(c);
    this.foldedRows = new Set();
    this.pointer = new Drag();
    this.startTracking(cx);
    this.shownHistory = {};
    cx.timer.every(1500, cx => this.checkResume(cx));
    this.sessions = new SessionIndex(() => this.ordered(), cx);
    cx.spawn(async cx => {
      for (;;) {
        const command = await nextCommand();
        if (command === 'home') toggleHome();
        else if (command.startsWith('pr-thread-')) this.openThread(command.slice(10), cx);
        else if (command.startsWith('open-')) {
          const target = decodeLinkCommand(command);
          if (target) this.openLink(target, cx);
        }
        else if (command === 'add-project') addProject(homeSection(config()), this.sessions.index);
        else if (command === 'restore') {
          const name = SectionTabs.restoreLast(config(), this.sessions.sessionPanes());
          notify({title:name ? 'Restored to tab bar' : 'No hidden tabs to restore',body:name ?? ''});
        }
        else if (command === 'unread') this.markCurrent();
        else if (command.startsWith('preview-past-')) {
          const past = this.sessions.index?.sessions.find(s => s.id === command.slice(13));
          if (past) openPreview({title:past.title,past});
        }
        else if (command.startsWith('preview-address-')) {
          const address = command.slice(16), agent = agents().find(a=>a.address===address);
          if (agent) openPreview({address,title:agentName(agent)}, this.sessions.sessionOf, this.sessions.index);
        }
        else if (command.startsWith('preview-')) this.previewTab(command.slice(8));
        else if (command === 'sidebar') toggleSidebar();
        else if (command === 'activity') toggleActivity();
        else if (command === 'new-section') nameDialog({});
        else if (command === 'import') importDialog();
        else if (command === 'clear-import') this.clearAll();
        else if (command === 'close-tab' || command === 'close-pane') {
          const tab = spaces().find(s => s.active)?.tabs.find(t => t.active);
          if (tab && !isProjectPage(tab, panes())) {
            if (command === 'close-pane' && tab.panes > 1) run('pane.close');
            else SectionTabs.close(tab.id);
          }
        }
        else if (command.startsWith('close-session-')) this.sessions.refreshIndex(cx, command.slice(14));
        else if (command === 'refresh') this.sessions.refreshIndex(cx);
        else if (command === 'browse') this.browse(cx);
        cx.notify();
      }
    });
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
    this.pointer.hovered = null;
  }
  // Its pane goes too, so the row moves to the archive now rather than at the next look.
  archiveLive(a) {
    const id = this.sessions.sessionOf[a.address];
    this.archiveSession(id, true);
    this.sessions.detach(a.address);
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
    this.pointer.hovered = null;
  }
  checkResume(cx) {
    const address = focused()?.terminal;
    const shell = address && terminals().find(k => k.address === address);
    const session = failedResume(shell, this.sessions.index);
    const prior = this.retry?.shell;
    if (session === this.retry?.session && (!session || (prior.address === address &&
        prior.pid === shell.pid && prior.created_ms === shell.created_ms))) return;
    this.retry = session && {session, shell};
    cx.notify();
  }
  retryActions(t) {
    const retry = this.retry;
    if (!retry || retry.shell.address !== focused()?.terminal || deskPage() !== 'work-body') return [];
    return [this.action('retry-resume', this.retrying ? 'Retrying…' : 'Retry resume',
      (_e, cx) => this.retryResume(retry, cx), 'terminal').text_color(t.accent).tooltip(retry.session.title)];
  }
  retryResume(retry, cx) {
    if (this.retrying || retry !== this.retry) return;
    const {session, shell} = retry;
    this.retrying = true;
    cx.notify();
    cx.spawn(async cx => {
      try {
        const index = await readIndex('resolve');
        const { details, missing } = await localDetails(shell.address);
        const live = details.find(k => k.address === shell.address);
        const { here, ambiguous } = resolveSessions(index.running, details, index.sessions, sessionOptions(index));
        const pane = panes().find(p => p.terminal && p.terminal === here[session.id]);
        if (live?.pid !== shell.pid || live.created_ms !== shell.created_ms || failedResume(live, index)?.id !== session.id) {
          notify({title:'Resume skipped',body:'The selected terminal or its input changed.',level:'warning'});
        } else if (pane) {
          focus(pane, cx);
        } else if (missing.size || ambiguous.has(session.id) || index.running[session.id]) {
          notify({title:'Resume skipped',body:'Could not confirm the session is closed. Check other terminals and apps.',level:'warning'});
        } else {
          const result = await hc(['send', shell.address, 'codex --no-daemon resume ' + session.id]);
          if (result.code !== 0) throw new Error();
          this.retry = null;
        }
      } catch {
        notify({title:'Could not retry resume',body:'Check the terminal before trying again.',level:'error'});
      }
      this.retrying = false;
      cx.notify();
    });
  }
  openThread(id, cx) {
    if (!/^[0-9a-f-]{36}$/.test(id)) return;
    const session = this.sessions.index?.sessions.find(s => s.kind === 'codex' && s.id === id);
    const pane = panes().find(p => p.terminal && p.terminal === this.sessions.here[id]);
    if (pane) focus(pane, cx);
    else if (session) this.resume(session);
    else notify({title:'Session not found', body:'Import the linked Codex session first.', level:'error'});
  }
  machineReady(machine = null) {
    const entry = machines().find(m => (machine ? m.name === machine : !m.name));
    return machine ? Boolean(entry && entry.layout !== 'loading') : entry?.layout === 'ready';
  }
  async waitForMachineReady(machine, seq, cx) {
    const deadline = Date.now() + 5000;
    for (let step = 0; step < 34 && !this.machineReady(machine); step++) {
      if (seq !== this.linkSeq) return false;
      if (Date.now() >= deadline) break;
      await (cx.sleep ? cx.sleep(150) : Promise.resolve());
    }
    return seq === this.linkSeq;
  }
  openTabLink(id) {
    const ps = panes();
    const tab = spaces().flatMap(s => s.tabs).find(t => t.id === id && !isProjectPage(t, ps));
    if (tab) SectionTabs.select(tab.id);
    else notify({ title: 'Session not found', body: 'That tab is no longer open.', level: 'error' });
  }
  openTerminalLink(address, cx) {
    const pane = panes().find(p => p.terminal === address);
    if (pane) focus(pane, cx);
    else if (terminals().some(k => k.address === address && k.state === 'live')) peek(address);
    else notify({ title: 'Terminal not found', body: 'That terminal is no longer open.', level: 'error' });
  }
  tryOpenSession(kind, id, cx, { allowResume = true } = {}) {
    const exact = this.sessions.index?.sessions.find(s => s.kind === kind && s.id === id);
    const other = !exact && this.sessions.index?.sessions.find(s => s.id === id);
    if (other) return 'mismatch';
    const ps = panes(), terms = terminals();
    const addr = this.sessions.here[id];
    const managedTerm = terms.find(k => !k.address.includes('/') && k.state === 'live' &&
      !this.sessions.sessionOf[k.address] && !this.sessions.checkedSessions?.has(k.address) &&
      managedId(k) === id);
    const pane = (addr && ps.find(p => p.terminal === addr))
      ?? (managedTerm && ps.find(p => p.terminal === managedTerm.address));
    if (pane) {
      const term = terms.find(k => k.address === pane.terminal);
      const liveKind = exact?.kind ?? (term ? terminalKind(term) : null) ?? agentKind(pane.program?.key);
      if (liveKind && liveKind !== kind) return 'mismatch';
      const key = `${kind}:${id}`;
      const resuming = shared(KEY + '.resuming') ?? {};
      const entry = resuming[key];
      if (entry) {
        if (entry.connecting || entry.busy) return 'opened';
        if (entry.overlay) {
          closeOverlay(entry.overlay);
          delete resuming[key];
          setShared(KEY + '.resuming', resuming);
        }
      }
      focus(pane, cx);
      return 'opened';
    }
    if (exact) {
      if (!allowResume) return 'miss';
      const active = shared(KEY + '.resuming')?.[`${kind}:${id}`];
      if (active?.connecting && Date.now() - active.at < 35000) return 'opened';
      this.resume(exact);
      return 'opened';
    }
    return 'miss';
  }
  openLink(target, cx) {
    const seq = (this.linkSeq = (this.linkSeq ?? 0) + 1);
    if (target.type === 'tab') {
      const machine = target.id.includes('/') ? target.id.split('/')[0] : null;
      if (this.machineReady(machine)) { this.openTabLink(target.id); return; }
      cx.spawn(async cx => {
        if (!await this.waitForMachineReady(machine, seq, cx)) return;
        this.openTabLink(target.id);
        cx.notify();
      });
      return;
    }
    if (target.type === 'terminal') {
      const machine = target.address.includes('/') ? target.address.split('/')[0] : null;
      if (this.machineReady(machine)) { this.openTerminalLink(target.address, cx); return; }
      cx.spawn(async cx => {
        if (!await this.waitForMachineReady(machine, seq, cx)) return;
        this.openTerminalLink(target.address, cx);
        cx.notify();
      });
      return;
    }
    if (target.type !== 'session') return;
    if (this.machineReady(null)) {
      const initial = this.tryOpenSession(target.kind, target.id, cx, { allowResume: Boolean(this.sessions.checkedSessions) });
      if (initial === 'opened') return;
      if (initial === 'mismatch') {
        notify({ title: 'Session not found', body: 'The linked session has a different agent type.', level: 'error' });
        return;
      }
    }
    cx.spawn(async cx => {
      if (!await this.waitForMachineReady(null, seq, cx)) return;
      try {
        const index = await readIndex('resolve');
        if (seq !== this.linkSeq) return;
        await this.sessions.readRunning(index.running, false, index);
        if (seq !== this.linkSeq) return;
      } catch (e) {
        console.log(`${MOD}: link lookup failed: ${e}`);
        if (seq !== this.linkSeq) return;
        notify({ title: 'Could not open session link', body: 'Could not check local sessions. Try again.', level: 'error' });
        cx.notify();
        return;
      }
      const result = this.tryOpenSession(target.kind, target.id, cx);
      if (result === 'mismatch') {
        notify({ title: 'Session not found', body: 'The linked session has a different agent type.', level: 'error' });
      } else if (result !== 'opened') {
        notify({ title: 'Session not found', body: 'That session is no longer available.', level: 'error' });
      }
      cx.notify();
    });
  }
  resume(s) {
    const c = config();
    const spec = openSession(s, { config:c, index:this.sessions.index, homes:homesOf(this.ordered(), this.sessions.index, projectFolders(), c) });
    const key = `${s.kind}:${s.id}`;
    const token = `${Date.now()}-${++this.resumeSeq}`;
    const resuming = shared(KEY + '.resuming') ?? {};
    resuming[key] = { token, overlay: null, connecting: true, at: Date.now() };
    setShared(KEY + '.resuming', resuming);
    const overlay = openOverlay({ mod: MOD, kind: 'dialog', modal: true, width: 760, height: 600,
      props: { mode: 'conversation', session: s, spec, resumeToken: token } });
    const latest = shared(KEY + '.resuming') ?? {};
    if (latest[key]?.token === token) {
      latest[key] = { ...latest[key], overlay };
      setShared(KEY + '.resuming', latest);
    }
  }
  // New projects get their section when they appear: the space comes after the command returns.
  // While a project is open its membership decides; its place remembers that after it closes.
  adopt(rows) {
    const c = config(), waiting = Object.entries(c.adding ?? {});
    let changed = false;
    if (this.sessions.index && c.places) {
      const roots = projectsOf(this.sessions.index,c).map(p => p.folder), folderOf = projectFolders();
      for (const { w, tree } of rows) {
        const root = tree || w.machine ? null : rootOf(canon(folderOf(w), this.sessions.index.links), roots);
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
  // For rows that start closed: projects without a space, and histories.
  toggleOpened(key) {
    const c = config(); c.opened = { ...c.opened, [key]: !c.opened?.[key] };
    if (!c.opened[key]) delete this.shownHistory[key];
    save(c);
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
        if (folder) addFolder(folder, section, this.sessions.index?.links ?? {});
      } catch (e) { notify({ title: 'Could not add project', body: String(e), level: 'error' }); }
      this.choosingFolder = false; cx.notify();
    });
  }
  markCurrent() {
    const f = focused(), address = panes().find(p => p.pane === f?.pane)?.terminal ?? f?.agent;
    if (!address || deskPage() !== 'work-body') return;
    const key = this.sessions.sessionOf[address] ?? address, on = !config().unread?.[key];
    mark(key, on);
    notify({ title: on ? 'Marked unread · Activity → Priority' : 'Marked read' });
  }
  previewTab(id) {
    const tab = spaces().flatMap(s => s.tabs).find(tab => tab.id === id), ps = this.sessions.sessionPanes();
    if (tab) openPreview({ title:sessionName(tab, ps), address:sessionLead(tab, ps)?.terminal }, this.sessions.sessionOf, this.sessions.index);
  }
  unfile(map, id) {
    const c = config();
    delete c[map][id];
    if (map === 'filedTabs' && c.filed) {
      for (const p of panes()) if (p.tab === id) delete c.filed[this.sessions.sessionOf[p.terminal]];
    }
    save(c);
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
          const c = config(), home = tree.sections.find(x => x.tabs.some(k => k.session.tab.id === a.tab) || x.loose?.some(s => s.live?.session.tab.id === a.tab)) ?? tree.sections.find(x => x.projects.some(p => p.row.w.tabs.some(tab => tab.id === a.tab)));
          c.folded[a.space] = false;
          if (a.pinned) c.folded.pinned = false;
          else if (home) c.folded[home.section.id] = false;
          save(c);
          focus(a, cx);
        })
        .child(statusBadge(t, { status: st }, true))
        .child(div().child(String(group.length)));
    });
  }
  action(id, text, action, glyph, primary = false) {
    const t = theme();
    return h_flex().id(id).h(30).flex_none().px(8).gap(9).items_center().rounded(7).cursor_pointer()
      .text_color(primary ? t.foreground : t.muted).hover(s => s.bg(t.hover).text_color(t.foreground))
      .on_click(action).child(icon(glyph)).child(div().min_w(0).truncate().child(text));
  }
  schedules() {
    const t = theme(), {count,attention,incomplete} = shared(SCHEDULES + '.summary') ?? {};
    return this.action('schedules', 'Schedules', () => openSchedules(), 'clock')
      .when(deskPage() === 'schedules-page', el => el.bg(t.selected).text_color(t.foreground))
      .child(div().flex_1())
      .child(div().tooltip(incomplete ? 'Some schedules could not be read' : 'Active schedules').text_size(12)
        .text_color(incomplete ? '#ed9a46' : t.dim).child(incomplete ? count+'+' : String(count ?? '')))
      .when(attention > 0, el => el.child(h_flex().id('schedules-attention').items_center().justify_center()
        .min_w(20).h(19).px(5).rounded(6).bg('#ed9a4620').text_color('#ed9a46').text_size(11.5).font_semibold()
        .tooltip('Schedules that need attention').accessibility_label('Show schedules that need attention')
        .on_click((_e,cx) => { cx.stop_propagation(); openSchedules('attention'); })
        .child(String(Number(attention)))));
  }
  render(cx) {
    // Keep the rows under the pointer stable, even if an agent changes rank mid-drag.
    if (this.pointer.held && this.snapshot) {
      if (!config().activity && sidebarWidth(layout()) >= 160) return this.sidebar(this.snapshot);
      this.pointer.endDrag(cx);
    }
    const t = theme(), now = Date.now(), raw = panes(), ordered = this.ordered();
    for (const row of ordered) {
      const w = row.w;
      if (!w.machine) row.w = { ...w, tabs:w.tabs.filter(tab => !isProjectPage(tab, raw)) };
    }
    this.adopt(ordered);
    const c = config();
    if (Boolean(c.activity) !== Boolean(this.snapshot?.activity)) this.pointer.hovered = null;
    this.syncColors();
    const live = agents(), terms = terminals();
    const visible = new Set(raw.map(p => p.terminal));
    const bound = this.sessions.reconcile(c, terms, visible);
    const titled = this.sessions.sessionPanes(raw, terms, c);
    this.sessions.trackTabs(c, titled, ordered);
    this.titles.refresh(live, now, cx);
    const list = live.map(a => this.titles.apply(a)), ps = titled.map(p => this.titles.apply(p));
    this.listed = new Map(list.map(a => [a.address, a.status]));
    for (const a of list) if (a.focused || a.status !== 'idle' || a.pinned) this.sessions.resting.delete(a.address);
    this.track(list, now);
    recordPulse(this.sessions, list, terms, now, visible);
    this.hold(list);
    const priority = c.sort === 'priority', since = a => this.since(a);
    const tree = arrange({ config: c, rows: ordered, agents: list, terminals: terms, rank: a => this.rank(a), since, priority },
      { index: this.sessions.index, folderOf: projectFolders(), bound, inHerdr: id => Boolean(this.sessions.here[id]) });
    // The tab strip and Home have separate local storage. Share only the
    // corrected labels of switched tabs, not a second session index.
    const titles = Object.fromEntries(titled.filter(p => p.linkedTitle).map(p => [p.terminal,p.linkedTitle]));
    shareMap('linkedTitles', titles);
    const overrides = {};
    for (const { section, projects, loose } of tree.sections) {
      for (const p of projects) if (p.row.tree) for (const tab of p.row.w.tabs) overrides[tab.id] = section.id;
      for (const s of loose ?? []) if (s.live) overrides[s.live.session.tab.id] = section.id;
    }
    shareMap('tabSections', overrides);
    shareMap('sessions', this.sessions.sessionOf);
    const byTerminal = new Map(terms.map(k => [k.address, k]));
    const paneByTerminal = new Map(raw.filter(p => p.terminal).map(p => [p.terminal, p]));
    const sessionById = new Map((this.sessions.index?.sessions ?? []).map(s => [s.id, s]));
    const sessionKinds = {};
    for (const [address, id] of Object.entries(this.sessions.sessionOf)) {
      const term = byTerminal.get(address);
      const kind = sessionById.get(id)?.kind
        ?? (term ? terminalKind(term) : null)
        ?? agentKind(paneByTerminal.get(address)?.program?.key);
      if (kind) sessionKinds[address] = kind;
    }
    shareMap('sessionKinds', sessionKinds);
    const width = sidebarWidth(layout());
    this.unread = c.unread;
    const current = focused()?.pane;
    const viewed = deskPage()==='work-body' && ps.find(p=>p.pane===current)?.terminal;
    if (viewed && this.lastViewed!==viewed && this.unread?.[this.sessions.sessionOf[viewed] ?? viewed]) mark(this.sessions.sessionOf[viewed] ?? viewed,false);
    this.lastViewed = viewed;
    const activity = c.activity && width >= 160
      ? activityGroups(tree, { now, ps, terminals: terms, since, sessionOf: this.sessions.sessionOf, states: this.sessions.states, unread: c.unread }) : null;
    setAgentOrder(activity ? activity.flatMap(g => g.items.filter(i => i.entry).map(i => i.entry.a.address)) : tree.order);

    const { keyOf, items } = tree;
    if (width < 160) return renderRail(this, t, tree, items, ps, overrides);
    const lead = new Map(ps.map(p => [p.tab, p.terminal]));
    const at = ({ tab, agents }, saved) => {
      const k = byTerminal.get(agents[0]?.a.address ?? lead.get(tab.id));
      if (saved && k?.turn === 0 && agents[0]?.a.status === 'idle') return saved.at;
      return Math.max(tab.changed_at ?? 0, k?.status_ms ?? k?.created_ms ?? 0, ...agents.map(({ a }) => a.since ?? since(a)));
    };
    const ctx = { config: c, colors: shared('space.colors') ?? {}, ps, list, terms, now, priority, width, shown: focused()?.agent,
      wide: width >= 280, keyOf, items, at, order: c.order?.sessions, shownHistory: this.shownHistory };
    const sort = SORTS.find(s => s.id === (priority ? 'priority' : 'manual'));
    this.snapshot = { t, tree, activity, ctx, sort };
    return this.sidebar(this.snapshot);
  }
  sidebar({ t, tree, activity, ctx, sort }) {
    const { list } = ctx;
    const rows = activity ? activityRows(this, t, activity, ctx) : [
      ...(tree.pinned.length ? pinnedRows(this, t, tree, ctx) : []),
      ...tree.sections.flatMap((entry, n) => sectionRows(this, t, entry, n === 0 && !tree.pinned.length, ctx)),
      ...archivedRows(this, t, tree.archived, ctx),
    ];
    return v_flex().id(KEY).relative().size_full().min_w(0).min_h(0).bg(t.chrome).text_size(13)
      .when(Boolean(this.pointer.held), el => el.on_window_mouse_move((e, cx) => this.pointer.follow(e, cx)))
      // Released outside the list, or carried out of the sidebar: nothing moves.
      .on_hover((on, cx) => { if (!on && this.pointer.held) this.pointer.endDrag(cx); })
      .on_mouse_up('left', (_e, cx) => { if (this.pointer.held) this.pointer.endDrag(cx); })
      .child(v_flex().flex_none().px(8).pt(4)
        .child(this.action('global-new-session', 'New session', () => newSession(this.sessions.index), 'square-pen', true))
        .children(this.retryActions(t))
        .child(this.action('pr-inbox', 'PR Inbox', openInbox, 'inbox')
          .when(deskPage() === 'pr-inbox', el => el.bg(t.selected).text_color(t.accent)))
        .child(this.schedules())
      )
      .when(!activity, el => el.child(h_flex().flex_none().h(30).mt(8).pl(11).pr(8).gap(2).items_center().border_t(1).border_color(t.border)
        .children(this.summary(t, tree))
        .child(div().flex_1())
        .child(toolButton('sort-sessions', sort.icon, () => popup({ mode: 'sort' }), `Sort and import · ${sort.label}`))))
      .child(v_flex().id(activity ? 'activity-list' : 'project-list').flex_1().min_h(0).overflow_y_scrollbar().px(8).pb(16)
        .when(Boolean(activity), el => el.mt(8).border_t(1).border_color(t.border))
        .on_mouse_up('left', (_e, cx) => { if (this.pointer.held) this.pointer.endDrag(cx, this.pointer.drop?.commit); })
        .children(rows)
        .when(!activity && list.length === 0, el => el.child(div().px(8).pt(12).text_size(12).text_color(t.dim).child('Agents appear under their session once they report a status. Older versions and agents inside tmux may not.'))))
      .when(this.pointer.held?.y != null, el => el.child(this.pointer.dragLabel(t, ctx.width)));
  }
}
