import { scheduleError } from '../calendar.mjs';
import { rruleFromSchedule, scheduleFromRrule } from '../rrule.mjs';
import { agentKind, heldBy, sessionChoices, threadName } from '../targets.mjs';
import { editTask, inFlight, newTask, pause, promptError, takeover, threadId, usesQueue } from '../tasks.mjs';
import { checking, closeOverlay, notify, panes, props, run, settings, shared, setShared, theme } from 'herdr';
import { InputState, TextareaState, ScrollHandle, v_flex } from 'gpui-base';
import { MOD } from '../profile.mjs';
import { change, codexOp, load, readProjects, receipt, scan as readScan, update, withReplies } from '../store.js';
import { liveAgents, visible, publish } from '../live.js';
import { resumeWarning } from '../delivery.js';
import { renderEdit, renderForm } from './forms.js';
import { renderList } from './list.js';

const PANEL_REFRESH = 20000;
const OPEN = MOD + '.open';

export default class Panel {
  init(cx) {
    this.mode = 'list';
    this.width = 1080;
    this.handle = cx.focus_handle();
    this.scroll = ScrollHandle.new();
    this.search = InputState.new({placeholder:'Search schedules'});
    this.search.on('change', (_e,cx)=>{ this.select(null); cx.notify(); });
    this.status = 'all';
    this.filter = 'all';
    this.source = 'all';
    this.tab = 'overview';
    this.open = null;
    this.showPaused = false;
    this.confirming = null;
    this.tasks = [];
    this.scan = null;
    this.index = {};
    this.selected = null;
    this.formError = null;
    this.lookup = InputState.new({placeholder:'Search saved sessions by title, ID or folder'});
    this.lookup.on('change', (_e,cx)=>{this.limit=6;cx.notify();});
    this.folder = InputState.new({placeholder:'Absolute working folder'});
    this.model = InputState.new({placeholder:'CLI default'});
    this.precheck = InputState.new({placeholder:'Optional command, e.g. test -f ready.txt'});
    this.name = InputState.new({ placeholder: 'Optional; the first line of the message if empty' });
    this.when = InputState.new({ value: '30m', placeholder: '30m, 2h, 1d, or 0 9 * * 1-5' });
    this.message = TextareaState.new({ placeholder: 'What to send into the session each time', rows: 4 });
    this.when.on('change', (_e, cx) => { this.formError = null; cx.notify(); });
    this.editName = InputState.new({ placeholder: 'Name' });
    this.editWhen = InputState.new({ placeholder: '30m, 2h, 1d, 0 9 * * 1-5, or an RRULE' });
    this.editBody = TextareaState.new({ placeholder: 'What to send into the session each time', rows: 15 });
    this.editWhen.on('change', (_e, cx) => { this.formError = null; cx.notify(); });
    if (checking()) return;
    this.visible = visible();
    if (this.visible) cx.spawn(cx => this.reload(cx));
    cx.timer.every(PANEL_REFRESH, cx => { if (visible()) cx.spawn(cx => this.reload(cx)); });
  }

  async reload(cx) {
    const serial = this.serial = (this.serial ?? 0) + 1;
    try {
      const [tasks, scan] = await Promise.all([
        load().then(s => withReplies(s.tasks)), readScan('all').catch(e=>({errors:[String(e)]})),
      ]);
      if (serial !== this.serial) return;
      Object.assign(this, { tasks, scan, loadError: null, loaded: true });
      publish(tasks,scan);
      const selected = tasks.find(t=>'herdr:'+t.id===this.open);
      if (selected && this.tab==='runs') await this.readRuns(selected);
    } catch (e) {
      if (serial === this.serial) Object.assign(this, { loadError: String(e), loaded: true });
    }
    cx.notify();
  }

  select(key) {
    this.open=key;
    this.tab='overview';
    this.confirming=this.attempt=this.output=null;
    if (!key) this.scroll.scroll_to_item(0);
  }

  reset(status='all') {
    this.search.set_value('');
    this.filter=this.source='all';
    this.status=status;
    this.select(null);
  }

  async readRuns(row) {
    const key=this.open, chosen=this.attempt;
    const selected = row.runs.find(r=>r.id && r.id===chosen) ?? row.runs[0];
    const output = selected?.hasOutput && (await receipt(selected.id).catch(()=>null))?.output;
    if (this.open===key && this.attempt===chosen) {
      this.output = output ? {id:selected.id,text:output} : null;
    }
  }

  showRun(row, index, cx) {
    this.attempt = row.runs[index]?.id ?? index;
    this.output = null;
    cx.spawn(async cx=>{ await this.readRuns(row); cx.notify(); });
  }

  async act(cx, work) {
    try { await work(); } catch (e) { notify({ title: 'Schedules', body: String(e), level: 'error' }); }
    await this.reload(cx);
  }

