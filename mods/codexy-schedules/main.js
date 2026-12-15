// Two copies of one mod. A zero-height block in the layout keeps the clock; opened as a popup (the
// sidebar's Schedules row, cmd-shift-s) it lists what Codex and Claude Code have scheduled. Tasks made
// here and the Codex app's can be changed; Claude's are read.
import { View, div, svg, image } from 'gpui-kit';
import { v_flex, h_flex, InputState, Input, TextareaState, Textarea } from 'gpui-base';
import { checking, agents, panes, exec, readTextFile, writeTextFile, appHome, theme, run, props, closeOverlay, notify, shared, setShared } from 'herdr';
import * as m from './model.mjs';

const TICK = 30000, SCAN_EVERY = 120000, PANEL_REFRESH = 20000, PANEL_HEIGHT = 640;
const DIR = () => `${appHome()}/codexy-schedules`;
const FILE = () => `${DIR()}/tasks.json`;
const INBOX = () => `${DIR()}/inbox`;
const SCAN = () => `${appHome()}/mods/codexy-schedules/scan.py`;
const OPS = () => `${appHome()}/mods/codexy-schedules/codex_ops.py`;
const ICON = { codex: 'icons/codex.svg', claude: 'icons/claude.svg' };
const FILTERS = [['all', 'All'], ['codex', 'Codex'], ['claude', 'Claude Code']];
const PRESETS = [['Every 30 min', '30m'], ['Hourly', '1h'], ['Daily 09:00', '0 9 * * *'], ['Weekdays 09:00', '0 9 * * 1-5']];
const SUMMARY = 'codexy-schedules.summary';

async function load() {
  const text = await readTextFile(FILE());
  return { text, tasks: text === null ? [] : JSON.parse(text).tasks ?? [] };
}

// Every change goes through here. writeTextFile refuses a stale snapshot, so the clock and the
// panel can't lose each other's edits. `edit` returns the new list, or null to leave it alone.
async function change(edit) {
  for (let attempt = 0; ; attempt++) {
    const { text, tasks } = await load();
    const next = edit(tasks);
    if (next === null) return null;
    try {
      await writeTextFile(FILE(), JSON.stringify({ version: 1, tasks: next }, null, 2), text);
      return next;
    } catch (e) {
      if (attempt >= 3) throw e;
    }
  }
}

async function update(id, edit) {
  const saved = await change(tasks => {
    const task = tasks.find(t => t.id === id);
    const next = task && edit(task);
    return next ? tasks.map(t => t === task ? next : t) : null;
  });
  return saved?.find(t => t.id === id);
}

async function python(...args) {
  const r = await exec('python3', ['-I', SCAN(), ...args]);
  if (r.code !== 0) throw new Error(r.stderr.trim() || `scan.py exited ${r.code}`);
  return JSON.parse(r.stdout);
}

// Changes a Codex app automation. A refusal comes back as the error's message.
async function codexOp(...args) {
  const r = await exec('python3', ['-I', OPS(), ...args]);
  if (r.code !== 0) throw new Error(r.stderr.trim() || `codex_ops.py exited ${r.code}`);
  return JSON.parse(r.stdout);
}

async function pendingFor(thread) {
  try { return (await python('pending', thread)).pending; } catch { return null; }
}

async function nameOf(thread) {
  try { return (await python('thread', thread)).name; } catch { return null; }
}

// Claims the run on disk, then sends it. `force` is Run now, which goes even if it isn't due.
async function deliver(id, force) {
  const now = Date.now(), runId = now.toString(36);
  const task = await update(id, t =>
    force || m.decide(t, now, null, 0).action === 'deliver' ? m.claim(t, now, runId) : null);
  if (!task) return;
  const live = m.agentFor(task, agents()) !== null;
  let result = 'queued', detail = null;
  try {
    const r = await exec('codex', ['queue', '--thread', task.thread, '--message', m.heartbeat(task, now), '--resume']);
    if (r.code !== 0) { result = 'failed'; detail = (r.stderr || r.stdout).trim().slice(0, 300); }
  } catch (e) {
    result = /tim(e|ed) ?out/i.test(String(e)) ? 'unknown' : 'failed';
    detail = String(e).slice(0, 300);
  }
  await update(id, t => m.record(t, runId, result, detail));
  if (result === 'failed') notify({ title: `Schedule failed: ${task.name}`, body: detail ?? undefined, level: 'error' });
  else if (result === 'unknown') notify({ title: `Delivery unconfirmed: ${task.name}`, body: detail, level: 'warning' });
  else if (!live) notify({
    title: `Running in the background: ${task.name}`,
    body: 'No terminal is showing this session. Click to open it.',
    level: 'info',
    action: { name: 'tab.new', args: { name: task.threadName ?? task.name, argv: ['codex', 'resume', task.thread], ...(task.cwd ? { folder: task.cwd } : {}) } },
  });
}

