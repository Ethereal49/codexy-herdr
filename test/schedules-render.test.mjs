// Drives the mod's click handlers against a stand-in for Herdr, the same way projects-sidebar's tests do:
// real mod code, fake elements that keep their handlers, a fake disk and a fake `codex`.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadMod } from './herdr.mjs';
import * as model from '../mods/codexy-schedules/model.mjs';

const THREAD = '00000000-0000-4000-8000-000000000017';

function world({ overlay = undefined, list = [], scan = {}, index = {}, codexResult = { code: 0, stdout: '', stderr: '' }, pending = 0 } = {}) {
  const w = { files: new Map(), execs: [], runs: [], notes: [], closed: [], shared: new Map(), sets: 0, overlay, list, scan, index, codexResult, pending, writes: 0, opResult: { code: 0, stdout: '{"via":"queue"}', stderr: '' } };
  const element = kind => {
    const data = { kind, items: [], attrs: {} };
    const proxy = new Proxy(data, { get(target, key) {
      if (key in target) return target[key];
      return (...args) => {
        if (key === 'when') { if (args[0]) args[1](proxy); }
        else if (key === 'child') data.items.push(args[0]);
        else if (key === 'children') data.items.push(...args[0]);
        else data.attrs[key] = args.length === 1 ? args[0] : args;
        return proxy;
      };
    } });
    return proxy;
  };
  const state = value => ({ text: value ?? '', value() { return this.text; }, set_value(v) { this.text = v; }, set_rows(n) { this.rows = n; }, on() {}, focus() {} });
  w.exec = async (cmd, args) => {
    w.execs.push([cmd, ...args]);
    if (cmd === 'python3' && args[1].endsWith('codex_ops.py')) return w.opResult;
    if (cmd === 'python3') {
      if (args[2] === 'all') return { code: 0, stdout: JSON.stringify(w.scan), stderr: '' };
      if (args[2] === 'threads') return { code: 0, stdout: JSON.stringify(w.index), stderr: '' };
      if (args[2] === 'thread') return { code: 0, stdout: JSON.stringify({ name: w.threadNames?.[args[3]] ?? null }), stderr: '' };
      if (args[2] === 'pending' && w.queueError) return { code: 1, stderr: 'queue is busy' };
      if (args[2] === 'pending') return { code: 0, stdout: JSON.stringify({ pending: w.pending }), stderr: '' };
    }
    if (cmd === 'ls') {
      const names = [...w.files.keys()].filter(p => p.includes('/inbox/')).map(p => p.split('/').pop());
      return { code: 0, stdout: names.join('\n'), stderr: '' };
    }
    if (cmd === 'rm') { w.files.delete(args[1]); return { code: 0, stdout: '', stderr: '' }; }
    if (cmd === 'codex') {
      if (w.codexResult instanceof Error) throw w.codexResult;
      return w.codexResult;
    }
    return { code: 0, stdout: '', stderr: '' };
  };
  w.env = {
    View: class {}, div: () => element('div'), svg: p => element(p), image: p => element(p), v_flex: () => element('column'), h_flex: () => element('row'),
    InputState: { new: o => state(o?.value) }, TextareaState: { new: o => state(o?.value) }, Input: { new: () => element('input') }, Textarea: { new: () => element('textarea') },
    checking: () => !!w.checking, terminals: () => w.terms ?? [],
    agents: () => w.list, panes: () => w.list.map(a => ({ terminal: a.address, cwd: '/repo' })), exec: w.exec,
    readTextFile: async p => w.files.get(p) ?? null,
    writeTextFile: async (p, text, expected) => {
      w.beforeWrite?.();
      if ((w.files.get(p) ?? null) !== expected) throw new Error('stale');
      w.writes++;
      w.files.set(p, text);
      return null;
    },
    appHome: () => '/app', theme: () => new Proxy({}, { get: () => '#aabbcc' }), run: (...a) => w.runs.push(a), props: () => (w.overlay === undefined ? {} : { overlay: w.overlay }),
    closeOverlay: id => w.closed.push(id), notify: n => w.notes.push(n),
    shared: k => w.shared.get(k), setShared: (k, v) => { w.sets++; w.shared.set(k, v); },
  };
  const { default: Schedules } = loadMod('codexy-schedules/main.js',w.env);
  w.tasks = () => JSON.parse(w.files.get('/app/codexy-schedules/tasks.json') ?? '{"tasks":[]}').tasks;
  w.seed = tasks => w.files.set('/app/codexy-schedules/tasks.json', JSON.stringify({ version: 1, tasks }));
  w.make = () => {
    const view = new Schedules();
    const jobs = [];
    const cx = { timer: { every() {}, after() {} }, spawn: fn => { jobs.push(fn(cx)); }, notify() { w.notified = (w.notified ?? 0) + 1; }, stop_propagation() {}, focus_handle: () => ({ focus() {} }) };
    view.init({}, cx);
    const settle = async () => { while (jobs.length) await jobs.shift(); };
    return { view, cx, settle };
  };
  return w;
}

