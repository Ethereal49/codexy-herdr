import test from 'node:test';
import assert from 'node:assert/strict';
import { takeover } from '../mods/codexy-schedules/tasks.mjs';
import { THREAD, world, flat, byId, texts, click, dueTask, panel, auto } from './schedules-fixture.mjs';

test('the panel filters by agent and folds what is paused', async () => {
  const scan = { apps: {}, codex: [{ id: 'c', name: 'Codex one', status: 'ACTIVE', rrule: 'FREQ=HOURLY;INTERVAL=1', next_run_at: Date.now() + 60000, cwds: [] }], claudeApp: [{ id: 'd', name: 'Claude off', cron: '0 9 * * *', enabled: false }], claudeSessions: [] };
  const { h } = await panel({ scan });
  assert.match(texts(h.render()), /Codex one/);
  assert.doesNotMatch(texts(h.render()), /Claude off/);
  await click(h, 'paused-toggle');
  assert.match(texts(h.render()), /Claude off/);
  await click(h, 'filter-claude');
  assert.doesNotMatch(texts(h.render()), /Codex one/);
  await click(h, 'filter-codex');
  assert.doesNotMatch(texts(h.render()), /Claude off/);
});

test('rows from Claude open to show facts but offer no actions; Codex rows do', async () => {
  const scan = { apps: {}, codex: [{ id: 'c', name: 'Codex one', status: 'ACTIVE', rrule: 'FREQ=HOURLY;INTERVAL=1', next_run_at: Date.now() + 60000, cwds: ['/r'], prompt: 'the prompt', thread_name: 'A thread' }], claudeApp: [{ id: 'd', name: 'Desk', cron: '0 9 * * *', enabled: true, cwd: '/r', prompt: 'p' }], claudeSessions: [] };
  const { h } = await panel({ scan });
  await click(h, 'row-codex:c');
  const shown = texts(h.render());
  assert.match(shown, /the prompt/);
  assert.match(shown, /A thread/);
  assert.ok(byId(h.render(), 'run-c'), 'Codex can be acted on');
  await click(h, 'filter-claude');
  await click(h, 'row-claude-app:d');
  assert.equal(flat(h.render()).filter(n => /^(run|pause|resume|edit|takeover|delete)-/.test(n.attrs.id ?? '')).length, 0, 'Claude can only be read');
});

test('own tasks: run now, pause, resume, and a delete that asks first', async () => {
  const task = { ...dueTask(), nextRunAt: Date.now() + 500000 };
  const { w, h } = await panel({ seed: [task] });
  await click(h, 'row-herdr:task1');
  await click(h, 'run-task1');
  assert.equal(w.execs.filter(e => e[0] === 'codex').length, 1, 'Run now goes though it is not due');
  await click(h, 'pause-task1');
  assert.equal(w.tasks()[0].status, 'paused');
  await click(h, 'paused-toggle');
  await click(h, 'resume-task1');
  assert.equal(w.tasks()[0].status, 'active');
  await click(h, 'delete-task1');
  assert.equal(w.tasks().length, 1, 'the first click only asks');
  assert.match(texts(h.render()), /Really delete/);
  await click(h, 'delete-task1');
  assert.deepEqual(w.tasks(), []);
});

test('Go to session appears only while the session is live', async () => {
  const task = { ...dueTask(), nextRunAt: Date.now() + 500000 };
  const { w, h } = await panel({ seed: [task], list: [{ address: 't9', app: 'codex', status: 'idle', title: 'Fix | r' }] });
  await click(h, 'row-herdr:task1');
  await click(h, 'go-task1');
  assert.deepEqual(w.closed, ['o1']);
  assert.deepEqual(w.runs.at(-1), ['agent.focus', { terminal: 't9' }]);
  w.list = [];
  assert.equal(byId(h.render(), 'go-task1'), undefined);
});