export default class Schedules extends View {
  init(_props, cx) {
    if (props()?.overlay !== undefined) this.initPanel(cx);
    else if (!checking()) this.initClock(cx);
  }

  // The clock: lives in the layout's block for as long as the layout shows.

  initClock(cx) {
    this.scan = null;
    this.scannedAt = 0;
    cx.spawn(async cx => {
      await exec('mkdir', ['-p', INBOX()]);
      await this.tick(cx);
    });
    cx.timer.every(TICK, cx => { cx.spawn(cx => this.tick(cx)); });
  }

  async tick(cx) {
    if (this.ticking) return;
    this.ticking = true;
    try {
      await this.takeInbox();
      const now = Date.now();
      const { tasks } = await load();
      await this.housekeep(tasks, now);
      for (const t of tasks) await this.step(t);
      if (now - this.scannedAt >= SCAN_EVERY) {
        this.scannedAt = now;
        this.scan = await python('all').catch(() => this.scan);
      }
      this.publish((await load()).tasks);
    } catch (e) {
      console.log(`schedules: ${e}`);
    } finally {
      this.ticking = false;
    }
  }

  async housekeep(tasks, now) {
    const stale = t => t !== m.settle(t, now) || m.decide(t, now, null, 0).action === 'expire';
    if (!tasks.some(stale)) return;
    await change(list => list.map(t => {
      const settled = m.settle(t, now);
      return m.decide(settled, now, null, 0).action === 'expire' ? { ...settled, status: 'expired' } : settled;
    }));
  }

  async step(t) {
    const now = Date.now();
    if (m.decide(t, now, null, 0).action !== 'deliver') return;
    const name = await nameOf(t.thread) ?? t.threadName ?? null;
    if (name !== (t.threadName ?? null)) await update(t.id, x => ({ ...x, threadName: name }));
    const agent = m.agentFor(t, agents(), name);
    const pending = await pendingFor(t.thread);
    const { action, reason } = m.decide(t, now, agent, pending);
    const current = x => x.nextRunAt === t.nextRunAt && x.status === 'active';
    if (action === 'deliver') await deliver(t.id);
    else if (action === 'skip') {
      if (!await update(t.id, x => current(x) ? m.skip(x, now, reason) : null)) return;
      notify({ title: `Schedule skipped: ${t.name}`, body: reason, level: 'warning', ...(agent ? { action: { name: 'agent.focus', args: { terminal: agent.address } } } : {}) });
    } else if (action === 'defer' && t.deferred !== reason) await update(t.id, x => current(x) ? { ...x, deferred: reason } : null);
  }

  // Agents ask for schedules by dropping a file here; see the codexy-schedule skill.
  async takeInbox() {
    const r = await exec('ls', ['-1', INBOX()]);
    if (r.code !== 0) return;
    for (const name of r.stdout.split('\n').filter(n => n.endsWith('.json'))) {
      const path = `${INBOX()}/${name}`;
      const now = Date.now();
      const id = `a${name.replace(/\.json$/, '').replace(/[^\w-]/g, '')}`;
      let entry = null, error = null;
      try { entry = JSON.parse(await readTextFile(path)); } catch { error = 'It was not valid JSON'; }
      if (entry?.op === 'delete') {
        await change(tasks => tasks.some(t => t.id === entry.id) ? tasks.filter(t => t.id !== entry.id) : null);
        notify({ title: 'An agent deleted a schedule', body: String(entry.id), level: 'info' });
      } else {
        error = error ?? m.taskError(entry, now);
        if (error) notify({ title: 'A schedule from an agent was refused', body: `${name}: ${error}`, level: 'error' });
        else {
          const { thread, name: title, schedule, prompt, cwd, terminal } = entry;
          const task = m.newTask({ thread, name: title, schedule, prompt, cwd, terminal, threadName: await nameOf(thread), createdBy: 'agent' }, now, id);
          await change(tasks => tasks.some(t => t.id === id) ? null : [...tasks, task]);
          notify({
            title: `An agent scheduled: ${task.name}`,
            body: `${m.describeSchedule(task.schedule)}, next at ${m.clockTime(task.nextRunAt, now)}, for 7 days. It runs with that agent's permissions, unattended.`,
            level: 'warning',
            action: { name: 'mod.open', args: { name: 'codexy-schedules' } },
          });
        }
      }
      await exec('rm', ['-f', path]);
    }
  }