const flat = node => (node && typeof node === 'object' && node.items) ? [node, ...node.items.flatMap(flat)] : [];
const byId = (root, id) => flat(root).find(n => n.attrs.id === id);
const texts = root => flat(root).flatMap(n => n.items.filter(i => typeof i === 'string')).join(' | ');
async function click(harness, id) {
  const node = byId(harness.view.render(), id);
  assert.ok(node, `no element ${id}`);
  node.attrs.on_click({}, harness.cx);
  await harness.settle();
}
const dueTask = (over = {}) => {
  const t = model.newTask({ name: 'Probe', thread: THREAD, prompt: 'check', schedule: '10m', terminal: 't9', threadName: 'Fix', ...over }, Date.now() - 3600000, 'task1');
  return { ...t, nextRunAt: Date.now() - 1000, ...over };
};

test('the clock delivers a due task once, into its thread, as a heartbeat', async () => {
  const w = world({ list: [{ address: 't9', app: 'codex', status: 'idle', title: 'Fix | r' }] });
  w.seed([dueTask()]);
  const h = w.make();
  await h.settle();
  const sent = w.execs.filter(e => e[0] === 'codex');
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].slice(0, 4), ['codex', 'queue', '--thread', THREAD]);
  assert.match(sent[0][5], /^<heartbeat>[\s\S]*check[\s\S]*<\/heartbeat>$/);
  const [t] = w.tasks();
  assert.equal(t.runs[0].result, 'queued');
  assert.ok(t.nextRunAt > Date.now());
  await h.view.tick(h.cx);
  assert.equal(w.execs.filter(e => e[0] === 'codex').length, 1, 'a second tick finds nothing due');
  assert.equal(w.notes.length, 0, 'a live session needs no toast');
});

test('a closed terminal still runs, and offers to reopen the session', async () => {
  const w = world();
  w.seed([dueTask({ cwd: '/repo' })]);
  await w.make().settle();
  const [note] = w.notes;
  assert.match(note.title, /background/);
  assert.deepEqual(note.action.args.argv, ['codex', 'resume', THREAD]);
  assert.equal(note.action.args.folder, '/repo');
});

test('a busy agent holds the task, and says why, without sending', async () => {
  const w = world({ list: [{ address: 't9', app: 'codex', status: 'working', title: 'Fix | r' }] });
  w.seed([dueTask()]);
  await w.make().settle();
  assert.equal(w.execs.filter(e => e[0] === 'codex').length, 0);
  assert.equal(w.tasks()[0].deferred, 'The agent is working');
  assert.ok(w.tasks()[0].nextRunAt < Date.now(), 'still due, so it goes as soon as the agent is free');
});

test('a task from the skill has no address, and is still held while its session is busy', async () => {
  const w = world({ list: [{ address: 't5', app: 'codex', status: 'working', title: 'Current name | r' }] });
  w.threadNames = { [THREAD]: 'Current name' };
  w.seed([dueTask({ terminal: null, threadName: 'Old name' })]);
  await w.make().settle();
  assert.equal(w.execs.filter(e => e[0] === 'codex').length, 0);
  assert.equal(w.tasks()[0].deferred, 'The agent is working');
  assert.equal(w.tasks()[0].threadName, 'Current name', 'a rename follows the thread');
});