test('New: picks the only bound session, refuses bad input, and creates a working task', async () => {
  const list = [{ address: 't9', app: 'codex', status: 'idle', title: 'Fix | r', space_name: 'S' }];
  const { w, h } = await panel({ list, index: { Fix: [{ id: THREAD, updated_at: '2026-11-01T00:00:00Z' }] } });
  w.shared.set('codexy-projects.sessions',{t9:THREAD});
  await click(h, 'new');
  assert.equal(h.view.selected.thread, THREAD);
  await click(h, 'create');
  assert.equal(h.view.formError, 'Write what to send');
  assert.deepEqual(w.tasks(), []);
  h.view.message.set_value('look at CI\nand report');
  h.view.when.set_value('1m');
  await click(h, 'create');
  assert.match(h.view.formError, /5 minutes/);
  await click(h, 'preset-1h');
  assert.match(texts(h.render()), /No end date/);
  await click(h, 'create');
  assert.equal(h.view.mode, 'list');
  const [t] = w.tasks();
  assert.equal(t.name, 'look at CI');
  assert.equal(t.schedule, '1h');
  assert.equal(t.expiresAt, null);
  assert.equal(t.thread, THREAD);
  assert.equal(t.terminal, 't9');
  assert.equal(t.threadName, 'Fix');
  assert.equal(t.cwd, '/repo');
  assert.equal(h.view.open, `herdr:${t.id}`, 'the new task is shown open');
});

test('New: threads sharing a name are not guessed, and an unnamed one is explained', async () => {
  const list = [{ address: 't1', app: 'codex', status: 'idle', title: 'Twice | r' }, { address: 't2', app: 'codex', status: 'idle', title: 'r' }];
  const threads = [{ id: 'aaaaaaaaaaaaaaaaaaaa', updated_at: '2026-11-02T00:00:00Z' }, { id: 'bbbbbbbbbbbbbbbbbbbb', updated_at: '2026-10-01T00:00:00Z' }];
  const { h } = await panel({ list, index: { Twice: threads } });
  await click(h, 'new');
  assert.equal(h.view.selected, null);
  const shown = texts(h.render());
  assert.match(shown, /updated 2026-11-02/);
  assert.match(shown, /updated 2026-10-01/);
  assert.match(shown, /can’t tell which thread/);
  await click(h, 'session-t1:bbbbbbbbbbbbbbbbbbbb');
  assert.equal(h.view.selected.thread, 'bbbbbbbbbbbbbbbbbbbb');
  await click(h, 'cancel');
  assert.equal(h.view.mode, 'list');
});

test('a task file it can’t read is shown, never overwritten', async () => {
  const w = world({ overlay: 'o1' });
  w.files.set('/app/codexy-schedules/tasks.json', '{broken');
  const h = w.make();
  await h.settle();
  assert.match(texts(h.render()), /JSON|Unexpected|Expected/);
  assert.equal(w.writes, 0);
  assert.equal(w.files.get('/app/codexy-schedules/tasks.json'), '{broken');
});

const opsCalls = w => w.execs.filter(e => e[0] === 'python3' && String(e[2]).endsWith('codex_ops.py')).map(e => e.slice(3));

async function codexPanel(a) {
  const w = world({ overlay: 1, scan: { apps: { codex: true }, codex: [a], claudeApp: [], claudeSessions: [], errors: [] } });
  const h = w.make();
  await h.settle();
  h.view.showPaused = true;
  await click(h, 'row-codex:watch');
  return { w, h };
}

test('instructions show whole, not in a short box', async () => {
  const long = 'word '.repeat(4000);
  const { h } = await codexPanel(auto({ prompt: long }));
  const box = byId(h.render(), 'prompt-codex:watch');
  assert.equal(box.items[0], long);
  assert.equal(box.attrs.max_h, undefined, 'a height cap is what cut them off');
});

test('the Codex row offers what the app offers, and each acts on that task', async () => {
  const { w, h } = await codexPanel(auto());
  for (const id of ['run-watch', 'pause-watch', 'edit-watch', 'takeover-watch', 'delete-watch']) assert.ok(byId(h.render(), id), id);
  await click(h, 'pause-watch');
  assert.deepEqual(opsCalls(w).at(-1), ['pause', 'watch', 'abc']);
  await click(h, 'run-watch');
  assert.deepEqual(opsCalls(w).at(-1), ['run', 'watch', 'abc']);
  assert.match(w.notes.at(-1).body, /Queued/);
});

test('Run now distinguishes a queued message from a resumed session', async () => {
  const { w, h } = await codexPanel(auto());
  const stderr = 'Warning: message was queued, but could not resume thread ' + THREAD;
  w.opResult.stdout = JSON.stringify({ via: 'queue', stderr });
  await click(h, 'run-watch');
  assert.equal(w.notes.at(-1).level, 'warning');
  assert.match(w.notes.at(-1).body, /queued.*could not resume/i);
});