  // What the sidebar's Schedules row shows. Setting it redraws every mod, so only when it changed.
  publish(tasks) {
    const count = m.buildRows(tasks, this.scan, Date.now()).filter(r => r.state === 'active').length;
    const attention = tasks.some(t => t.runs?.[0]?.result === 'failed' || t.pausedBy === 'failures');
    const old = shared(SUMMARY);
    if (old?.count !== count || old?.attention !== attention) setShared(SUMMARY, { count, attention });
  }

  // The panel: a popup, started fresh each time it opens.

  initPanel(cx) {
    this.view = 'list';
    this.filter = 'all';
    this.open = null;
    this.showPaused = false;
    this.confirming = null;
    this.tasks = [];
    this.scan = null;
    this.index = {};
    this.selected = null;
    this.formError = null;
    this.name = InputState.new({ placeholder: 'Optional; the first line of the message if empty' });
    this.when = InputState.new({ value: '30m', placeholder: '30m, 2h, 1d, or 0 9 * * 1-5' });
    this.message = TextareaState.new({ placeholder: 'What to send into the session each time', rows: 4 });
    this.when.on('change', (_e, cx) => { this.formError = null; cx.notify(); });
    this.editName = InputState.new({ placeholder: 'Name' });
    this.editWhen = InputState.new({ placeholder: '30m, 2h, 1d, 0 9 * * 1-5, or an RRULE' });
    this.editBody = TextareaState.new({ placeholder: 'What to send into the session each time', rows: 15 });
    this.editWhen.on('change', (_e, cx) => { this.formError = null; cx.notify(); });
    cx.spawn(cx => this.reload(cx));
    cx.timer.every(PANEL_REFRESH, cx => { if (this.view === 'list') cx.spawn(cx => this.reload(cx)); });
  }

  async reload(cx) {
    try {
      const [{ tasks }, scan] = await Promise.all([load(), python('all')]);
      Object.assign(this, { tasks, scan, loadError: null, loaded: true });
    } catch (e) {
      Object.assign(this, { loadError: String(e), loaded: true });
    }
    cx.notify();
  }

  async act(cx, work) {
    try { await work(); } catch (e) { notify({ title: 'Schedules', body: String(e), level: 'error' }); }
    await this.reload(cx);
  }

  async openForm(cx) {
    this.view = 'new';
    this.formError = null;
    const names = agents().filter(m.isCodex).map(a => m.threadName(a.title)).filter(Boolean);
    cx.notify();
    try { this.index = await python('threads', JSON.stringify(names)); } catch { this.index = {}; }
    const options = this.sessionOptions();
    const focused = agents().find(a => a.focused)?.address;
    this.selected = options.length === 1 ? options[0] : options.find(o => o.terminal === focused) ?? null;
    cx.notify();
  }

  // One row per thread a running Codex terminal could be on. A name that several threads share
  // gets a row each, so the person chooses rather than this guessing.
  sessionOptions() {
    const options = [];
    for (const c of m.sessionChoices(agents(), this.index)) {
      const cwd = panes().find(p => p.terminal === c.address)?.cwd ?? null;
      for (const th of c.threads) {
        options.push({ key: `${c.address}:${th.id}`, terminal: c.address, thread: th.id, name: c.name, space: c.space, cwd, updated: c.threads.length > 1 ? th.updated_at : null });
      }
    }
    return options;
  }

  async create(cx) {
    const now = Date.now(), s = this.selected;
    const schedule = this.when.value().trim(), prompt = this.message.value().trim();
    this.formError = !s ? 'Pick a session' : !prompt ? 'Write what to send' : m.scheduleError(schedule, now);
    if (this.formError) { cx.notify(); return; }
    const task = m.newTask({ name: this.name.value(), schedule, prompt, thread: s.thread, terminal: s.terminal, threadName: s.name, cwd: s.cwd }, now, `p${now.toString(36)}`);
    try { await change(tasks => [...tasks, task]); }
    catch (e) {
      this.formError = String(e.message ?? e);
      cx.notify();
      return;
    }
    this.view = 'list';
    this.open = `herdr:${task.id}`;
    this.name.set_value('');
    this.message.set_value('');
    await this.reload(cx);
  }