  async openForm(cx) {
    const request=this.lookupRequest={};
    this.mode = 'new';
    this.setOptions({graceMinutes:60});
    this.chooseTarget('codex','same');
    this.name.set_value('');
    this.message.set_value('');
    this.when.set_value('30m');
    this.folder.set_value('');
    this.index={};
    this.history=null;
    this.historyError=null;
    const names = liveAgents().filter(a => agentKind(a) === 'codex' && a.sid===undefined).map(a => threadName(a.title)).filter(Boolean);
    cx.notify();
    const index = names.length ? await readScan('threads', JSON.stringify(names)).catch(()=>({})) : {};
    if (request!==this.lookupRequest) return;
    this.index = index;
    const { options } = this.sessions();
    const agents = liveAgents(), focused = agents.find(a => a.focused)?.address;
    const candidates = options.length === 1 ? options : options.filter(o => o.terminal === focused);
    const only = candidates.length===1 && candidates[0];
    if (only && agents.some(a=>a.address===only.terminal && a.sid===only.thread)
        && this.mode==='new' && usesQueue(this) && !this.selected && !this.lookup.value())
      this.selected = only;
    cx.notify();
    try {
      const {sessions,running} = await readProjects('resolve');
      if (request!==this.lookupRequest) return;
      this.history=sessions.filter(s=>!s.archived).sort((a,b)=>b.at-a.at).map(s=>({...s,busy:Boolean(running[s.id])}));
    } catch {
      if (request!==this.lookupRequest) return;
      this.historyError='Could not verify saved sessions. Reopen New schedule to retry.';
    }
    cx.notify();
  }

  chooseTarget(agent,sessionMode) {
    this.menu=null;
    this.agent=agent;
    this.sessionMode=sessionMode;
    this.effort='';
    this.model.set_value('');
    this.formError=this.selected=null;
    this.lookup.set_value('');
    this.limit=6;
  }

  setOptions(t) {
    this.menu=null;
    this.agent=t.agent ?? 'codex';
    this.sessionMode=t.sessionMode ?? 'same';
    this.model.set_value(t.model ?? '');
    this.effort=t.effort ?? '';
    this.grace=String(t.graceMinutes ?? 'latest');
    this.precheck.set_value(t.precheck ?? '');
  }

  options() {
    return {agent:this.agent, sessionMode:this.sessionMode, model:usesQueue(this)?null:this.model.value(),
      effort:usesQueue(this)?null:this.effort, precheck:this.precheck.value(),
      graceMinutes:this.grace==='latest'?null:Number(this.grace)};
  }

  // One row per thread a running Codex terminal could be on. A name that several threads share
  // gets a row each, so the person chooses rather than this guessing.
  sessions() {
    const options = [], unnamed = [];
    const folders = new Map(panes().map(p => [p.terminal, p.cwd]));
    const agents=liveAgents();
    for (const c of this.agent==='codex'?sessionChoices(agents, this.index):[]) {
      if (!c.threads.length) unnamed.push(c);
      const cwd = folders.get(c.address) ?? null;
      for (const th of c.threads) {
        options.push({ key: `${c.address}:${th.id}`, terminal: c.address, thread: th.id, name: c.name, cwd, ambiguous: c.threads.length > 1, updated: th.updated_at });
      }
    }
    const liveIds=new Set(options.map(o=>o.thread));
    for (const s of this.history ?? []) {
      if (s.kind!==this.agent || liveIds.has(s.id)) continue;
      const live=agents.find(a=>agentKind(a)===s.kind && a.sid===s.id);
      options.push({key:'saved:'+s.id,thread:s.id,cwd:s.cwd,name:s.title,busy:s.busy || Boolean(live),terminal:live?.address});
    }
    return {options,unnamed};
  }

  async create(cx) {
    const now = Date.now(), fresh=this.sessionMode==='new';
    const s=fresh ? {cwd:this.folder.value().trim()} : this.sessions().options.find(o=>o.key===this.selected?.key);
    const schedule = this.when.value().trim(), prompt = this.message.value().trim();
    this.formError = !s ? 'Pick a session' : !fresh && !threadId(s.thread) ? 'Choose a session with a valid ID.' :
      (!usesQueue(this) || this.precheck.value().trim()) && !s.cwd?.startsWith('/') ? 'Choose an absolute folder' :
      promptError(prompt) ?? scheduleError(schedule, now);
    if (this.formError) { cx.notify(); return; }
    const task = newTask({ ...this.options(), name: this.name.value(), schedule, prompt, thread: s.thread, terminal: s.terminal, threadName: s.name, cwd: s.cwd }, now, `p${now.toString(36)}`);
    if (this.saving) return;
    this.saving=true;
    try { await change(tasks => [...tasks, task]); }
    catch (e) {
      this.formError = String(e.message ?? e);
      cx.notify();
      return;
    } finally { this.saving=false; }
    this.mode = 'list';
    this.reset();
    this.open = `herdr:${task.id}`;
    await this.reload(cx);
  }

