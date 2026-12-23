import { spaces, machines, panes, agents, terminals, focused, exec, hc, setShared } from 'herdr';
import { MOD, KEY } from '../profile.mjs';
import { closeTab } from '../desk/tabs.js';
import { projectSection } from '../model.mjs';
import { keepClosed } from './history.mjs';
import { terminalKind, threadTitle, resolveSessions } from './identity.mjs';
import { managedId, reporting, idleCandidate, emptyPrompt } from './launch.mjs';
import { config, save } from '../preferences.js';
import { readIndex, localDetails, bindingsKey, sessionOptions, currentTarget } from './local.js';
import { KIND } from './titles.js';

const INDEX_EVERY = 300000;

export default class SessionIndex {
  constructor(ordered, cx) {
    this.ordered = ordered;
    this.index = JSON.parse(localStorage.getItem('import') ?? 'null');
    this.running = {};
    this.states = {};
    this.here = {};
    this.sessionOf = {};
    this.asked = {};
    this.resting = new Map();
    this.refreshIndex(cx);
    cx.timer.every(30000, cx => { cx.notify(); this.pollSessions(cx); this.idleSweep(cx); });
    cx.timer.every(5000, cx => this.syncSessions(cx));
    cx.timer.every(60000, cx => this.refreshIfDue(cx));
  }

  setIndex(index) {
    this.index = index;
    this.running = index.running;
    localStorage.setItem('import', JSON.stringify(index));
  }
  attachedProgram(pane) {
    const id = this.sessionOf[pane?.terminal];
    return id && KIND[this.index?.sessions.find(s => s.id === id)?.kind];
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
    this.checkedSessions = new Map(details.map(k => [k.address, {pid:k.pid, created:k.created_ms, fg:k.foreground?.pid}]));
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
      catch (e) { console.log(`${MOD}: sessions not refreshed: ${e}`); }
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
      catch (e) { console.log(`${MOD}: index not refreshed: ${e}`); }
      finally { this.refreshingSessions--; }
      if (!before || before !== target()) return;
      const mine = new Set(panes().filter(p => p.tab === closing).map(p => p.terminal));
      const uncertain = !missing || terminals().some(k => mine.has(k.address) &&
        (missing.has(k.address) || ((k.reported || k.turn > 0) && terminalKind(k) && !this.sessionOf[k.address])));
      closeTab(closing, uncertain);
    });
  }
  // An agent that just started isn't in the index yet, and can't be archived until it is.
  // Some never will be (automations aren't listed): a few tries each, then the slow refresh.
  refreshIfDue(cx) {
    const unknown = agents().filter(a => Object.values(KIND).some(k => k.icon === a.program?.icon) && !this.sessionOf[a.address]
      && (this.asked[a.address] = (this.asked[a.address] ?? 0) + 1) <= 3);
    if (unknown.length || Date.now() - this.indexedAt > INDEX_EVERY) this.refreshIndex(cx);
  }
  // A close request can be cancelled. Wait for the tab, pane or agent to leave.
  trackTabs(c, ps, rows = this.ordered()) {
    if (!this.index || !machines().some(m => !m.name && m.layout === 'ready')) return;
    const next = new Map(), present = new Map();
    const live = new Map(terminals().filter(k => k.state === 'live').map(k => [k.address,k]));
    for (const w of spaces()) {
      if (w.machine) continue;
      const row = rows.find(r => r.w.id === w.id) ?? {w};
      for (const tab of w.tabs) {
        const prior = this.trackedTabs?.get(tab.id);
        const mine = ps.filter(p => p.tab === tab.id && p.terminal && !p.terminal.includes('/'));
        present.set(tab.id, mine);
        // A tab can outlive all its panes for a frame.
        if (!mine.length && prior) { next.set(tab.id, prior); continue; }
        const owners = new Map();
        const selected = prior?.selected ?? new Set();
        for (const { terminal } of mine) {
          const id = this.sessionOf[terminal] ?? (!live.has(terminal) && prior?.owners.get(terminal));
          if (!id) continue;
          owners.set(terminal, id);
          if (c.picks?.sessions?.[id]) selected.add(id);
        }
        if (!owners.size) continue;
        const name = tab.named && mine.length === 1 && !mine[0].linkedTitle && tab.name !== mine[0].program?.name ? tab.name : null;
        next.set(tab.id, {tab:tab.id, space:w.id, folder:c.folders[w.id] || w.folder || mine[0].cwd,
          section:projectSection(c,row,rows), owners, selected, name, at:tab.changed_at});
      }
    }
    let changed = false;
    for (const [tab, prior] of this.trackedTabs ?? []) {
      const mine = present.get(tab);
      if (mine && !mine.length) continue;
      const ids = [];
      for (const [address,id] of prior.owners) {
        if (prior.selected.has(id) && !c.picks?.sessions?.[id]) continue;
        if (ps.some(p => p.terminal === this.here[id])) continue;
        const pane = mine?.find(p => p.terminal === address), k = live.get(address);
        if (pane && !(pane.program?.shell && k?.foreground?.pid === k?.pid && k?.pid)) continue;
        ids.push(id);
      }
      if (ids.length && keepClosed(c, this.index, { ...prior, ids, partial:!!mine })) changed = true;
    }
    this.trackedTabs = next;
    if (changed) save(c);
  }
  // Only dedicated resume processes, never the shell behind a user-created tab.
  canRelease(address, id) {
    const c = config();
    return this.sessionOf[address] === id && c.picks?.sessions?.[id] && !c.unread?.[id] &&
      !c.historyPins?.[id] && !this.index?.sessions.find(s => s.id === id)?.pinned;
  }
  idleSweep(cx, now = Date.now()) {
    const terms = terminals(), list = agents(), current = focused();
    for (const [address] of this.resting) if (!terms.some(k => k.address === address)) this.resting.delete(address);
    for (const k of terms) {
      const a = list.find(a => a.address === k.address), id = managedId(k);
      if (!id) continue;
      if (!idleCandidate(k, a, terms, current) || !this.canRelease(k.address, id)) {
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
      cx.spawn(async () => {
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
              || term?.pid !== k.pid || term.turn !== k.turn || !idleCandidate(term, agent, all, focused())
              || agent.since !== last.since || agent.pane !== a.pane || !this.canRelease(k.address, id)) return;
          // End only our --rm process. Closing the last pane would prompt to close the entire space.
          await hc(['kill', k.address, '--json']);
          this.indexedAt = 0;
        } catch { /* Unconfirmed idle sessions stay open. */ }
      });
    }
  }

  detach(address) {
    const id = this.sessionOf[address];
    delete this.here[id];
    delete this.running[id];
    delete this.sessionOf[address];
  }
  reconcile(c, terms, visible) {
    const bound = {};
    for (const address of Object.values(this.here)) if (!visible.has(address)) this.detach(address);
    for (const k of terms) {
      if (!visible.has(k.address)) continue;
      const checked = this.checkedSessions?.get(k.address);
      if (checked && ((k.pid && checked.pid !== k.pid) || (k.created_ms && checked.created !== k.created_ms) ||
          (checked.fg && k.foreground?.pid && checked.fg !== k.foreground.pid))) {
        this.detach(k.address);
        this.checkedSessions.delete(k.address);
      }
      const launched = managedId(k), known = this.sessionOf[k.address];
      if (launched && (known || !this.checkedSessions?.has(k.address))) {
        const id = known ?? launched;
        bound[k.address] = id;
        this.here[id] = k.address; this.sessionOf[k.address] = id;
      } else if (known && (c.kept?.[known] || c.filed?.[known])) bound[k.address] = known;
    }
    return bound;
  }
}