  // One form for three jobs. `mode` is edit (of whichever kind of task) or takeover.
  openEdit(cx, row, mode) {
    const codex = row.codex;
    const schedule = codex ? m.scheduleFromRrule(codex.rrule) : row.schedule;
    const when = mode === 'takeover' ? schedule ?? '' : schedule ?? String(codex?.rrule ?? '').replace(/\n/g, ' ');
    this.editing = { row, mode, when };
    this.formError = null;
    this.quiet = codex?.notification_policy === 'failed_runs_only';
    this.editName.set_value(row.name);
    this.editBody.set_value(row.prompt ?? '');
    this.editBody.set_rows(mode === 'takeover' ? 11 : 13);
    this.editWhen.set_value(when);
    this.view = 'edit';
    cx.notify();
  }

  // Left as it was, a Codex task's rule stays word for word, whatever the form showed it as.
  editedRule(when) {
    const { row, when: shown } = this.editing;
    return when === shown ? row.codex.rrule : m.rruleFromSchedule(when);
  }

  closeEdit(cx) {
    this.view = 'list';
    this.editing = null;
    this.formError = null;
    cx.notify();
  }

  // What the form would do, or the reason it can't. The schedule rules differ: Herdr's clock has its
  // five-minute floor, and a rule the Codex app runs is the app's to judge.
  editProblem() {
    const { row, mode } = this.editing, now = Date.now();
    const when = this.editWhen.value().trim(), prompt = this.editBody.value().trim();
    if (!prompt) return 'Write what to send';
    if (!when) return 'Say when';
    if (mode === 'edit' && row.codex) return this.editedRule(when) ? null : 'Use 5m, 2h, 1d, a daily or weekly cron line, or an RRULE';
    return m.scheduleError(when, now);
  }

  async saveEdit(cx) {
    const { row, mode } = this.editing, now = Date.now();
    this.formError = this.editProblem();
    if (this.formError) { cx.notify(); return; }
    const name = this.editName.value().trim(), prompt = this.editBody.value().trim(), when = this.editWhen.value().trim();
    try {
      if (mode === 'takeover') await this.takeOver(row.codex, { name, prompt, schedule: when }, now);
      else if (row.codex) {
        await codexOp('edit', row.id, row.codex.sha, JSON.stringify({
          name: name || row.name, prompt,
          rrule: this.editedRule(when),
          notification_policy: this.quiet ? 'failed_runs_only' : null,
        }));
      } else await update(row.id, x => m.editTask(x, { name, prompt, schedule: when }, now));
    } catch (e) {
      this.formError = String(e.message ?? e);
      cx.notify();
      return;
    }
    this.closeEdit(cx);
    await this.reload(cx);
  }

  // The Herdr task is written first: if pausing the original then fails, it's taken back out, and
  // nothing runs twice either way.
  async takeOver(a, input, now) {
    const task = m.takeover(a, input, now, `c${now.toString(36)}`);
    await change(tasks => [...tasks, task]);
    try {
      await codexOp('pause', a.id, a.sha);
    } catch (e) {
      await change(tasks => tasks.filter(x => x.id !== task.id));
      throw e;
    }
    this.open = `herdr:${task.id}`;
  }

  // The original carries on in the state this task was in, and the Herdr task goes.
  async handBack(r) {
    if (r.state === 'active') await codexOp('resume', r.from.id, r.original.sha);
    await change(tasks => tasks.filter(x => x.id !== r.id));
    this.open = `codex:${r.from.id}`;
  }

  async runCodex(r) {
    const held = m.heldBy(r.codex, agents());
    const { via } = await codexOp('run', r.id);
    notify({
      title: `Run now: ${r.name}`,
      body: via === 'app' ? 'The Codex app starts it in about 30 seconds.'
        : held ? `Sent to the terminal showing this thread, ${held.address}.`
        : 'Queued. It starts once the thread is free.',
      level: 'info',
    });
  }

  renderPanel() {
    const t = theme();
    const body = this.view === 'new' ? this.renderForm() : this.view === 'edit' ? this.renderEdit() : this.renderList();
    return v_flex().id('schedules-panel').w_full().h(PANEL_HEIGHT).min_h(0).bg(t.popover).text_color(t.foreground).text_size(12.8).child(body);
  }

