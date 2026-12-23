import * as calendar from '../mods/codexy-schedules/calendar.mjs';
import { buildRows, isLate, nextLabel } from '../mods/codexy-schedules/rows.mjs';
import * as rrule from '../mods/codexy-schedules/rrule.mjs';
import * as targets from '../mods/codexy-schedules/targets.mjs';
import * as tasks from '../mods/codexy-schedules/tasks.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';

const at = (y, mo, d, h = 0, mi = 0) => new Date(y, mo - 1, d, h, mi).getTime();
const MIN = 60000, DAY = 86400000;
const task = (over = {}) => tasks.newTask({ thread: '00000000-0000-4000-8000-000000000017', prompt: 'check CI', schedule: '10m', ...over }, at(2026, 11, 3, 9), 'task1');

test('intervals keep their phase and collapse missed runs into one', () => {
  const anchor = at(2026, 11, 3, 9);
  assert.equal(calendar.nextRun('10m', anchor, anchor), anchor + 10 * MIN);
  // Asleep for 95 minutes: one next run, on the original 10-minute grid, not nine catch-ups.
  assert.equal(calendar.nextRun('10m', anchor + 95 * MIN, anchor), anchor + 100 * MIN);
});

test('cron runs in local time, and strictly after the moment given', () => {
  assert.equal(calendar.nextRun('0 9 * * *', at(2026, 11, 3, 8, 59)), at(2026, 11, 3, 9));
  assert.equal(calendar.nextRun('0 9 * * *', at(2026, 11, 3, 9)), at(2026, 11, 4, 9));
  assert.equal(calendar.nextRun('*/15 * * * *', at(2026, 11, 3, 9, 1)), at(2026, 11, 3, 9, 15));
  assert.equal(calendar.nextRun('59 23 31 12 *', at(2026, 11, 3)), at(2026, 12, 31, 23, 59));
});

test('weekday forms: ranges, names, and 7 as Sunday', () => {
  // 2026-11-07 is a Saturday.
  assert.equal(calendar.nextRun('0 9 * * 1-5', at(2026, 11, 7)), at(2026, 11, 9, 9));
  assert.equal(calendar.nextRun('0 9 * * mon', at(2026, 11, 7)), at(2026, 11, 9, 9));
  assert.equal(calendar.nextRun('0 9 * * 7', at(2026, 11, 7)), at(2026, 11, 8, 9));
});

test('restricted day-of-month and day-of-week match on either, as cron does', () => {
  // The 15th or any Monday; from Nov 10 (Tue) the 15th comes before the next Monday (16th).
  assert.equal(calendar.nextRun('0 0 15 * 1', at(2026, 11, 10)), at(2026, 11, 15));
});

test('nonsense is refused and an impossible date never runs', () => {
  for (const bad of ['', 'soon', '5s', '0m', '61 * * * *', '* * * *', '0 9 32 * *', '0 25 * * *', '5-1 * * * *']) {
    assert.equal(calendar.parseSchedule(bad), null, bad);
  }
  assert.match(calendar.scheduleError('0 0 31 2 *', at(2026, 11, 3)), /never runs/);
});

test('anything closer together than five minutes is refused, including cron gaps', () => {
  const now = at(2026, 11, 3);
  assert.equal(calendar.scheduleError('5m', now), null);
  assert.equal(calendar.scheduleError('*/5 * * * *', now), null);
  assert.match(calendar.scheduleError('1m', now), /5 minutes/);
  assert.match(calendar.scheduleError('* * * * *', now), /5 minutes/);
  assert.match(calendar.scheduleError('0,1 9 * * *', now), /5 minutes/);
});

test('schedules read as words', () => {
  const cases = {
    '5m': 'Every 5 min', '2h': 'Every 2 h', '*/30 * * * *': 'Every 30 min', '7 * * * *': 'Hourly at :07',
    '0 9 * * *': 'Daily 09:00', '0 9 * * 1-5': 'Weekdays 09:00', '30 13 * * 0': 'Sun 13:30', '0 */4 * * *': 'Every 4 h at :00',
    '59 23 31 12 *': 'Dec 31 23:59', '1,2 3 * * *': '1,2 3 * * *',
  };
  for (const [line, words] of Object.entries(cases)) assert.equal(calendar.describeSchedule(line), words);
});