test('another program at the old address does not count as the session', async () => {
  const w = world({ list: [{ address: 't9', app: 'claude-code', status: 'working', title: 'x' }] });
  w.seed([dueTask()]);
  await w.make().settle();
  assert.equal(w.execs.filter(e => e[0] === 'codex').length, 1);
});

test('a message still queued holds the next one back', async () => {
  const w = world({ pending: 1 });
  w.seed([dueTask()]);
  await w.make().settle();
  assert.equal(w.execs.filter(e => e[0] === 'codex').length, 0);
  assert.match(w.tasks()[0].deferred, /still queued/);
});

test('a blocked agent is skipped, moved on, and reported', async () => {
  const w = world({ list: [{ address: 't9', app: 'codex', status: 'blocked', title: 'Fix | r' }] });
  w.seed([dueTask()]);
  await w.make().settle();
  assert.equal(w.execs.filter(e => e[0] === 'codex').length, 0);
  assert.equal(w.tasks()[0].runs[0].result, 'skipped');
  assert.ok(w.tasks()[0].nextRunAt > Date.now());
  assert.deepEqual(w.notes[0].action, { name: 'agent.focus', args: { terminal: 't9' } });
});

test('a failed send is recorded and announced; three in a row pause it', async () => {
  const w = world({ codexResult: { code: 1, stdout: '', stderr: 'no such thread' } });
  w.seed([dueTask({ fails: 2 })]);
  await w.make().settle();
  const [t] = w.tasks();
  assert.equal(t.runs[0].result, 'failed');
  assert.equal(t.runs[0].detail, 'no such thread');
  assert.equal(t.status, 'paused');
  assert.equal(w.notes[0].level, 'error');
});

test('a run left pending by a reload becomes unknown and is not sent again', async () => {
  const w = world();
  const old = Date.now() - 120000;
  w.seed([{ ...dueTask(), nextRunAt: Date.now() + 500000, runs: [{ id: 'r', at: old, result: 'pending' }] }]);
  await w.make().settle();
  assert.equal(w.tasks()[0].runs[0].result, 'unknown');
  assert.equal(w.execs.filter(e => e[0] === 'codex').length, 0);
});

test('expired tasks stop', async () => {
  const w = world();
  w.seed([dueTask({ expiresAt: Date.now() - 1 })]);
  await w.make().settle();
  assert.equal(w.tasks()[0].status, 'expired');
  assert.equal(w.execs.filter(e => e[0] === 'codex').length, 0);
});

test('an agent’s inbox file becomes a task once, with a warning; a bad one is refused', async () => {
  const w = world();
  w.threadNames = { [THREAD]: 'Named thread' };
  w.files.set('/app/codexy-schedules/inbox/abc.json', JSON.stringify({ name: 'From agent', schedule: '30m', prompt: 'go', thread: THREAD, terminal: 't3' }));
  w.files.set('/app/codexy-schedules/inbox/bad.json', JSON.stringify({ schedule: '1m', prompt: 'go', thread: THREAD }));
  w.files.set('/app/codexy-schedules/inbox/junk.json', '{not json');
  await w.make().settle();
  const tasks = w.tasks();
  assert.deepEqual(tasks.map(t => [t.id, t.createdBy, t.threadName]), [['aabc', 'agent', 'Named thread']]);
  assert.equal(w.notes.filter(n => n.level === 'warning').length, 1);
  assert.equal(w.notes.filter(n => n.level === 'error').length, 2);
  assert.ok(![...w.files.keys()].some(p => p.includes('/inbox/')), 'every file is taken, good or bad');
});

test('an inbox delete removes that task', async () => {
  const w = world();
  w.seed([{ ...dueTask(), nextRunAt: Date.now() + 500000 }]);
  w.files.set('/app/codexy-schedules/inbox/del.json', JSON.stringify({ op: 'delete', id: 'task1' }));
  await w.make().settle();
  assert.deepEqual(w.tasks(), []);
});