  smallButton(id, text, action, primary) {
    const t = theme();
    return h_flex().id(id).h(26).px(10).items_center().flex_none().rounded(7).border_1().text_size(12).font_medium().cursor_pointer()
      .border_color(primary ? t.solid : t.input).bg(primary ? t.solid : t.raised).text_color(primary ? t.solid_foreground : t.foreground)
      .hover(s => s.opacity(0.88)).on_click(action).child(text);
  }

  renderList() {
    const t = theme(), now = Date.now();
    const rows = m.buildRows(this.tasks, this.scan, now);
    const count = key => rows.filter(r => r.state === 'active' && (key === 'all' || r.agent === key)).length;
    const shown = rows.filter(r => this.filter === 'all' || r.agent === this.filter);
    const active = shown.filter(r => r.state === 'active'), resting = shown.filter(r => r.state !== 'active');
    const errors = [...(this.scan?.errors ?? []), ...(this.loadError ? [this.loadError] : [])];
    return v_flex().size_full().min_h(0)
      .child(h_flex().h(46).pl(16).pr(10).gap(8).items_center().flex_none()
        .child(div().flex_1().text_size(14.5).font_semibold().child('Schedules'))
        .child(this.smallButton('new', 'New', (_e, cx) => { cx.spawn(cx => this.openForm(cx)); }, true)))
      .child(h_flex().px(12).pb(8).gap(4).flex_none().border_b(1).border_color(t.border).children(FILTERS.map(([key, label]) =>
        h_flex().id(`filter-${key}`).h(26).px(9).gap(6).items_center().rounded(7).cursor_pointer().text_size(12)
          .text_color(this.filter === key ? t.foreground : t.muted).when(this.filter === key, el => el.bg(t.selected))
          .hover(s => s.bg(t.hover)).on_click((_e, cx) => { this.filter = key; cx.notify(); })
          .child(label).child(div().text_size(11).text_color(t.dim).child(String(count(key)))))))
      .child(v_flex().id('schedules-list').flex_1().min_h(0).p(6).overflow_y_scrollbar()
        .when(!this.loaded, el => el.child(div().p(10).text_color(t.dim).child('Reading schedules…')))
        .when(this.loaded && shown.length === 0, el => el.child(div().p(10).text_color(t.dim).child('Nothing scheduled here.')))
        .children(active.map(r => this.renderRow(r, now)))
        .when(resting.length > 0, el => el
          .child(h_flex().id('paused-toggle').h(30).mt(4).px(10).gap(6).items_center().flex_none().rounded(7).cursor_pointer().text_size(11.5).text_color(t.dim)
            .hover(s => s.bg(t.hover)).on_click((_e, cx) => { this.showPaused = !this.showPaused; cx.notify(); })
            .child(svg(`mods/workspace-chrome/chevron-${this.showPaused ? 'down' : 'right'}.svg`).size(12).flex_none())
            .child(`Paused or expired (${resting.length})`))
          .when(this.showPaused, el => el.children(resting.map(r => this.renderRow(r, now))))))
      .when(errors.length > 0, el => el.child(div().px(14).py(6).flex_none().text_size(11).text_color(t.blocked).child(errors.join('; '))))
      .when(this.filter !== 'codex', el => el.child(div().px(14).py(8).flex_none().border_t(1).border_color(t.border).text_size(11).text_color(t.dim)
        .child('Claude cloud routines (/schedule) aren’t stored on this machine, so they aren’t listed.')));
  }

  renderRow(r, now) {
    const t = theme(), open = this.open === r.key;
    const lateColor = r.failed || m.isLate(r, now) ? t.blocked : r.state === 'active' ? t.muted : t.dim;
    return v_flex().flex_none().rounded(8).when(open, el => el.bg(t.raised))
      .child(h_flex().id(`row-${r.key}`).h(44).px(10).gap(10).items_center().flex_none().rounded(8).cursor_pointer()
        .hover(s => s.bg(t.hover)).on_click((_e, cx) => { this.open = open ? null : r.key; this.confirming = null; cx.notify(); })
        .child(image(ICON[r.agent]).size(16).flex_none().opacity(r.state === 'active' ? 1 : 0.5))
        .child(v_flex().flex_1().min_w(0).gap(1)
          .child(div().truncate().text_color(r.state === 'active' ? t.foreground : t.muted).child(r.name))
          .child(div().truncate().text_size(11).text_color(t.dim).child(`${r.when} · ${r.source}`)))
        .when(r.failed, el => el.child(div().size(6).rounded_full().flex_none().bg(t.blocked)))
        .child(div().flex_none().text_size(11.5).text_color(lateColor).child(m.nextLabel(r, now))))
      .when(open, el => el.child(this.renderDetails(r, now)));
  }

