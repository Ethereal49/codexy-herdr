import { scheduleError } from '../calendar.mjs';
import { rruleFromSchedule, scheduleFromRrule } from '../rrule.mjs';
import { heldBy, sessionChoices, threadName } from '../targets.mjs';
import { editTask, newTask, pause, takeover } from '../tasks.mjs';
import { notify, panes, theme } from 'herdr';
import { InputState, TextareaState, v_flex } from 'gpui-base';
import { change, codexOp, load, scan as readScan, update } from '../store.js';
import { liveCodex } from '../live.js';
import { resumeWarning } from '../delivery.js';
import { renderEdit, renderForm } from './forms.js';
import { renderList } from './list.js';

const PANEL_REFRESH = 20000, PANEL_HEIGHT = 640;

export default class Panel {
  init(cx) {
    this.mode = 'list';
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
    cx.timer.every(PANEL_REFRESH, cx => { if (this.mode === 'list') cx.spawn(cx => this.reload(cx)); });
  }

  async reload(cx) {
    try {
      const [{ tasks }, scan] = await Promise.all([load(), readScan('all')]);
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
    this.mode = 'new';
    this.formError = null;
    this.selected = null;
    const names = liveCodex().map(a => threadName(a.title)).filter(Boolean);
    cx.notify();
    try { this.index = await readScan('threads', JSON.stringify(names)); } catch { this.index = {}; }
    const { options } = this.sessions();
    const focused = liveCodex().find(a => a.focused)?.address;
    const candidates = options.length === 1 ? options : options.filter(o => o.terminal === focused);
    this.selected = candidates.length === 1 ? candidates[0] : null;
    cx.notify();
  }

  // One row per thread a running Codex terminal could be on. A name that several threads share
  // gets a row each, so the person chooses rather than this guessing.
  sessions() {
    const options = [], unnamed = [];
    const folders = new Map(panes().map(p => [p.terminal, p.cwd]));
    for (const c of sessionChoices(liveCodex(), this.index)) {
      if (!c.threads.length) unnamed.push(c);
      const cwd = folders.get(c.address) ?? null;
      for (const th of c.threads) {
        options.push({ key: `${c.address}:${th.id}`, terminal: c.address, thread: th.id, name: c.name, cwd, ambiguous: c.threads.length > 1, updated: th.updated_at });
      }
    }
    return { options, unnamed };
  }

  async create(cx) {
    const now = Date.now(), s = this.selected;
    const schedule = this.when.value().trim(), prompt = this.message.value().trim();
    this.formError = !this.sessions().options.some(o => o.key === s?.key) ? 'Pick a session' : !prompt ? 'Write what to send' : scheduleError(schedule, now);
    if (this.formError) { cx.notify(); return; }
    const task = newTask({ name: this.name.value(), schedule, prompt, thread: s.thread, terminal: s.terminal, threadName: s.name, cwd: s.cwd }, now, `p${now.toString(36)}`);
    try { await change(tasks => [...tasks, task]); }
    catch (e) {
      this.formError = String(e.message ?? e);
      cx.notify();
      return;
    }
    this.mode = 'list';
    this.open = `herdr:${task.id}`;
    this.name.set_value('');
    this.message.set_value('');
    await this.reload(cx);
  }

  // One form for three jobs. `mode` is edit (of whichever kind of task) or takeover.
  openEdit(cx, row, mode) {
    const codex = row.codex;
    const schedule = codex ? scheduleFromRrule(codex.rrule) : row.schedule;
    const when = mode === 'takeover' ? schedule ?? '' : schedule ?? String(codex?.rrule ?? '').replace(/\n/g, ' ');
    this.editing = { row, mode, when };
    this.formError = null;
    this.quiet = codex?.notification_policy === 'failed_runs_only';
    this.editName.set_value(row.name);
    this.editBody.set_value(row.prompt ?? '');
    this.editBody.set_rows(mode === 'takeover' ? 11 : 13);
    this.editWhen.set_value(when);
    this.mode = 'edit';
    cx.notify();
  }

  // Left as it was, a Codex task's rule stays word for word, whatever the form showed it as.
  editedRule(when) {
    const { row, when: shown } = this.editing;
    return when === shown ? row.codex.rrule : rruleFromSchedule(when);
  }

  closeEdit(cx) {
    this.mode = 'list';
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
    return scheduleError(when, now);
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
      } else if (!await update(row.id, x => editTask(x, { name, prompt, schedule: when }, now))) {
        throw new Error('This schedule was deleted. Copy your draft before closing.');
      }
    } catch (e) {
      this.formError = String(e.message ?? e);
      cx.notify();
      return;
    }
    this.closeEdit(cx);
    await this.reload(cx);
  }

  // Reserve the automation before stopping the old clock. Only one clock may be active.
  async takeOver(a, input, now) {
    const task = takeover(a, input, now, `c${now.toString(36)}`);
    await change(tasks => {
      if (tasks.some(t => t.from?.id === a.id)) throw new Error('Herdr already has this schedule');
      return [...tasks, { ...task, status:'paused' }];
    });
    try {
      await codexOp('pause', a.id, a.sha);
    } catch (e) {
      await change(tasks => tasks.filter(x => x.id !== task.id));
      throw e;
    }
    if (task.status === 'active') await update(task.id, x => ({ ...x, status:'active' }));
    this.open = `herdr:${task.id}`;
  }

  async handBack(r) {
    if (r.state === 'active') {
      const stopped = await update(r.id, t => t.status === 'active' ? pause(t) : null);
      if (!stopped) throw new Error('Schedule changed. Reopen the task.');
      await codexOp('resume', r.from.id, r.original.sha);
    }
    await change(tasks => {
      const task = tasks.find(x => x.id === r.id);
      if (task?.from?.id !== r.from.id || task.status !== 'paused') {
        throw new Error('Schedule changed. Reopen the task.');
      }
      return tasks.filter(x => x !== task);
    });
    this.open = `codex:${r.from.id}`;
  }

  async runCodex(r) {
    const { via, warning, stderr } = await codexOp('run', r.id, r.codex.sha);
    const held = heldBy(r.codex, liveCodex());
    const reason = !held && resumeWarning(stderr);
    notify({
      title: `Run now: ${r.name}`,
      body: warning ?? (via === 'app' ? 'The Codex app starts it in about 30 seconds.'
        : held ? `Queued for the terminal showing this thread, ${held.address}.`
        : `Queued. ${reason ?? 'Open the session to check delivery.'}`),
      level: warning || reason ? 'warning' : 'info',
    });
  }

  render() {
    const t = theme();
    const body = this.mode === 'new' ? renderForm(this) : this.mode === 'edit' ? renderEdit(this) : renderList(this);
    return v_flex().id('schedules-panel').w_full().h(PANEL_HEIGHT).min_h(0).bg(t.popover).text_color(t.foreground).text_size(12.8).child(body);
  }
}
