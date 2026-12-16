import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCAN = join(dirname(fileURLToPath(import.meta.url)), '..', 'mods', 'codexy-schedules', 'scan.py');

function fixture() {
  const home = mkdtempSync(join(tmpdir(), 'schedules-scan-'));
  mkdirSync(join(home, '.codex', 'sqlite'), { recursive: true });
  execFileSync('sqlite3', [join(home, '.codex', 'sqlite', 'codex.db'),
    `create table automations (id text, name text, prompt text, status text, kind text, rrule text, next_run_at int, last_run_at int, cwds text, target_thread_id text, notification_policy text, account_id text, secret text);
     insert into automations values ('a1','Hourly','do it','ACTIVE','heartbeat','FREQ=HOURLY;INTERVAL=1',111,222,'["/repo"]','th-1',null,null,'do-not-print');`]);
  mkdirSync(join(home, '.codex', 'automations', 'a1'), { recursive: true });
  writeFileSync(join(home, '.codex', 'automations', 'a1', 'automation.toml'), 'version = 1\nid = "a1"\nkind = "heartbeat"\nname = "Hourly"\nprompt = "do it"\nstatus = "ACTIVE"\nrrule = "FREQ=HOURLY;INTERVAL=1"\ncwds = ["/repo"]\ntarget_thread_id = "th-1"\ncreated_at = 1\nupdated_at = 2\n');
  execFileSync('sqlite3', [join(home, '.codex', 'queue_1.sqlite'),
    `create table queued_items (id text, thread_id text, payload_json text, queue_order int, created_at_ms int, updated_at_ms int);
     insert into queued_items values ('q1','th-1','{}',1,1,1),('q2','th-1','{}',2,1,1);`]);
  writeFileSync(join(home, '.codex', 'session_index.jsonl'), [
    '{"id":"th-1","thread_name":"Old name","updated_at":"2026-10-01T00:00:00Z"}',
    '{"id":"th-1","thread_name":"Twice","updated_at":"2026-10-02T00:00:00Z"}',
    '{"id":"th-2","thread_name":"Twice","updated_at":"2026-11-01T00:00:00Z"}',
    'not json',
  ].join('\n'));
  const app = join(home, 'Library', 'Application Support', 'Claude', 'claude-code-sessions', 'acct', 'org');
  mkdirSync(app, { recursive: true });
  mkdirSync(join(home, '.claude', 'scheduled-tasks', 'sweep'), { recursive: true });
  writeFileSync(join(home, '.claude', 'scheduled-tasks', 'sweep', 'SKILL.md'), '---\nname: sweep\n---\n\nCheck things.\n');
  writeFileSync(join(app, 'scheduled-tasks.json'), JSON.stringify({ scheduledTasks: [{
    id: 'sweep', displayName: 'Sweep', cronExpression: '*/30 * * * *', enabled: false, cwd: '/repo', lastRunAt: '2026-11-02T05:34:16.670Z',
    filePath: join(home, '.claude', 'scheduled-tasks', 'sweep'), permissionMode: 'bypassPermissions',
  }] }));
  const sessions = join(home, '.claude', 'sessions');
  mkdirSync(sessions, { recursive: true });
  writeFileSync(join(sessions, `${process.pid}.json`), JSON.stringify({ pid: process.pid, sessionId: 'live', cwd: '/repo', name: 'play' }));
  writeFileSync(join(sessions, '999999.json'), JSON.stringify({ pid: 999999, sessionId: 'dead', cwd: '/repo' }));
  const project = join(home, '.claude', 'projects', '-repo');
  mkdirSync(project, { recursive: true });
  const use = (id, name, input, timestamp = '2026-11-03T12:00:00.000Z') => JSON.stringify({ type: 'assistant', timestamp, message: { content: [{ type: 'tool_use', id, name, input }] } });
  const result = (id, toolUseResult) => JSON.stringify({ type: 'user', toolUseResult, message: { content: [{ type: 'tool_result', tool_use_id: id, content: 'ok' }] } });
  writeFileSync(join(project, 'live.jsonl'), [
    JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: 'talking about "CronCreate" is not a job' }] } }),
    use('u1', 'CronCreate', { cron: '*/10 * * * *', prompt: 'keep me', recurring: true }),
    result('u1', { id: 'job1', recurring: true, nextFireAt: 5000 }),
    use('u2', 'CronCreate', { cron: '0 9 * * *', prompt: 'deleted later' }),
    result('u2', { id: 'job2', recurring: true, nextFireAt: 6000 }),
    use('u3', 'CronCreate', { cron: 'bad', prompt: 'refused' }),
    JSON.stringify({ type: 'user', toolUseResult: 'Error: bad cron', message: { content: [{ type: 'tool_result', tool_use_id: 'u3', content: 'err' }] } }),
    use('u4', 'CronDelete', { id: 'job2' }),
    use('u5', 'ScheduleWakeup', { delaySeconds: 60, prompt: 'first', reason: 'old' }),
    use('u6', 'ScheduleWakeup', { delaySeconds: 120, prompt: 'loop again', reason: 'watching CI' }, '2026-11-03T12:10:00.000Z'),
    // The shape Claude Code 2.1.311 records: the runtime rounds the wakeup to its own tick.
    result('u6', { scheduledFor: Date.parse('2026-11-03T12:12:59.000Z'), clampedDelaySeconds: 120, wasClamped: false }),
    '{broken',
  ].join('\n'));
  writeFileSync(join(project, 'dead.jsonl'), [use('u1', 'CronCreate', { cron: '* * * * *', prompt: 'gone' }), result('u1', { id: 'dead1', recurring: true, nextFireAt: 1 })].join('\n'));
  return home;
}