  renderDetails(r, now) {
    const t = theme();
    const fact = (label, value) => h_flex().gap(8).items_start()
      .child(div().w(64).flex_none().text_color(t.dim).child(label)).child(div().flex_1().min_w(0).text_color(t.muted).child(String(value)));
    const facts = [];
    if (r.target) facts.push(fact(r.source === 'Claude app' ? 'Runs in' : 'Session', r.target));
    if (r.cwd && r.cwd !== r.target) facts.push(fact('Folder', r.cwd));
    if (r.next) facts.push(fact('Next', m.clockTime(r.next, now)));
    if (r.last) facts.push(fact('Last', m.clockTime(r.last, now)));
    if (r.own && r.state === 'active' && r.expiresAt) facts.push(fact('Stops', m.clockTime(r.expiresAt, now)));
    if (r.deferred) facts.push(fact('Waiting', r.deferred));
    if (r.note) facts.push(fact('Note', r.note));
    const held = r.codex ? m.heldBy(r.codex, agents()) : null;
    if (held && r.state === 'active') facts.push(fact('Note', `This thread is open in ${held.address}, and a thread has one writer, so the Codex app can’t run it until that closes. Run now still reaches it, or use Run in Herdr.`));
    const run0 = r.runs?.[0];
    if (run0) facts.push(fact('Result', `${run0.result}${run0.detail ? `: ${run0.detail}` : ''}`));
    return v_flex().px(12).pt(2).pb(12).gap(8).text_size(11.5)
      .child(v_flex().gap(3).children(facts))
      .when(r.own, el => el.child(this.renderActions(r)))
      .when(Boolean(r.codex) && !r.codex.hosted, el => el.child(this.renderCodexActions(r)))
      .when(Boolean(r.prompt), el => el.child(div().id(`prompt-${r.key}`).p(8).rounded(7).bg(t.background).border_1().border_color(t.border).text_color(t.muted).child(r.prompt)));
  }

  renderActions(r) {
    const live = m.agentFor(r, agents());
    const deleting = this.confirming === r.key;
    return h_flex().gap(6).pt(2)
      .child(this.smallButton(`run-${r.id}`, 'Run now', (_e, cx) => { cx.spawn(cx => this.act(cx, () => deliver(r.id, true))); }))
      .child(r.state === 'active'
        ? this.smallButton(`pause-${r.id}`, 'Pause', (_e, cx) => { cx.spawn(cx => this.act(cx, () => update(r.id, m.pause))); })
        : this.smallButton(`resume-${r.id}`, 'Resume', (_e, cx) => { cx.spawn(cx => this.act(cx, () => update(r.id, x => m.resume(x, Date.now())))); }))
      .child(this.smallButton(`edit-${r.id}`, 'Edit', (_e, cx) => this.openEdit(cx, r, 'edit')))
      .when(Boolean(live), el => el.child(this.smallButton(`go-${r.id}`, 'Go to session', () => { closeOverlay(props().overlay); run('agent.focus', { terminal: live.address }); })))
      .when(Boolean(r.original), el => el.child(this.smallButton(`back-${r.id}`, 'Back to Codex', (_e, cx) => { cx.spawn(cx => this.act(cx, () => this.handBack(r))); })))
      .child(div().flex_1())
      .child(this.smallButton(`delete-${r.id}`, deleting ? (r.from ? 'Really delete here' : 'Really delete') : 'Delete', (_e, cx) => {
        if (!deleting) { this.confirming = r.key; cx.notify(); return; }
        this.confirming = null;
        cx.spawn(cx => this.act(cx, () => change(tasks => tasks.filter(x => x.id !== r.id))));
      }));
  }