test('every RRULE form on this machine reads as words', () => {
  const local = (h, mi) => { const d = new Date(Date.UTC(2026, 0, 15, h, mi)); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
  assert.equal(rrule.describeRrule('FREQ=HOURLY;INTERVAL=6'), 'Every 6 h');
  assert.equal(rrule.describeRrule('RRULE:FREQ=HOURLY;INTERVAL=1'), 'Hourly');
  assert.equal(rrule.describeRrule('FREQ=MINUTELY;INTERVAL=30'), 'Every 30 min');
  assert.equal(rrule.describeRrule('DTSTART;TZID=Asia/Shanghai:20261029T183000\nRRULE:FREQ=MINUTELY;INTERVAL=30;BYSECOND=0'), 'Every 30 min');
  assert.equal(rrule.describeRrule('FREQ=DAILY;BYHOUR=9;BYMINUTE=0;BYSECOND=0'), 'Daily 09:00');
  assert.equal(rrule.describeRrule('DTSTART:20261019T120000Z\nRRULE:FREQ=DAILY;BYHOUR=12;BYMINUTE=0;BYSECOND=0'), `Daily ${local(12, 0)}`);
  assert.equal(rrule.describeRrule('DTSTART:20261004T000000Z\nRRULE:FREQ=DAILY;INTERVAL=3;BYHOUR=0;BYMINUTE=0'), `Every 3 d ${local(0, 0)}`);
  assert.match(rrule.describeRrule('DTSTART:20261004T080000Z\nRRULE:FREQ=WEEKLY;BYHOUR=8;BYMINUTE=0;BYDAY=SU'), /^(Sat|Sun|Mon) \d\d:\d\d$/);
});

test('Codex titles give their thread, spinner and attention prefix or not', () => {
  assert.equal(targets.threadName('比较终端版与 Codex App 功能 | PlayGround'), '比较终端版与 Codex App 功能');
  assert.equal(targets.threadName('⠹ Fix login | repo'), 'Fix login');
  assert.equal(targets.threadName('[ ! ] Action Required | Fix login | repo'), 'Fix login');
  assert.equal(targets.threadName('a | b | repo'), 'a | b');
  assert.equal(targets.threadName('PlayGround'), '');
  assert.equal(targets.threadName(''), '');
});

test('session choices: unique, reused and unnamed threads stay distinct', () => {
  const one = [{ id: 'a' }], two = [{ id: 'new' }, { id: 'old' }];
  const list = [
    { address: 't1', app: 'codex', title: 'Solo | r', space_name: 'S' },
    { address: 't2', app: 'codex', title: 'Twice | r', space_name: 'S' },
    { address: 't3', app: 'codex', title: 'r', space_name: 'S' },
    { address: 't4', app: 'claude-code', title: 'Solo | r', space_name: 'S' },
  ];
  const got = targets.sessionChoices(list, { Solo: one, Twice: two });
  assert.deepEqual(got.map(c => [c.address, c.threads.length]), [['t1', 1], ['t2', 2], ['t3', 0]]);
});

test('the clock waits, defers while busy, skips when blocked, delivers when free', () => {
  const t = task();
  const due = t.nextRunAt;
  assert.equal(tasks.decide(t, due - 1, null, 0).action, 'wait');
  assert.equal(tasks.decide(t, due, { status: 'working' }, 0).action, 'defer');
  assert.equal(tasks.decide(t, due, { status: 'blocked' }, 0).action, 'skip');
  assert.equal(tasks.decide(t, due, { status: 'idle' }, 0).action, 'deliver');
  assert.equal(tasks.decide(t, due, { status: 'done' }, 0).action, 'deliver');
  assert.equal(tasks.decide(t, due, null, 0).action, 'deliver', 'no TUI: still runs, in the background');
});

test('a message nothing picked up holds the next one back, so they never stack', () => {
  const t = task();
  assert.equal(tasks.decide(t, t.nextRunAt, { status: 'idle' }, 1).action, 'defer');
  assert.equal(tasks.decide(t, t.nextRunAt, null, 1).action, 'defer');
});

test('new tasks have no deadline; paused tasks wait and legacy deadlines still apply', () => {
  const t = task();
  assert.equal(t.expiresAt, null);
  assert.equal(tasks.decide(t, t.createdAt + 8 * DAY, null, 0).action, 'deliver');
  assert.equal(tasks.decide(tasks.pause(t), t.nextRunAt, null, 0).action, 'wait');
  const legacy = { ...t, expiresAt: t.createdAt + 7 * DAY };
  const edited = tasks.editTask(legacy, { prompt:'updated' }, t.createdAt + DAY);
  assert.equal(tasks.decide(edited, legacy.expiresAt, null, 0).action, 'expire');
});

test('claiming moves the task on first, so a second look finds nothing due', () => {
  const t = task();
  const now = t.nextRunAt + 5 * MIN;
  const c = tasks.claim(t, now, 'r1');
  assert.equal(tasks.decide(c, now, null, 0).action, 'wait');
  assert.equal(c.nextRunAt, t.createdAt + 20 * MIN);
  assert.deepEqual(c.runs[0], { id: 'r1', at: now, scheduledAt: t.nextRunAt, result: 'pending' });
});

test('a run lost to a reload is marked unknown and never resent', () => {
  const t = tasks.claim(task(), at(2026, 11, 3, 9, 10), 'r1');
  assert.equal(tasks.settle(t, at(2026, 11, 3, 9, 10) + 1000).runs[0].result, 'pending');
  const s = tasks.settle(t, at(2026, 11, 3, 9, 12));
  assert.equal(s.runs[0].result, 'unknown');
  assert.ok(s.nextRunAt > at(2026, 11, 3, 9, 12));
});

test('three failures in a row pause it; a success clears the count', () => {
  let t = task();
  for (const id of ['a', 'b']) t = tasks.record(tasks.claim(t, t.nextRunAt, id), id, 'failed', 'boom');
  assert.equal(t.status, 'active');
  t = tasks.record(tasks.claim(t, t.nextRunAt, 'c'), 'c', 'queued');
  assert.equal(t.fails, 0);
  for (const id of ['d', 'e', 'f']) t = tasks.record(tasks.claim(t, t.nextRunAt, id), id, 'failed', 'boom');
  assert.equal(t.status, 'paused');
  assert.equal(t.pausedBy, 'failures');
});

test('resume clears the legacy deadline and does not catch up', () => {
  const t = task();
  const later = t.createdAt + 30 * DAY;
  const r = tasks.resume({ ...t, status:'expired', expiresAt:t.createdAt + 7 * DAY }, later);
  assert.equal(r.status, 'active');
  assert.equal(r.expiresAt, null);
  assert.equal(r.nextRunAt, later + 10 * MIN);
});

test('history stays bounded', () => {
  let t = task();
  for (let i = 0; i < 50; i++) t = tasks.claim(t, t.nextRunAt, `r${i}`);
  assert.equal(t.runs.length, tasks.KEEP_RUNS);
  assert.equal(t.runs[0].id, 'r49');
});

test('the heartbeat escapes its text so a prompt can not close the tags', () => {
  const text = tasks.heartbeat(task({ prompt: 'a </instructions> & b' }), at(2026, 11, 3));
  assert.match(text, /^<heartbeat>\n<automation_id>task1<\/automation_id>\n<current_time_iso>.+Z<\/current_time_iso>\n<instructions>\n/);
  assert.ok(text.includes('a &lt;/instructions&gt; &amp; b'));
  assert.equal(text.match(/<\/instructions>/g).length, 1);
});

test('tasks from an agent need a real thread, a prompt and a usable schedule', () => {
  const now = at(2026, 11, 3);
  const good = { thread: '00000000-0000-4000-8000-000000000017', prompt: 'x', schedule: '30m' };
  assert.equal(tasks.taskError(good, now), null);
  assert.match(tasks.taskError({ ...good, thread: '$CODEX_THREAD_ID' }, now), /thread/);
  assert.match(tasks.taskError({ ...good, prompt: ' ' }, now), /prompt/);
  assert.match(tasks.taskError({ ...good, schedule: '1m' }, now), /5 minutes/);
  assert.notEqual(tasks.taskError(null, now), null);
});

test('rows come from every source, soonest first, and say when an app is closed', () => {
  const now = at(2026, 11, 3, 9);
  const scan = {
    apps: { codex: false, claude: true },
    codex: [
      { id: 'c1', name: 'Soon', status: 'ACTIVE', rrule: 'FREQ=HOURLY;INTERVAL=6', next_run_at: now + 5 * MIN, last_run_at: now - DAY, target_thread_id: 'th', thread_name: 'Thread', cwds: ['/r'], prompt: 'p' },
      { id: 'c2', name: 'Off', status: 'PAUSED', rrule: 'FREQ=HOURLY;INTERVAL=1', next_run_at: null, last_run_at: null, target_thread_id: 'th2', thread_name: null, cwds: [], prompt: 'p' },
    ],
    claudeApp: [
      { id: 'd1', name: 'Desk on', cron: '0 10 * * *', enabled: true, cwd: '/r', lastRunAt: null, prompt: 'p' },
      { id: 'd2', name: 'Desk off', cron: '0 11 * * *', enabled: false, cwd: '/r', lastRunAt: null, prompt: 'p' },
    ],
    claudeSessions: [
      { kind: 'cron', id: 'j1', sessionId: 's', session: 'play', cwd: '/r', cron: '59 23 31 12 *', recurring: false, prompt: 'One shot', createdAt: now, nextFireAt: at(2026, 12, 31, 23, 59) },
      { kind: 'cron', id: 'j2', sessionId: 's', session: 'play', cwd: '/r', cron: '*/30 * * * *', recurring: true, prompt: 'Loop', createdAt: now - DAY, nextFireAt: now - DAY + MIN },
      { kind: 'cron', id: 'j3', sessionId: 's', session: 'play', cwd: '/r', cron: '*/30 * * * *', recurring: true, prompt: 'Expired by age', createdAt: now - 8 * DAY, nextFireAt: 1 },
      { kind: 'cron', id: 'j4', sessionId: 's', session: 'play', cwd: '/r', cron: '0 1 1 1 *', recurring: false, prompt: 'Already fired', createdAt: now - DAY, nextFireAt: now - DAY },
    ],
  };
  const rows = buildRows([task()], scan, now);
  const names = rows.map(r => r.name);
  assert.ok(!names.includes('Expired by age') && !names.includes('Already fired'));
  assert.deepEqual(names.slice(0, 3), ['Soon', 'check CI', 'Loop']);
  assert.equal(rows.find(r => r.name === 'Soon').note, 'The ChatGPT app is closed, so this won’t run');
  assert.equal(rows.find(r => r.name === 'Off').state, 'paused');
  assert.equal(rows.find(r => r.name === 'Desk on').note, null);
  assert.equal(rows.find(r => r.name === 'Desk off').next, null);
  assert.equal(rows.find(r => r.name === 'Loop').next, at(2026, 11, 3, 9, 30));
  assert.equal(rows.find(r => r.name === 'One shot').when, 'Once, Dec 31 23:59');
  assert.equal(rows.filter(r => r.own).length, 1);
});

test('next-run labels stay short and honest', () => {
  const now = at(2026, 11, 3, 9);
  assert.equal(nextLabel({ state: 'active', next: now + 5 * MIN }, now), 'in 5m');
  assert.equal(nextLabel({ state: 'active', next: now + 3 * 3600000 }, now), 'in 3h');
  assert.equal(nextLabel({ state: 'active', next: now + 3 * DAY }, now), 'in 3d');
  assert.equal(nextLabel({ state: 'active', next: now - 2 * DAY }, now), 'Overdue 2d');
  assert.equal(nextLabel({ state: 'active', next: now - MIN }, now), 'Due now', 'the apps run minutes either side');
  assert.equal(isLate({ state: 'active', next: now - MIN }, now), false);
  assert.equal(isLate({ state: 'active', next: now - 11 * MIN }, now), true);
  assert.equal(isLate({ state: 'paused', next: null }, now), false);
  assert.equal(nextLabel({ state: 'paused', next: null }, now), 'Paused');
  assert.equal(nextLabel({ state: 'expired', next: null }, now), 'Expired');
  assert.equal(nextLabel({ state: 'active', next: now + MIN, deferred: 'busy' }, now), 'Waiting');
});

test('a task finds its terminal by title first, since agents can not see their own address', () => {
  const codex = (address, title, status = 'idle') => ({ address, app: 'codex', title, status });
  const fix = codex('t1', 'Fix | r'), other = codex('t2', 'Other | r');
  assert.equal(targets.agentFor({ terminal: null }, [fix, other], 'Fix'), fix, 'no address at all, as from the skill');
  assert.equal(targets.agentFor({ terminal: 't9' }, [fix], 'Fix'), fix, 'resumed in another terminal');
  assert.equal(targets.agentFor({ terminal: 't2' }, [other], 'Fix'), null, 'its old terminal moved on to another thread');
  assert.equal(targets.agentFor({ terminal: null }, [other], 'Fix'), null, 'nothing shows it, so it runs in the background');
  assert.equal(targets.agentFor({ terminal: 't1' }, [codex('t1', 'r')], 'Fix').address, 't1', 'an untitled terminal keeps its address');
  assert.equal(targets.agentFor({ terminal: 't1', threadName: 'Fix' }, [{ address: 't1', app: 'claude-code', title: 'Fix | r' }]), null, 'another program does not count');
  const busy = codex('t3', 'Fix | r', 'working');
  assert.equal(targets.agentFor({ terminal: null }, [fix, busy], 'Fix'), busy, 'two terminals on one thread: the busiest counts');
});

test('an RRULE becomes the schedule that means the same, or nothing', () => {
  for (const [rule, want] of [
    ['FREQ=MINUTELY;INTERVAL=30', '30m'],
    ['FREQ=HOURLY;INTERVAL=3', '3h'],
    ['FREQ=HOURLY;INTERVAL=24;BYMINUTE=0', '1d'],
    ['FREQ=HOURLY;INTERVAL=1;BYMINUTE=15', '15 * * * *'],
    ['FREQ=HOURLY;INTERVAL=2;BYMINUTE=15', '15 */2 * * *'],
    ['FREQ=DAILY;BYHOUR=9;BYMINUTE=0;BYSECOND=0', '0 9 * * *'],
    ['RRULE:FREQ=DAILY;BYHOUR=9,18;BYMINUTE=30;BYSECOND=0', '30 9,18 * * *'],
    ['FREQ=WEEKLY;BYDAY=MO,FR;BYHOUR=8;BYMINUTE=5;BYSECOND=0', '5 8 * * 1,5'],
    ['DTSTART;TZID=Asia/Shanghai:20261029T183000\nRRULE:FREQ=MINUTELY;INTERVAL=30', '30m'],
    ['DTSTART;TZID=Asia/Shanghai:20261029T183000\nRRULE:FREQ=DAILY;BYHOUR=18;BYMINUTE=0', null],
    ['FREQ=MONTHLY;BYMONTHDAY=1', null],
    ['FREQ=DAILY;COUNT=3', null],
    ['FREQ=DAILY;BYHOUR=9;BYMINUTE=0;BYSECOND=30', null],
    ['', null],
    [null, null],
  ]) assert.equal(rrule.scheduleFromRrule(rule), want, rule);
});

test('a UTC rule keeps its moment when it becomes local cron', () => {
  const h = new Date(Date.UTC(2026, 0, 4, 12, 0)).getHours();
  assert.equal(rrule.scheduleFromRrule('DTSTART:20261019T120000Z\nRRULE:FREQ=DAILY;BYHOUR=12;BYMINUTE=0;BYSECOND=0'), `0 ${h} * * *`);
});

test('a schedule typed in the panel becomes the RRULE the app understands', () => {
  for (const [text, want] of [
    ['30m', 'FREQ=MINUTELY;INTERVAL=30'],
    ['2h', 'FREQ=HOURLY;INTERVAL=2'],
    ['1d', 'FREQ=HOURLY;INTERVAL=24'],
    ['*/10 * * * *', 'FREQ=MINUTELY;INTERVAL=10'],
    ['15 * * * *', 'FREQ=HOURLY;INTERVAL=1;BYMINUTE=15'],
    ['15 */2 * * *', 'FREQ=HOURLY;INTERVAL=2;BYMINUTE=15'],
    ['0 9 * * *', 'FREQ=DAILY;BYHOUR=9;BYMINUTE=0;BYSECOND=0'],
    ['0 9 * * 1-5', 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;BYHOUR=9;BYMINUTE=0;BYSECOND=0'],
    ['FREQ=DAILY;BYHOUR=9;BYMINUTE=0', 'FREQ=DAILY;BYHOUR=9;BYMINUTE=0'],
    ['DTSTART:20261019T120000Z RRULE:FREQ=DAILY;BYHOUR=12', 'DTSTART:20261019T120000Z\nRRULE:FREQ=DAILY;BYHOUR=12'],
    ['DTSTART;TZID=Asia/Shanghai:20261029T183000 RRULE:FREQ=MINUTELY;INTERVAL=30', 'DTSTART;TZID=Asia/Shanghai:20261029T183000\nRRULE:FREQ=MINUTELY;INTERVAL=30'],
    ['0 9 1 * *', null],
    ['0m', null],
    ['nonsense', null],
    ['FREQ=NEVER', null],
  ]) assert.equal(rrule.rruleFromSchedule(text), want, text);
});

test('every schedule the panel can turn into a rule comes back as itself', () => {
  for (const s of ['30m', '2h', '1d', '15 * * * *', '15 */2 * * *', '0 9 * * *', '0 9 * * 1,2,3,4,5']) {
    assert.equal(rrule.scheduleFromRrule(rrule.rruleFromSchedule(s)), s);
  }
});

const automation = (over = {}) => ({ id: 'watch', sha: 'h', name: 'Watch', prompt: 'look', status: 'ACTIVE', kind: 'heartbeat', rrule: 'FREQ=HOURLY;INTERVAL=2', target_thread_id: 'th', thread_name: 'Thread', cwds: [], synced: true, next_run_at: 5000000, last_run_at: 1, ...over });

test('a taken-over task keeps its turn, its thread and its automation id, and has no seven-day limit', () => {
  const t = tasks.takeover(automation(), { name: 'Watch', prompt: 'look', schedule: '2h' }, 1000000, 'c1');
  assert.equal(t.thread, 'th');
  assert.equal(t.status, 'active');
  assert.equal(t.nextRunAt, 5000000, 'it runs when the app would have');
  assert.equal(t.expiresAt, null);
  assert.equal(tasks.decide(t, 1000000 + 365 * 24 * 3600000, null, 0).action, 'deliver', 'not expired a year on');
  assert.equal(tasks.resume({ ...t, status: 'paused' }, 2000000).expiresAt, null, 'nor by being resumed');
  assert.match(tasks.heartbeat(t, 1000000), /<automation_id>watch<\/automation_id>/, 'the agent finds that automation\'s memory by this id');
});

test('running a taken-over task early doesn\'t lose the turn it kept from the app', () => {
  const t = tasks.takeover(automation(), { prompt: 'look', schedule: '2h' }, 1000000, 'c1');
  assert.equal(tasks.claim(t, 2000000, 'r').nextRunAt, 5000000);
  assert.equal(tasks.claim(t, 5000000, 'r').nextRunAt, 5000000 + 2 * 3600000, 'and when that turn comes, the next is a period on');
});

test('takeover uses the edited schedule and never fires a wall-clock turn twice for Codex jitter', () => {
  const now = at(2026, 12, 12, 7, 24);
  const a = automation({ rrule: 'FREQ=DAILY;BYHOUR=9;BYMINUTE=0', next_run_at: at(2026, 12, 12, 9) - 54000 });
  const take = schedule => tasks.takeover(a, { prompt: 'check', schedule }, now, 'test');
  assert.equal(take('26 7 * * *').nextRunAt, now + 2 * MIN);
  assert.equal(take('1h').nextRunAt, now + 60 * MIN);
  const kept = take('0 9 * * *');
  assert.equal(kept.nextRunAt, at(2026, 12, 12, 9));
  assert.equal(tasks.claim(kept, kept.nextRunAt, 'r').nextRunAt, at(2026, 12, 13, 9));
});

test('a paused automation stays paused when taken over', () => {
  const t = tasks.takeover(automation({ status: 'PAUSED', next_run_at: null }), { prompt: 'look', schedule: '2h' }, 1000000, 'c1');
  assert.equal(t.status, 'paused');
  assert.equal(tasks.decide(t, t.nextRunAt + 1, null, 0).action, 'wait');
});

test('editing a task: a new schedule starts from now, an unchanged one keeps its turn', () => {
  const t = { ...tasks.newTask({ name: 'a', schedule: '1h', prompt: 'p', thread: 'x' }, 0, 'i'), nextRunAt: 777 };
  const same = tasks.editTask(t, { name: 'b', schedule: '1h', prompt: 'q' }, 1000);
  assert.deepEqual([same.name, same.prompt, same.nextRunAt], ['b', 'q', 777]);
  const moved = tasks.editTask(t, { name: 'b', schedule: '2h', prompt: 'q' }, 1000);
  assert.equal(moved.nextRunAt, 1000 + 2 * 3600000);
  assert.equal(moved.anchor, 1000);
});

test('rows: a taken-over automation shows once, and warns if it would run twice or has gone', () => {
  const now = 1000000;
  const t = tasks.takeover(automation(), { name: 'Watch', prompt: 'look', schedule: '2h' }, now, 'c1');
  const paused = automation({ status: 'PAUSED' });
  let rows = buildRows([t], { codex: [paused], apps: {} }, now);
  assert.deepEqual(rows.map(r => r.key), ['herdr:c1']);
  assert.equal(rows[0].source, 'Herdr, from Codex app');
  assert.equal(rows[0].note, null);
  assert.equal(rows[0].original, paused);
  rows = buildRows([t], { codex: [automation()], apps: {} }, now);
  assert.match(rows[0].note, /runs twice/);
  rows = buildRows([t], { codex: [], apps: {} }, now);
  assert.match(rows[0].note, /gone/);
  assert.equal(rows[0].original, null);
});

test('rows: what a Codex automation shows in each of its states', () => {
  const row = (a, apps = { codex: true }) => buildRows([], { codex: [a], apps }, 1000).find(r => r.key === 'codex:watch');
  assert.equal(row(automation()).state, 'active');
  assert.equal(row(automation()).next, 5000000);
  assert.equal(row(automation()).note, null);
  assert.equal(row(automation({ status: 'PAUSED' })).state, 'paused');
  assert.equal(row(automation({ synced: false })).next, null, 'a time from before the change means nothing');
  assert.match(row(automation({ synced: false })).note, /within 5 minutes/);
  assert.match(row(automation({ synced: false }), { codex: false }).note, /closed/);
  assert.equal(row(automation({ status: 'PAUSED', synced: false })).note, null, 'the app\'s check skips paused files, so there is nothing to wait for');
  const broken = row(automation({ broken: true }));
  assert.equal(broken.state, 'paused', 'the app isn\'t running it, whatever the file says');
  assert.match(broken.note, /can’t read/);
  assert.match(row(automation({ hosted: true })).note, /account/);
});

test('the five minute floor applies to a full day, not only the next twelve turns', () => {
  const now = at(2026,11,3,8,59);
  assert.match(calendar.scheduleError('0,5,10,15,20,25,30,35,40,45,50,55,59 9,10 * * *',now), /5 minutes/);
  assert.match(calendar.scheduleError('0,58 0,2,4,6,8,10,12,14,16,18,20,23 * * *',now), /5 minutes/);
  assert.equal(calendar.scheduleError('0,58 0,23 * * 1',now), null);
});

test('a leap day clock always advances to another leap day', () => {
  const feb = '0 0 29 2 *';
  assert.equal(calendar.nextRun(feb,at(2028,2,29)),at(2032,2,29));
  assert.equal(calendar.nextRun(feb,at(2096,2,29)),at(2104,2,29));
});