test('the clock tells the sidebar row its count and failures, and only when they change', async () => {
  const scan = { apps: { codex: true, claude: true }, codex: [{ id: 'c', name: 'C', status: 'ACTIVE', rrule: 'FREQ=HOURLY;INTERVAL=1', next_run_at: Date.now() + 60000, cwds: [] }, { id: 'p', name: 'P', status: 'PAUSED', rrule: 'FREQ=HOURLY;INTERVAL=1', cwds: [] }], claudeApp: [], claudeSessions: [] };
  const w = world({ scan });
  w.seed([{ ...dueTask(), nextRunAt: Date.now() + 500000, runs: [{ at: 1, result: 'failed' }] }]);
  const h = w.make();
  await h.settle();
  assert.deepEqual(w.shared.get('codexy-schedules.summary'), { count: 2, attention: true });
  const sets = w.sets;
  await h.view.tick(h.cx);
  assert.equal(w.sets, sets, 'setting it redraws every mod');
  assert.deepEqual(flat(h.view.render()), [h.view.render()].filter(n => n.items), 'the clock draws nothing');
});

const panel = async (opts = {}) => {
  const w = world({ overlay: 'o1', ...opts });
  if (opts.seed) w.seed(opts.seed);
  const h = w.make();
  await h.settle();
  return { w, h };
};

test('the panel filters by agent and folds what is paused', async () => {
  const scan = { apps: {}, codex: [{ id: 'c', name: 'Codex one', status: 'ACTIVE', rrule: 'FREQ=HOURLY;INTERVAL=1', next_run_at: Date.now() + 60000, cwds: [] }], claudeApp: [{ id: 'd', name: 'Claude off', cron: '0 9 * * *', enabled: false }], claudeSessions: [] };
  const { h } = await panel({ scan });
  assert.match(texts(h.view.render()), /Codex one/);
  assert.doesNotMatch(texts(h.view.render()), /Claude off/);
  await click(h, 'paused-toggle');
  assert.match(texts(h.view.render()), /Claude off/);
  await click(h, 'filter-claude');
  assert.doesNotMatch(texts(h.view.render()), /Codex one/);
  await click(h, 'filter-codex');
  assert.doesNotMatch(texts(h.view.render()), /Claude off/);
});

test('rows from Claude open to show facts but offer no actions; Codex rows do', async () => {
  const scan = { apps: {}, codex: [{ id: 'c', name: 'Codex one', status: 'ACTIVE', rrule: 'FREQ=HOURLY;INTERVAL=1', next_run_at: Date.now() + 60000, cwds: ['/r'], prompt: 'the prompt', thread_name: 'A thread' }], claudeApp: [{ id: 'd', name: 'Desk', cron: '0 9 * * *', enabled: true, cwd: '/r', prompt: 'p' }], claudeSessions: [] };
  const { h } = await panel({ scan });
  await click(h, 'row-codex:c');
  const shown = texts(h.view.render());
  assert.match(shown, /the prompt/);
  assert.match(shown, /A thread/);
  assert.ok(byId(h.view.render(), 'run-c'), 'Codex can be acted on');
  await click(h, 'filter-claude');
  await click(h, 'row-claude-app:d');
  assert.equal(flat(h.view.render()).filter(n => /^(run|pause|resume|edit|takeover|delete)-/.test(n.attrs.id ?? '')).length, 0, 'Claude can only be read');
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
  assert.match(texts(h.view.render()), /Really delete/);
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
  assert.equal(byId(h.view.render(), 'go-task1'), undefined);
});