  // The same choices as the Codex app's own, plus handing the task to Herdr's clock. A file the app
  // can't read can only be fixed or removed.
  renderCodexActions(r) {
    const a = r.codex, deleting = this.confirming === r.key;
    const op = (id, text, work) => this.smallButton(`${id}-${r.id}`, text, (_e, cx) => { cx.spawn(cx => this.act(cx, work)); });
    return h_flex().gap(6).pt(2).flex_wrap()
      .when(a.broken, el => el.child(op('repair', 'Fix file', () => codexOp('repair', r.id, a.sha))))
      .when(!a.broken, el => el
        .child(op('run', 'Run now', () => this.runCodex(r)))
        .child(r.state === 'active' ? op('pause', 'Pause', () => codexOp('pause', r.id, a.sha)) : op('resume', 'Resume', () => codexOp('resume', r.id, a.sha)))
        .child(this.smallButton(`edit-${r.id}`, 'Edit', (_e, cx) => this.openEdit(cx, r, 'edit')))
        .when(a.kind === 'heartbeat' && Boolean(a.target_thread_id), el => el.child(this.smallButton(`takeover-${r.id}`, 'Run in Herdr', (_e, cx) => this.openEdit(cx, r, 'takeover')))))
      .child(div().flex_1())
      .child(this.smallButton(`delete-${r.id}`, deleting ? 'Really delete' : 'Delete', (_e, cx) => {
        if (!deleting) { this.confirming = r.key; cx.notify(); return; }
        this.confirming = null;
        cx.spawn(cx => this.act(cx, async () => {
          const { copy } = await codexOp('delete', r.id, a.sha);
          notify({ title: `Deleted: ${r.name}`, body: `A copy, with its memory, is in ${copy}`, level: 'info' });
        }));
      }));
  }