test('a thread open in a Herdr terminal: the row says why the app can\'t run it, and Run now queues to that terminal', async () => {
  const w = world({ overlay: 1, list: [{ address: 't9', app: 'codex', status: 'idle', title: 'Fix | r' }], scan: { apps: { codex: true }, codex: [auto()], claudeApp: [], claudeSessions: [], errors: [] } });
  const h = w.make();
  await h.settle();
  await click(h, 'row-codex:watch');
  assert.match(texts(h.render()), /open in t9/);
  await click(h, 'run-watch');
  assert.deepEqual(opsCalls(w).at(-1), ['run', 'watch', 'abc']);
  assert.match(w.notes.at(-1).body, /terminal showing this thread, t9/);
});

test('a paused Codex row offers Resume', async () => {
  const { w, h } = await codexPanel(auto({ status: 'PAUSED', next_run_at: null }));
  assert.equal(byId(h.render(), 'pause-watch'), undefined);
  await click(h, 'resume-watch');
  assert.deepEqual(opsCalls(w).at(-1), ['resume', 'watch', 'abc']);
});

test('a refusal from the task\'s file reaches the person', async () => {
  const { w, h } = await codexPanel(auto());
  w.opResult = { code: 1, stdout: '', stderr: 'watch changed since this panel read it. Look again and retry.' };
  await click(h, 'pause-watch');
  assert.match(w.notes.at(-1).body, /changed since/);
  assert.equal(w.notes.at(-1).level, 'error');
});

test('delete on a Codex row needs a second click, and says where the copy went', async () => {
  const { w, h } = await codexPanel(auto());
  await click(h, 'delete-watch');
  assert.deepEqual(opsCalls(w), [], 'the first click only asks');
  w.opResult = { code: 0, stdout: '{"deleted":true,"copy":"/app/codexy-schedules/removed/watch-1"}', stderr: '' };
  await click(h, 'delete-watch');
  assert.deepEqual(opsCalls(w).at(-1), ['delete', 'watch', 'abc']);
  assert.match(w.notes.at(-1).body, /removed\/watch-1/);
});

test('a broken file offers only Fix file and Delete', async () => {
  const { w, h } = await codexPanel(auto({ broken: true }));
  for (const id of ['run-watch', 'pause-watch', 'resume-watch', 'edit-watch', 'takeover-watch']) assert.equal(byId(h.render(), id), undefined, id);
  await click(h, 'repair-watch');
  assert.deepEqual(opsCalls(w).at(-1), ['repair', 'watch', 'abc']);
});

test('a task held by an account can only be read', async () => {
  const { h } = await codexPanel(auto({ hosted: true }));
  for (const id of ['run-watch', 'pause-watch', 'edit-watch', 'delete-watch']) assert.equal(byId(h.render(), id), undefined, id);
  assert.match(texts(h.render()), /account/);
});

test('editing a Codex task: untouched fields keep their exact rule, and the edit carries the file\'s hash', async () => {
  const rule = 'DTSTART:20261019T120000Z\nRRULE:FREQ=DAILY;BYHOUR=12;BYMINUTE=0;BYSECOND=0';
  const { w, h } = await codexPanel(auto({ rrule: rule }));
  await click(h, 'edit-watch');
  assert.equal(h.view.editBody.value(), 'line one\nline two', 'the whole text is there to edit');
  h.view.editName.set_value('Renamed');
  h.view.editBody.set_value('new text');
  await click(h, 'edit-save');
  const call = opsCalls(w).at(-1);
  assert.deepEqual(call.slice(0, 3), ['edit', 'watch', 'abc']);
  assert.deepEqual(JSON.parse(call[3]), { name: 'Renamed', prompt: 'new text', rrule: rule, notification_policy: null });
  assert.equal(h.view.mode, 'list');
});

test('editing a Codex task: the form shows a schedule a person can read, and the rule itself when there is none', async () => {
  const a = await codexPanel(auto({ rrule: 'FREQ=DAILY;BYHOUR=9;BYMINUTE=0;BYSECOND=0' }));
  await click(a.h, 'edit-watch');
  assert.equal(a.h.view.editWhen.value(), '0 9 * * *');
  const b = await codexPanel(auto({ rrule: 'DTSTART;TZID=Asia/Shanghai:20261029T183000\nRRULE:FREQ=DAILY;BYHOUR=18;BYMINUTE=0' }));
  await click(b.h, 'edit-watch');
  assert.equal(b.h.view.editWhen.value(), 'DTSTART;TZID=Asia/Shanghai:20261029T183000 RRULE:FREQ=DAILY;BYHOUR=18;BYMINUTE=0');
  await click(b.h, 'edit-save');
  assert.equal(JSON.parse(opsCalls(b.w).at(-1)[3]).rrule, 'DTSTART;TZID=Asia/Shanghai:20261029T183000\nRRULE:FREQ=DAILY;BYHOUR=18;BYMINUTE=0');
});