test('New: picks the only session, refuses bad input, and creates a working task', async () => {
  const list = [{ address: 't9', app: 'codex', status: 'idle', title: 'Fix | r', space_name: 'S' }];
  const { w, h } = await panel({ list, index: { Fix: [{ id: THREAD, updated_at: '2026-11-01T00:00:00Z' }] } });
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
  await click(h, 'create');
  assert.equal(h.view.view, 'list');
  const [t] = w.tasks();
  assert.equal(t.name, 'look at CI');
  assert.equal(t.schedule, '1h');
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
  const shown = texts(h.view.render());
  assert.match(shown, /updated 2026-11-02/);
  assert.match(shown, /updated 2026-10-01/);
  assert.match(shown, /can’t tell which thread/);
  await click(h, 'session-t1:bbbbbbbbbbbbbbbbbbbb');
  assert.equal(h.view.selected.thread, 'bbbbbbbbbbbbbbbbbbbb');
  await click(h, 'cancel');
  assert.equal(h.view.view, 'list');
});

test('a task file it can’t read is shown, never overwritten', async () => {
  const w = world({ overlay: 'o1' });
  w.files.set('/app/codexy-schedules/tasks.json', '{broken');
  const h = w.make();
  await h.settle();
  assert.match(texts(h.view.render()), /JSON|Unexpected|Expected/);
  assert.equal(w.writes, 0);
  assert.equal(w.files.get('/app/codexy-schedules/tasks.json'), '{broken');
});

// A row from scan.py, as the panel gets it, and the python3 calls it makes back.
const auto = (over = {}) => ({ id: 'watch', sha: 'abc', name: 'Watch CI', prompt: 'line one\nline two', status: 'ACTIVE', kind: 'heartbeat', rrule: 'FREQ=HOURLY;INTERVAL=2', target_thread_id: THREAD, thread_name: 'Fix', cwds: [], synced: true, next_run_at: Date.now() + 600000, last_run_at: 1, ...over });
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
  const box = byId(h.view.render(), 'prompt-codex:watch');
  assert.equal(box.items[0], long);
  assert.equal(box.attrs.max_h, undefined, 'a height cap is what cut them off');
});

test('the Codex row offers what the app offers, and each acts on that task', async () => {
  const { w, h } = await codexPanel(auto());
  for (const id of ['run-watch', 'pause-watch', 'edit-watch', 'takeover-watch', 'delete-watch']) assert.ok(byId(h.view.render(), id), id);
  await click(h, 'pause-watch');
  assert.deepEqual(opsCalls(w).at(-1), ['pause', 'watch', 'abc']);
  await click(h, 'run-watch');
  assert.deepEqual(opsCalls(w).at(-1), ['run', 'watch']);
  assert.match(w.notes.at(-1).body, /Queued/);
});

test('a thread open in a Herdr terminal: the row says why the app can\'t run it, and Run now reaches that terminal', async () => {
  const w = world({ overlay: 1, list: [{ address: 't9', app: 'codex', status: 'idle', title: 'Fix | r' }], scan: { apps: { codex: true }, codex: [auto()], claudeApp: [], claudeSessions: [], errors: [] } });
  const h = w.make();
  await h.settle();
  await click(h, 'row-codex:watch');
  assert.match(texts(h.view.render()), /open in t9/);
  await click(h, 'run-watch');
  assert.deepEqual(opsCalls(w).at(-1), ['run', 'watch']);
  assert.match(w.notes.at(-1).body, /terminal showing this thread, t9/);
});

test('a paused Codex row offers Resume', async () => {
  const { w, h } = await codexPanel(auto({ status: 'PAUSED', next_run_at: null }));
  assert.equal(byId(h.view.render(), 'pause-watch'), undefined);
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
  for (const id of ['run-watch', 'pause-watch', 'resume-watch', 'edit-watch', 'takeover-watch']) assert.equal(byId(h.view.render(), id), undefined, id);
  await click(h, 'repair-watch');
  assert.deepEqual(opsCalls(w).at(-1), ['repair', 'watch', 'abc']);
});