  renderEdit() {
    const t = theme(), now = Date.now();
    const { row, mode } = this.editing;
    const takeover = mode === 'takeover', codex = mode === 'edit' && Boolean(row.codex);
    const label = text => div().pt(12).pb(5).text_size(11.5).text_color(t.dim).child(text);
    const field = input => Input.new(input).h(32).px(9).rounded(8).border_1().border_color(t.input).bg(t.background).text_size(12.5).text_color(t.foreground);
    const when = this.editWhen.value().trim();
    const rule = codex && when ? this.editedRule(when) : null;
    const problem = when ? (codex ? (rule ? null : 'Use 5m, 2h, 1d, a daily or weekly cron line, or an RRULE') : m.scheduleError(when, now)) : null;
    const hint = problem ?? (!when ? (takeover ? `Herdr’s clock can’t run “${m.describeRrule(row.codex.rrule)}” as written. Say when.` : '')
      : codex ? `${m.describeRrule(rule)}. The app works out the next run.`
      : `${m.describeSchedule(when)}, next at ${m.clockTime(takeover ? m.takeoverDue(row.codex, when, now) : m.nextRun(when, now), now)}.`);
    return v_flex().size_full().min_h(0)
      .child(h_flex().h(46).pl(16).pr(10).gap(8).items_center().flex_none().border_b(1).border_color(t.border)
        .child(div().flex_1().min_w(0).truncate().text_size(14.5).font_semibold().child(takeover ? 'Run in Herdr' : `Edit: ${row.name}`)))
      .child(v_flex().id('schedules-edit').flex_1().min_h(0).px(16).pb(12).overflow_y_scrollbar()
        .when(takeover, el => el.child(div().pt(12).text_size(11.5).text_color(t.muted)
          .child('Herdr sends this into the same thread on its own clock, and the Codex app’s copy is paused so it can’t run twice. It only runs while Herdr is open, and won’t stop after 7 days. Back to Codex undoes this.')))
        .child(label('Name'))
        .child(field(this.editName))
        .child(label('When'))
        .child(field(this.editWhen))
        .child(div().pt(6).text_size(11.5).text_color(problem ? t.blocked : t.dim).child(hint))
        .child(label('Instructions'))
        .child(Textarea.new(this.editBody).p(9).rounded(8).border_1().border_color(t.input).bg(t.background).text_size(12.5).text_color(t.foreground))
        .when(codex, el => el.child(h_flex().id('edit-quiet').h(30).mt(8).gap(8).items_center().flex_none().cursor_pointer().text_size(12)
          .on_click((_e, cx) => { this.quiet = !this.quiet; cx.notify(); })
          .child(h_flex().size(16).flex_none().items_center().justify_center().rounded(4).border_1().border_color(t.input).when(this.quiet, el => el.bg(t.solid))
            .when(this.quiet, el => el.child(svg('mods/workspace-chrome/check.svg').size(12).text_color(t.solid_foreground))))
          .child('Notify only when a run fails'))))
      .child(h_flex().h(52).px(16).gap(8).items_center().flex_none().border_t(1).border_color(t.border)
        .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(this.formError ? t.blocked : t.dim).child(this.formError ?? ''))
        .child(this.smallButton('edit-cancel', 'Cancel', (_e, cx) => this.closeEdit(cx)))
        .child(this.smallButton('edit-save', takeover ? 'Run in Herdr' : 'Save', (_e, cx) => { cx.spawn(cx => this.saveEdit(cx)); }, true)));
  }

  renderForm() {
    const t = theme(), now = Date.now();
    const options = this.sessionOptions();
    const unnamed = m.sessionChoices(agents(), this.index).filter(c => c.threads.length === 0);
    const label = text => div().pt(12).pb(5).text_size(11.5).text_color(t.dim).child(text);
    const field = input => Input.new(input).h(32).px(9).rounded(8).border_1().border_color(t.input).bg(t.background).text_size(12.5).text_color(t.foreground);
    const schedule = this.when.value().trim();
    const scheduleProblem = schedule ? m.scheduleError(schedule, now) : null;
    const nextAt = schedule && !scheduleProblem ? m.nextRun(schedule, now, now) : null;
    return v_flex().size_full().min_h(0)
      .child(h_flex().h(46).pl(16).pr(10).gap(8).items_center().flex_none().border_b(1).border_color(t.border)
        .child(div().flex_1().text_size(14.5).font_semibold().child('New schedule')))
      .child(v_flex().id('schedules-form').flex_1().min_h(0).px(16).pb(12).overflow_y_scrollbar()
        .child(label('Session'))
        .when(options.length === 0 && unnamed.length === 0, el => el.child(div().py(4).text_color(t.dim).child('No Codex is running in Herdr. Start one, or ask it to use the schedule skill.')))
        .children(options.map(o => {
          const on = this.selected?.key === o.key;
          return h_flex().id(`session-${o.key}`).h(34).px(9).gap(8).items_center().flex_none().rounded(7).cursor_pointer()
            .when(on, el => el.bg(t.selected)).hover(s => s.bg(t.hover)).on_click((_e, cx) => { this.selected = o; this.formError = null; cx.notify(); })
            .child(image(ICON.codex).size(14).flex_none())
            .child(div().flex_1().min_w(0).truncate().child(o.name))
            .child(div().flex_none().text_size(11).text_color(t.dim).child(o.updated ? `updated ${o.updated.slice(0, 10)}` : o.terminal))
            .when(on, el => el.child(svg('mods/workspace-chrome/check.svg').size(13).flex_none().text_color(t.accent)));
        }))
        .children(unnamed.map(c => h_flex().h(30).px(9).gap(8).items_center().flex_none().text_color(t.dim).text_size(11.5)
          .child(image(ICON.codex).size(14).flex_none().opacity(0.5))
          .child(div().flex_1().min_w(0).truncate().child(`${c.address}: can’t tell which thread from “${c.title}”. Name the thread, or use the schedule skill in it.`))))
        .child(label('When'))
        .child(field(this.when))
        .child(h_flex().pt(6).gap(4).flex_wrap().children(PRESETS.map(([text, value]) =>
          h_flex().id(`preset-${value}`).h(22).px(8).items_center().flex_none().rounded(6).cursor_pointer().text_size(11).bg(t.raised).text_color(t.muted)
            .hover(s => s.bg(t.hover)).on_click((_e, cx) => { this.when.set_value(value); this.formError = null; cx.notify(); }).child(text))))
        .child(div().pt(6).text_size(11.5).text_color(scheduleProblem ? t.blocked : t.dim)
          .child(scheduleProblem ?? (nextAt ? `${m.describeSchedule(schedule)}, next at ${m.clockTime(nextAt, now)}. Stops after 7 days.` : '')))
        .child(label('Message'))
        .child(Textarea.new(this.message).p(9).rounded(8).border_1().border_color(t.input).bg(t.background).text_size(12.5).text_color(t.foreground))
        .child(label('Name'))
        .child(field(this.name)))
      .child(h_flex().h(52).px(16).gap(8).items_center().flex_none().border_t(1).border_color(t.border)
        .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(this.formError ? t.blocked : t.dim).child(this.formError ?? 'Runs unattended with that session’s permissions.'))
        .child(this.smallButton('cancel', 'Cancel', (_e, cx) => { this.view = 'list'; cx.notify(); }))
        .child(this.smallButton('create', 'Create', (_e, cx) => { cx.spawn(cx => this.create(cx)); }, true)));
  }

  render() {
    return props()?.overlay !== undefined ? this.renderPanel() : div();
  }
}
