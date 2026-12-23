import test from 'node:test';
import assert from 'node:assert/strict';
import { claim, editTask, pause } from '../mods/codexy-schedules/tasks.mjs';
import { THREAD, world, flat, dueTask } from './schedules-fixture.mjs';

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
  await h.view.tick();
  assert.equal(w.execs.filter(e => e[0] === 'codex').length, 1, 'a second tick finds nothing due');
  assert.equal(w.notes.length, 0, 'a live session needs no toast');
});

test('a live client can consume a queued message without a daemon', async () => {
  const w = world({
    list: [{ address: 't9', app: 'codex', status: 'idle', title: 'Fix | r' }],
    codexResult: { code: 0, stdout: 'Queued message', stderr: 'Warning: message was queued, but could not resume thread ' + THREAD },
  });
  w.seed([dueTask()]);
  await w.make().settle();
  const [run] = w.tasks()[0].runs;
  assert.equal(run.result, 'queued');
  assert.equal(run.detail, undefined);
  assert.deepEqual(w.notes, []);
});

test('a closed terminal gets a queue receipt and an action to open the same thread', async () => {
  const w = world();
  w.seed([dueTask({ cwd: '/repo' })]);
  await w.make().settle();
  const [note] = w.notes;
  assert.match(note.title, /queued/i);
  assert.deepEqual(note.action.args.argv, ['codex', 'resume', THREAD]);
  assert.equal(note.action.args.folder, '/repo');
});

test('a successful queue with a failed resume is not a background run or a reason to resend', async () => {
  const stderr = 'Warning: message was queued, but could not resume thread ' + THREAD;
  const w = world({ codexResult: { code: 0, stdout: 'Queued message', stderr } });
  w.seed([dueTask()]);
  const h = w.make();
  await h.settle();
  await h.view.tick();
  const [run] = w.tasks()[0].runs;
  assert.equal(run.result, 'queued');
  assert.match(run.detail, /could not resume/i);
  assert.equal(w.notes[0].level, 'warning');
  assert.equal(w.notes[0].body, run.detail);
  assert.deepEqual(w.notes[0].action.args.argv, ['codex', 'resume', THREAD]);
  assert.equal(w.execs.filter(e => e[0] === 'codex').length, 1);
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
  assert.deepEqual(w.shared.get('codexy-schedules.summary'), { count: 2, attention: 1 });
  const sets = w.sets;
  await h.view.tick();
  assert.equal(w.sets, sets, 'setting it redraws every mod');
  assert.deepEqual(flat(h.render()), [h.render()].filter(n => n.items), 'the clock draws nothing');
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
    const updated = winner === 'delete' ? [] : [winner === 'pause' ? pause(due) : claim(due, Date.now(), 'winner')];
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
  const edited = editTask(due, {schedule:'2h'}, Date.now());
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
  assert.equal(w.shared.get('codexy-schedules.summary').attention,1);
  w.queueError = false;
  await h.view.tick();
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

test('skill-created tasks have no deadline and cannot impersonate an imported automation', async () => {
  const w = world();
  w.files.set('/app/codexy-schedules/inbox/req.json', JSON.stringify({
    thread:THREAD, from:{id:'watch'}, prompt:'go', schedule:'2h',
  }));
  await w.make().settle();
  const [t] = w.tasks();
  assert.equal(t.from, undefined);
  assert.equal(t.expiresAt, null);
  assert.match(w.notes[0].body, /No end date.*unattended/);
});