test('a task held by an account can only be read', async () => {
  const { h } = await codexPanel(auto({ hosted: true }));
  for (const id of ['run-watch', 'pause-watch', 'edit-watch', 'delete-watch']) assert.equal(byId(h.view.render(), id), undefined, id);
  assert.match(texts(h.view.render()), /account/);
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
  assert.equal(h.view.view, 'list');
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
  const order = flat(h.view.render()).map(n => n.attrs.id).filter(Boolean);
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
  assert.equal(h.view.view, 'edit');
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
  assert.equal(h.view.view, 'edit');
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
  assert.equal(h.view.view, 'edit');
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
    const task = { ...model.takeover(auto(), { name: 'Watch CI', prompt: 'p', schedule: '2h' }, Date.now(), 'c1'), status };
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

test('checking an installed mod must not start the scheduler', async () => {
  const w = world();
  w.checking = true;
  w.seed([dueTask()]);
  await w.make().settle();
  assert.deepEqual(w.execs, []);
  assert.equal(w.writes, 0);
});

for (const winner of ['another clock', 'pause', 'delete']) {
  test(`a failed claim never sends after losing to ${winner}`, async () => {
    const w = world();
    const due = dueTask();
    const updated = winner === 'delete' ? [] : [winner === 'pause' ? model.pause(due) : model.claim(due, Date.now(), 'winner')];
    w.seed([due]);
    w.beforeWrite = () => {
      w.beforeWrite = null;
      w.seed(updated);
    };
    await w.make().settle();
    assert.equal(w.execs.filter(e => e[0] === 'codex').length, 0);
    assert.deepEqual(w.tasks(), updated);
    assert.deepEqual(w.notes, []);
  });
}

test('a blocked task cannot skip a newly scheduled turn in a concurrent edit', async () => {
  const w = world({ list: [{ address:'t9', app:'codex', status:'blocked', title:'Fix | r' }] });
  const due = dueTask();
  const edited = model.editTask(due, {schedule:'2h'}, Date.now());
  w.seed([due]);
  w.beforeWrite = () => { w.beforeWrite = null; w.seed([edited]); };
  await w.make().settle();
  assert.deepEqual(w.tasks(), [edited]);
  assert.deepEqual(w.notes, []);
});

test('an unreadable queue defers the task until it can be checked', async () => {
  const w = world();
  w.queueError = true;
  w.seed([dueTask()]);
  const h = w.make();
  await h.settle();
  const [waiting] = w.tasks();
  assert.match(waiting.deferred, /queue/i);
  assert.equal(waiting.runs.length, 0);
  w.queueError = false;
  await h.view.tick(h.cx);
  assert.equal(w.tasks()[0].runs[0].result,'queued');
});

test('a send timeout is not announced as a successful background run', async () => {
  const w = world({codexResult:new Error('timed out')});
  w.seed([dueTask()]);
  await w.make().settle();
  assert.equal(w.tasks()[0].runs[0].result,'unknown');
  assert.equal(w.notes[0].level,'warning');
  assert.doesNotMatch(w.notes[0].title,/background/i);
});

test('skill-created tasks cannot impersonate an imported automation and bypass expiration', async () => {
  const w = world();
  w.files.set('/app/codexy-schedules/inbox/req.json', JSON.stringify({
    thread:THREAD, from:{id:'watch'}, prompt:'go', schedule:'2h',
  }));
  await w.make().settle();
  const [t] = w.tasks();
  assert.equal(t.from, undefined);
  assert.equal(t.expiresAt - t.createdAt, 7 * 86400000);
});

test('a rejected task write leaves the new form and message intact', async () => {
  const {w,h} = await panel({list:[{address:'t9',app:'codex',title:'Fix | r'}],index:{Fix:[{id:THREAD}]}});
  await click(h, 'new');
  h.view.message.set_value('keep this draft');
  w.beforeWrite = () => { throw new Error('disk full'); };
  await click(h, 'create');
  assert.equal(h.view.view,'new');
  assert.equal(h.view.message.value(),'keep this draft');
  assert.match(h.view.formError,/disk full/);
  assert.deepEqual(w.tasks(),[]);
});

const OTHER = '00000000-0000-4000-8000-000000000018';
const liveCodex = { address:'t9', app:'codex', status:'idle', title:'Fix | r', focused:true };

function bind(w, sid, over = {}) {
  w.terms = [{address:'t9',pid:42,created_ms:10,state:'live',foreground:{pid:43}}];
  w.shared.set('codexy-projects.bindings', {t9:{kind:'codex',pid:42,created_ms:10,fg:43,sid,...over}});
}

test('New: focused is not enough to pick one of two threads with the same name', async () => {
  const {h} = await panel({list:[liveCodex],index:{Fix:[{id:OTHER},{id:THREAD}]}});
  await click(h,'new');
  assert.equal(h.view.selected, null);
  await click(h,'session-t9:'+THREAD);
  assert.equal(h.view.selected.thread,THREAD);
});

test('New uses the verified thread, never its same-name sibling, and rechecks on save', async () => {
  const {w,h} = await panel({list:[liveCodex],index:{Fix:[{id:OTHER},{id:THREAD}]}});
  bind(w,THREAD);
  await click(h,'new');
  assert.equal(h.view.selected.thread,THREAD);
  assert.equal(byId(h.view.render(),'session-t9:'+OTHER),undefined);
  h.view.message.set_value('send only to the selected conversation');
  bind(w,OTHER);
  await click(h,'create');
  assert.deepEqual(w.tasks(),[]);
  assert.equal(h.view.view,'new');
  assert.match(h.view.formError,/session/i);
});

test('New recognizes a verified thread before Codex gives it a name', async () => {
  const {w,h} = await panel({list:[{...liveCodex,title:'r'}]});
  bind(w,THREAD);
  await click(h,'new');
  assert.equal(h.view.selected?.thread,THREAD);
});

test('an older sidebar with a shared session map still disambiguates same-name threads', async () => {
  const {w,h} = await panel({list:[liveCodex],index:{Fix:[{id:OTHER},{id:THREAD}]}});
  w.shared.set('codexy-projects.sessions',{t9:THREAD});
  await click(h,'new');
  assert.equal(h.view.selected.thread, THREAD);
});

test('a rejected or stale process binding cannot open a lookalike or offer the wrong target', async () => {
  const {w,h} = await panel({seed:[dueTask()],list:[liveCodex],index:{Fix:[{id:THREAD}]}});
  w.shared.set('codexy-projects.sessions',{t9:THREAD});
  await click(h,'row-herdr:task1');
  for (const [id,change] of [[null,{}],[OTHER,{}],[THREAD,{fg:55}],[THREAD,{created_ms:9}],[THREAD,{pid:1}]]) {
    bind(w,id,change);
    assert.equal(byId(h.view.render(),'go-task1'),undefined);
  }
  await click(h,'new');
  assert.equal(h.view.selected,null);
});

test('a live binding wins over a stale title for busy detection and focus', async () => {
  const list = [{...liveCodex,status:'working',title:'New title | r'}];
  const w = world({list});
  bind(w,THREAD);
  w.seed([dueTask()]);
  await w.make().settle();
  assert.equal(w.execs.filter(e=>e[0]==='codex').length,0);
  assert.match(w.tasks()[0].deferred,/working/);
  const {w:app,h} = await panel({list,scan:{codex:[auto()],apps:{codex:true}}});
  bind(app,THREAD);
  await click(h,'row-codex:watch');
  assert.match(texts(h.view.render()),/open in t9/);
  bind(app,OTHER);
  assert.doesNotMatch(texts(h.view.render()),/open in t9/);
});

test('a different busy conversation with the same title does not hold the target', async () => {
  const w = world({list:[{...liveCodex,status:'working'}]});
  bind(w,OTHER);
  w.seed([dueTask()]);
  await w.make().settle();
  const sent = w.execs.filter(e=>e[0]==='codex');
  assert.equal(sent.length,1);
  assert.equal(sent[0][3],THREAD);
});

test('a stale Go to session button rechecks before focusing', async () => {
  const {w,h} = await panel({seed:[dueTask()],list:[liveCodex]});
  bind(w,THREAD);
  await click(h,'row-herdr:task1');
  const go = byId(h.view.render(),'go-task1');
  bind(w,OTHER);
  go.attrs.on_click({},h.cx);
  assert.deepEqual(w.closed,[]);
  assert.deepEqual(w.runs,[]);
});