  // One form for three jobs. `mode` is edit (of whichever kind of task) or takeover.
  openEdit(cx, row, mode) {
    const codex = row.codex;
    this.setOptions(row);
    const schedule = codex ? scheduleFromRrule(codex.rrule) : row.schedule;
    const when = mode === 'takeover' ? schedule ?? '' : schedule ?? String(codex?.rrule ?? '').replace(/\n/g, ' ');
    this.editing = { row, mode, when };
    this.formError = null;
    this.quiet = codex?.notification_policy === 'failed_runs_only';
    this.editName.set_value(row.name);
    this.editBody.set_value(row.prompt ?? '');
    this.editBody.set_rows(mode === 'edit' && codex ? 12 : 6);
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
    if (mode === 'takeover' && !threadId(row.thread)) return 'The automation has no valid Codex thread ID.';
    if (this.precheck.value().trim() && !row.cwd?.startsWith('/')) return 'This task has no folder for a precheck.';
    return promptError(prompt) ?? scheduleError(when, now);
  }

  async saveEdit(cx) {
    if (this.saving) return;
    const { row, mode } = this.editing, now = Date.now();
    this.formError = this.editProblem();
    if (this.formError) { cx.notify(); return; }
    const name = this.editName.value().trim(), prompt = this.editBody.value().trim(), when = this.editWhen.value().trim();
    this.saving=true;
    try {
      if (mode === 'takeover') await this.takeOver(row.codex, { ...this.options(), name, prompt, schedule: when }, now);
      else if (row.codex) {
        await codexOp('edit', row.id, row.codex.sha, JSON.stringify({
          name: name || row.name, prompt,
          rrule: this.editedRule(when),
          notification_policy: this.quiet ? 'failed_runs_only' : null,
        }));
      } else if (!await update(row.id, x => editTask(x, { ...this.options(), name, prompt, schedule: when }, now))) {
        throw new Error('This schedule was deleted. Copy your draft before closing.');
      }
    } catch (e) {
      this.formError = String(e.message ?? e);
      cx.notify();
      return;
    } finally { this.saving=false; }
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
    this.reset();
    this.open = `herdr:${task.id}`;
  }

  async handBack(r) {
    if (r.state === 'active') {
      const stopped = await update(r.id, t => t.status === 'active' && !inFlight(t) ? pause(t) : null);
      if (!stopped) throw new Error('Schedule changed. Reopen the task.');
      await codexOp('resume', r.from.id, r.original.sha);
    }
    await change(tasks => {
      const task = tasks.find(x => x.id === r.id);
      if (task?.from?.id !== r.from.id || task.status !== 'paused' || inFlight(task)) {
        throw new Error('Schedule changed. Reopen the task.');
      }
      return tasks.filter(x => x !== task);
    });
    this.reset();
    this.open = `codex:${r.from.id}`;
  }

  async runCodex(r) {
    const { via, warning, stderr } = await codexOp('run', r.id, r.codex.sha);
    const held = heldBy(r.codex, liveAgents());
    const reason = !held && resumeWarning(stderr);
    notify({
      title: `Run now: ${r.name}`,
      body: warning ?? (via === 'app' ? 'The Codex app starts it in about 30 seconds.'
        : held ? `Queued for the terminal showing this thread, ${held.address}.`
        : `Queued. ${reason ?? 'Open the session to check delivery.'}`),
      level: warning || reason ? 'warning' : 'info',
    });
  }

  render(cx) {
    const active=visible();
    const request=active && shared(OPEN);
    if (request) {
      setShared(OPEN,null);
      if (this.mode!=='list' && !this.saving) {
        this.draft=this.mode;
        this.mode='list';
        this.menu=null;
      }
      this.reset(request);
    }
    if (active && !this.visible && !checking()) {
      cx.timer.after(0,()=>{ if (visible()) this.handle.focus(); });
      cx.spawn(cx=>this.reload(cx));
    }
    this.visible=active;
    const t = theme();
    const body = this.mode === 'new' ? renderForm(this) : this.mode === 'edit' ? renderEdit(this) : renderList(this);
    return v_flex().id('schedules-panel').size_full().min_h(0).bg(t.canvas).text_color(t.foreground).text_size(13)
      .track_focus(this.handle).on_size_change((size,cx)=>{ this.width=size.width/settings().zoom; cx.notify(); })
      .on_key_down((e,cx)=>{
        if (e.key!=='escape' || this.mode!=='list') return;
        if (this.open) this.select(null);
        else if (this.search.value() || [this.status,this.filter,this.source].some(key=>key!=='all')) this.reset();
        else if (props()?.overlay!==undefined) closeOverlay(props().overlay);
        else run('layout.select',{stack:'desk',child:'work-body'});
        cx.stop_propagation(); cx.notify();
      })
      .child(body);
  }
}