// The interpreter Herdr finds here, not whichever newer one this shell has.
const PY = existsSync('/usr/bin/python3') ? '/usr/bin/python3' : 'python3';
const scan = (home, ...args) => JSON.parse(execFileSync(PY, ['-I', SCAN, ...args], { env: { ...process.env, HOME: home, CODEX_HOME: join(home, '.codex'), CLAUDE_CONFIG_DIR: join(home, '.claude') }, encoding: 'utf8' }));

test('all sources, and nothing beyond the fields it means to show', t => {
  const home = fixture();
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const out = scan(home, 'all');
  assert.deepEqual(out.errors, []);
  const [a] = out.codex;
  assert.equal(a.name, 'Hourly');
  assert.equal(a.thread_name, 'Twice', 'the later index line wins');
  assert.deepEqual(a.cwds, ['/repo']);
  assert.ok(!JSON.stringify(out).includes('do-not-print'));
  const [d] = out.claudeApp;
  assert.equal(d.enabled, false);
  assert.equal(d.prompt, 'Check things.');
  assert.equal(d.lastRunAt, Date.parse('2026-11-02T05:34:16.670Z'));
  assert.ok(!JSON.stringify(d).includes('bypassPermissions'));
});

test('Claude session jobs: live sessions only, deletions and refusals honored', t => {
  const home = fixture();
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const jobs = scan(home, 'all').claudeSessions;
  assert.deepEqual(jobs.map(j => j.id), ['job1', 'wakeup']);
  assert.equal(jobs[0].prompt, 'keep me');
  assert.equal(jobs[0].session, 'play');
  assert.equal(jobs[1].reason, 'watching CI');
  assert.equal(jobs[1].next, Date.parse('2026-11-03T12:12:59.000Z'), 'when the runtime said it fires, not call time plus delay');
});

test('a wakeup whose result is not written yet falls back to call time plus delay', t => {
  const home = fixture();
  t.after(() => rmSync(home, { recursive: true, force: true }));
  writeFileSync(join(home, '.claude', 'projects', '-repo', 'live.jsonl'), JSON.stringify({ type: 'assistant', timestamp: '2026-11-03T12:00:00.000Z', message: { content: [
    { type: 'tool_use', id: 'a', name: 'ScheduleWakeup', input: { delaySeconds: 60, prompt: 'x', reason: 'y' } },
  ] } }));
  assert.equal(scan(home, 'all').claudeSessions[0].next, Date.parse('2026-11-03T12:00:00.000Z') + 60000);
});

test('a stopped /loop leaves no wakeup', t => {
  const home = fixture();
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const project = join(home, '.claude', 'projects', '-repo', 'live.jsonl');
  writeFileSync(project, JSON.stringify({ type: 'assistant', timestamp: '2026-11-03T12:00:00.000Z', message: { content: [
    { type: 'tool_use', id: 'a', name: 'ScheduleWakeup', input: { delaySeconds: 60, prompt: 'x', reason: 'y' } },
    { type: 'tool_use', id: 'b', name: 'ScheduleWakeup', input: { stop: true } },
  ] } }));
  assert.deepEqual(scan(home, 'all').claudeSessions, []);
});

test('threads by name, newest first; pending messages by thread', t => {
  const home = fixture();
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const found = scan(home, 'threads', JSON.stringify(['Twice', 'Old name', 'Nobody']));
  assert.deepEqual(found.Twice.map(x => x.id), ['th-2', 'th-1']);
  assert.deepEqual(found['Old name'], [], 'a renamed thread no longer answers to its old name');
  assert.deepEqual(found.Nobody, []);
  assert.equal(scan(home, 'thread', 'th-1').name, 'Twice');
  assert.equal(scan(home, 'thread', 'nope').name, null);
  assert.equal(scan(home, 'pending', 'th-1').pending, 2);
  assert.equal(scan(home, 'pending', 'other').pending, 0);
});

test('a machine with neither app installed still scans cleanly', t => {
  const home = mkdtempSync(join(tmpdir(), 'schedules-empty-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const out = scan(home, 'all');
  assert.deepEqual([out.codex, out.claudeApp, out.claudeSessions, out.errors], [[], [], [], []]);
  assert.equal(scan(home, 'pending', 'x').pending, 0);
});

test('Codex run evidence is scoped to the automation; archiving does not prove a result', t => {
  const home = fixture();
  t.after(() => rmSync(home, { recursive:true, force:true }));
  execFileSync('sqlite3',[join(home,'.codex','sqlite','codex.db'),
    `create table automation_runs(automation_id text, thread_id text, status text, created_at int, updated_at int, inbox_summary text, archived_user_message text);
    insert into automation_runs values ('a1','th-1','ARCHIVED',222,223,'readable summary','private'),
    ('a1','th-2','FAILED',111,122,'failed sync','private'),('elsewhere','th-1','SUCCEEDED',333,344,'private','private');`]);
  const a = scan(home,'all').codex[0];
  assert.deepEqual(a.runs.map(r=>[r.result,r.at,r.sessionId]),[['unknown',222,'th-1'],['failed',111,'th-2']]);
  assert.equal(a.runs[0].output,'readable summary');
  assert(!JSON.stringify(a).includes('private'));
});