test('the buttons come before the instructions, so a long text doesn\'t bury them', async () => {
  const { h } = await codexPanel(auto());
  const order = flat(h.render()).map(n => n.attrs.id).filter(Boolean);
  assert.ok(order.indexOf('run-watch') < order.indexOf('prompt-codex:watch'));
});

test('editing a Codex task: a new schedule becomes an RRULE, and the failure-only choice is kept', async () => {
  const { w, h } = await codexPanel(auto({ notification_policy: 'failed_runs_only' }));
  await click(h, 'edit-watch');
  h.view.editWhen.set_value('0 9 * * 1-5');
  await click(h, 'edit-save');
  const sent = JSON.parse(opsCalls(w).at(-1)[3]);
  assert.equal(sent.rrule, 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;BYHOUR=9;BYMINUTE=0;BYSECOND=0');
  assert.equal(sent.notification_policy, 'failed_runs_only');
});

test('editing a Codex task: bad input stays in the form and writes nothing', async () => {
  const { w, h } = await codexPanel(auto());
  await click(h, 'edit-watch');
  h.view.editWhen.set_value('whenever');
  await click(h, 'edit-save');
  assert.equal(opsCalls(w).length, 0);
  assert.equal(h.view.mode, 'edit');
  assert.match(h.view.formError, /RRULE/);
  h.view.editWhen.set_value('1h');
  h.view.editBody.set_value('  ');
  await click(h, 'edit-save');
  assert.equal(opsCalls(w).length, 0);
  assert.match(h.view.formError, /Write what to send/);
});

test('a save the file refuses keeps the person\'s text in the form', async () => {
  const { w, h } = await codexPanel(auto());
  await click(h, 'edit-watch');
  h.view.editBody.set_value('careful words');
  w.opResult = { code: 1, stdout: '', stderr: 'watch changed since this panel read it. Look again and retry.' };
  await click(h, 'edit-save');
  assert.equal(h.view.mode, 'edit');
  assert.equal(h.view.editBody.value(), 'careful words');
  assert.match(h.view.formError, /changed since/);
});

test('taking over: the task moves to Herdr\'s clock and the original is paused, once', async () => {
  const { w, h } = await codexPanel(auto());
  await click(h, 'takeover-watch');
  assert.equal(h.view.editWhen.value(), '2h');
  await click(h, 'edit-save');
  const [t] = w.tasks();
  assert.equal(t.thread, THREAD);
  assert.equal(t.from.id, 'watch');
  assert.equal(t.expiresAt, null);
  assert.deepEqual(opsCalls(w).at(-1), ['pause', 'watch', 'abc']);
  assert.equal(h.view.open, `herdr:${t.id}`);
});

test('taking over: if the original can\'t be paused, no Herdr task is left to run it twice', async () => {
  const { w, h } = await codexPanel(auto());
  await click(h, 'takeover-watch');
  w.opResult = { code: 1, stdout: '', stderr: 'watch changed since this panel read it. Look again and retry.' };
  await click(h, 'edit-save');
  assert.deepEqual(w.tasks(), []);
  assert.equal(h.view.mode, 'edit');
  assert.match(h.view.formError, /changed since/);
});

test('taking over: a rule Herdr can\'t run asks for a time; one too frequent is refused', async () => {
  const { w, h } = await codexPanel(auto({ rrule: 'FREQ=MONTHLY;BYMONTHDAY=1' }));
  await click(h, 'takeover-watch');
  assert.equal(h.view.editWhen.value(), '');
  await click(h, 'edit-save');
  assert.match(h.view.formError, /Say when/);
  h.view.editWhen.set_value('1m');
  await click(h, 'edit-save');
  assert.match(h.view.formError, /5 minutes/);
  assert.deepEqual(w.tasks(), []);
});

test('back to Codex: an active task resumes the original, a paused one leaves it paused, and the Herdr task goes', async () => {
  for (const [status, resumed] of [['active', true], ['paused', false]]) {
    const { w, h } = await codexPanel(auto({ status: 'PAUSED', next_run_at: null }));
    const task = { ...takeover(auto(), { name: 'Watch CI', prompt: 'p', schedule: '2h' }, Date.now(), 'c1'), status };
    w.seed([task]);
    await h.view.reload(h.cx);
    h.view.showPaused = true;
    h.view.open = 'herdr:c1';
    await click(h, 'back-c1');
    assert.deepEqual(w.tasks(), []);
    assert.deepEqual(opsCalls(w).filter(c => c[0] === 'resume'), resumed ? [['resume', 'watch', 'abc']] : []);
  }
});

test('a Herdr task can be edited in place', async () => {
  const w = world({ overlay: 1, scan: { apps: {}, codex: [], claudeApp: [], claudeSessions: [], errors: [] } });
  w.seed([dueTask({ id: 'task1' })]);
  const h = w.make();
  await h.settle();
  h.view.open = 'herdr:task1';
  await click(h, 'edit-task1');
  h.view.editBody.set_value('updated');
  h.view.editWhen.set_value('2h');
  await click(h, 'edit-save');
  assert.equal(w.tasks()[0].prompt, 'updated');
  assert.equal(w.tasks()[0].schedule, '2h');
});

test('a rejected task write leaves the new form and message intact', async () => {
  const {w,h} = await panel({list:[{address:'t9',app:'codex',title:'Fix | r'}],index:{Fix:[{id:THREAD}]}});
  await click(h, 'new');
  await click(h, 'session-t9:'+THREAD);
  h.view.message.set_value('keep this draft');
  w.beforeWrite = () => { throw new Error('disk full'); };
  await click(h, 'create');
  assert.equal(h.view.mode,'new');
  assert.equal(h.view.message.value(),'keep this draft');
  assert.match(h.view.formError,/disk full/);
  assert.deepEqual(w.tasks(),[]);
});

test('a takeover pauses the app before enabling Herdr and cannot be duplicated', async () => {
  const a = auto();
  const {w,h} = await codexPanel(a);
  await click(h,'takeover-watch');
  let stateDuringPause;
  w.onOp = () => { stateDuringPause = w.tasks()[0].status; };
  await click(h,'edit-save');
  assert.equal(stateDuringPause, 'paused');
  assert.equal(w.tasks()[0].status,'active');
  await assert.rejects(h.view.takeOver(a,{prompt:'again',schedule:'2h'},Date.now()),/already/i);
  assert.equal(w.tasks().length,1);
  assert.equal(opsCalls(w).length,1);
});

test('handback cannot leave two clocks running if the final local write fails', async () => {
  const {w,h} = await codexPanel(auto({status:'PAUSED'}));
  w.seed([takeover(auto(),{name:'Watch',prompt:'p',schedule:'2h'},Date.now(),'c1')]);
  await h.view.reload(h.cx);
  h.view.open = 'herdr:c1';
  w.onOp = () => { w.beforeWrite = () => { throw new Error('disk full'); }; };
  await click(h,'back-c1');
  assert.equal(opsCalls(w).at(-1)[0], 'resume');
  assert(!w.tasks().some(t => t.status === 'active'));
  assert.match(w.notes.at(-1).body,/disk full/);
});

test('a different task schema cannot be mistaken for an empty queue or downgraded', async () => {
  for (const input of [{version:1,entries:[dueTask()]},{version:2,tasks:[dueTask()]}]) {
    const { w,h } = await codexPanel(auto());
    const path='/app/codexy-schedules/tasks.json';
    w.files.set(path,JSON.stringify(input));
    await click(h,'takeover-watch');
    await click(h,'edit-save');
    assert.equal(w.files.get(path), JSON.stringify(input));
    assert.equal(opsCalls(w).length,0);
    assert.match(h.view.formError,/tasks.json/);
  }
});

test('a deleted task cannot swallow an unsaved edit',async()=>{
  const {w,h}=await panel({seed:[dueTask()]});
  await click(h,'row-herdr:task1');
  await click(h,'edit-task1');
  h.view.editBody.set_value('my local draft');
  w.seed([]);
  await click(h,'edit-save');
  assert.equal(h.view.mode,'edit');
  assert.match(h.view.formError,/deleted/i);
  assert.equal(h.view.editBody.value(),'my local draft');
  assert.deepEqual(w.tasks(),[]);
});

test('a paused task resumed elsewhere is not silently deleted by an old Back to Codex button', async () => {
  const {w,h} = await codexPanel(auto({status:'PAUSED'}));
  const task=takeover(auto(),{name:'Watch',prompt:'p',schedule:'2h'},Date.now(),'c1');
  w.seed([{...task,status:'paused'}]);
  await h.view.reload(h.cx);
  h.view.open='herdr:c1';
  w.seed([task]);
  await click(h,'back-c1');
  assert.equal(w.tasks()[0]?.status,'active');
  assert.match(w.notes.at(-1).body,/changed/i);
  assert.equal(opsCalls(w).length,0);
});
