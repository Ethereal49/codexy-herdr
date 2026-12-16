// The real codex_ops.py against a fake ~/.codex. `pgrep` and `codex` are stand-ins on PATH, so the tests
// choose whether the app is open and see exactly what would have been sent.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const OPS = join(HERE, '..', 'mods', 'codexy-schedules', 'codex_ops.py'), SCAN = join(HERE, '..', 'mods', 'codexy-schedules', 'scan.py');
const THREAD = '00000000-0000-4000-8000-000000000017';
// The mod runs under whatever python3 Herdr finds, which here is the system's, older than tomllib.
const PY = existsSync('/usr/bin/python3') ? '/usr/bin/python3' : 'python3';
// tomllib, where there is one, checks the files as a parser that isn't this mod's own.
const ORACLE = spawnSync('python3', ['-I', '-c', 'import tomllib']).status === 0;
const PROMPT = 'Say "hi" to C:\\temp\nthen\ttab';
const quoted = '"Say \\"hi\\" to C:\\\\temp\\nthen\\ttab"';

// A file as the app writes it, with one key the app might add one day.
const toml = (over = {}) => [
  'version = 1', 'id = "t1"', `kind = "${over.kind ?? 'heartbeat'}"`, `name = ${over.name ?? '"Watch CI"'}`, `prompt = ${quoted}`, `status = "${over.status ?? 'ACTIVE'}"`,
  'rrule = "FREQ=HOURLY;INTERVAL=2"', 'some_future_key = ["kept"]', ...(over.kind === 'cron' ? [] : [`target_thread_id = "${THREAD}"`]), 'created_at = 1000', 'updated_at = 2000', '',
].join('\n');

const parsed = text => JSON.parse(execFileSync(ORACLE ? 'python3' : PY, ['-I', '-c', ORACLE
  ? 'import json,sys,tomllib;print(json.dumps(tomllib.loads(sys.stdin.read())))'
  : `import json,sys;sys.path.insert(0,${JSON.stringify(dirname(SCAN))});from sources import automation;print(json.dumps(automation.strict_toml(sys.stdin.read())))`], { input: text, encoding: 'utf8', stdio: ['pipe', 'pipe', 'ignore'] }));

const sql = (home, q) => execFileSync('sqlite3', [join(home, '.codex', 'sqlite', 'codex.db'), q], { encoding: 'utf8' }).trim();

function fixture(t, { app = true, file = toml(), row = true, codexFails = false } = {}) {
  const home = mkdtempSync(join(tmpdir(), 'schedules-ops-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  mkdirSync(join(home, '.codex', 'sqlite'), { recursive: true });
  mkdirSync(join(home, '.codex', 'automations', 't1'), { recursive: true });
  writeFileSync(join(home, '.codex', 'automations', 't1', 'automation.toml'), file);
  writeFileSync(join(home, '.codex', 'automations', 't1', 'memory.md'), 'notes the agent kept');
  sql(home, `create table automations (id text primary key, name text, prompt text, status text, kind text, rrule text, next_run_at int, next_run_nominal_at int, last_run_at int, cwds text, target_thread_id text, notification_policy text, account_id text);
    ${row ? `insert into automations values ('t1','Watch CI','x','ACTIVE','heartbeat','FREQ=HOURLY;INTERVAL=2',9000000000000,9000000000000,500,'[]','${THREAD}',null,null);` : ''}`);
  const bin = join(home, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'pgrep'), `#!/bin/sh\nexit ${app ? 0 : 1}\n`);
  writeFileSync(join(bin, 'codex'), `#!/bin/sh\nprintf '%s\\0' "$@" > "$HOME/codex-args"\n${codexFails ? 'echo nope >&2; exit 3' : 'exit 0'}\n`);
  chmodSync(join(bin, 'pgrep'), 0o755);
  chmodSync(join(bin, 'codex'), 0o755);
  const env = { ...process.env, HOME: home, CODEX_HOME: join(home, '.codex'), CLAUDE_CONFIG_DIR: join(home, '.claude'), HERDR_APP_HOME: join(home, 'herdr'), PATH: `${bin}:${process.env.PATH}` };
  const path = join(home, '.codex', 'automations', 't1', 'automation.toml');
  const parse = () => parsed(readFileSync(path, 'utf8'));
  const scanned = () => JSON.parse(execFileSync(PY, ['-I', SCAN, 'all'], { env, encoding: 'utf8' })).codex.find(a => a.id === 't1');
  const ops = (...args) => {
    const r = spawnSync(PY, ['-I', OPS, ...args], { env, encoding: 'utf8' });
    return r.status === 0 ? { ok: JSON.parse(r.stdout) } : { error: r.stderr.trim() };
  };
  return { home, env, path, parse, scanned, ops, sha: () => scanned().sha };
}

test('pausing changes the status and the stamp, and leaves every other line as it was', t => {
  const f = fixture(t);
  const before = readFileSync(f.path, 'utf8');
  assert.deepEqual(f.ops('pause', 't1', f.sha()).ok, { status: 'PAUSED' });
  const after = readFileSync(f.path, 'utf8');
  const differing = before.split('\n').filter((l, i) => l !== after.split('\n')[i]);
  assert.deepEqual(differing, ['status = "ACTIVE"', 'updated_at = 2000']);
  assert.equal(f.parse().status, 'PAUSED');
  assert.equal(f.parse().prompt, PROMPT);
  assert.deepEqual(f.parse().some_future_key, ['kept']);
  assert.equal(f.scanned().status, 'PAUSED', 'the panel shows what the file says at once');
  assert.equal(f.scanned().synced, true);
});

test('pausing clears the run time, because the app never does it for a paused file and a resume would then fire at once', t => {
  const f = fixture(t);
  sql(f.home, "update automations set next_run_at=1, next_run_nominal_at=1 where id='t1'");
  f.ops('pause', 't1', f.sha());
  assert.equal(sql(f.home, "select status, next_run_at, next_run_nominal_at from automations where id='t1'"), 'PAUSED||');
});

test('resume makes a paused task active again, and the same action twice writes nothing', t => {
  const f = fixture(t, { file: toml({ status: 'PAUSED' }) });
  f.ops('resume', 't1', f.sha());
  assert.equal(f.parse().status, 'ACTIVE');
  const stamped = readFileSync(f.path, 'utf8');
  f.ops('resume', 't1', f.sha());
  assert.equal(readFileSync(f.path, 'utf8'), stamped);
});

test('a change made since the panel read the task is never overwritten', t => {
  const f = fixture(t);
  const stale = f.sha();
  writeFileSync(f.path, toml({ name: '"Renamed in the app"' }));
  assert.match(f.ops('pause', 't1', stale).error, /changed since/);
  assert.match(f.ops('edit', 't1', stale, '{"name":"Mine"}').error, /changed since/);
  assert.match(f.ops('delete', 't1', stale).error, /changed since/);
  assert.equal(f.parse().name, 'Renamed in the app');
  assert.equal(f.parse().status, 'ACTIVE');
});

test('edits survive quotes, newlines, control characters and Chinese, in one line as the app writes them', t => {
  const f = fixture(t);
  const prompt = '第一行 "引号" \\反斜杠\n第二行\t制表\u0001控制符';
  assert.ok(f.ops('edit', 't1', f.sha(), JSON.stringify({ name: 'New "name"', prompt, rrule: 'FREQ=DAILY;BYHOUR=9;BYMINUTE=0;BYSECOND=0', notification_policy: 'failed_runs_only' })).ok);
  const p = f.parse();
  assert.equal(p.name, 'New "name"');
  assert.equal(p.prompt, prompt);
  assert.equal(p.rrule, 'FREQ=DAILY;BYHOUR=9;BYMINUTE=0;BYSECOND=0');
  assert.equal(p.notification_policy, 'failed_runs_only');
  assert.equal(p.status, 'ACTIVE');
  assert.deepEqual(p.some_future_key, ['kept']);
  assert.equal(readFileSync(f.path, 'utf8').split('\n').filter(l => l.startsWith('prompt = ')).length, 1);
  assert.equal(readFileSync(f.path, 'utf8').split('\n').length, 13, 'one more line, for the new policy');
  assert.ok(f.ops('edit', 't1', f.sha(), JSON.stringify({ notification_policy: null })).ok);
  assert.equal(f.parse().notification_policy, undefined, 'and the policy can be taken off again');
});

test('edits that would hurt the task are refused and change nothing', t => {
  const f = fixture(t);
  const before = readFileSync(f.path, 'utf8');
  for (const bad of [{ status: 'DELETED' }, { id: 'x' }, { name: '  ' }, { prompt: '' }, { rrule: '' }, { notification_policy: 'always' }]) {
    assert.ok(f.ops('edit', 't1', f.sha(), JSON.stringify(bad)).error, JSON.stringify(bad));
  }
  assert.equal(readFileSync(f.path, 'utf8'), before);
  assert.match(f.ops('pause', '../t1', f.sha()).error, /Not an automation id/);
});

test('a multi-line value it cannot rewrite safely is left alone', t => {
  const file = toml().replace(`prompt = ${quoted}`, 'prompt = """two\nlines"""');
  const f = fixture(t, { file });
  assert.match(f.ops('edit', 't1', f.sha(), '{"prompt":"new"}').error, /left alone/);
  assert.equal(readFileSync(f.path, 'utf8'), file);
});

test('a file the app rejects is shown as broken, blocks changes, and can be repaired without losing text', t => {
  const file = toml({ status: 'PAUSED' }).replace(`prompt = ${quoted}`, 'prompt = "first\n\nsecond \\"quoted\\""');
  const f = fixture(t, { file });
  assert.throws(f.parse, 'tomllib rejects it, as the app does');
  const row = f.scanned();
  assert.equal(row.broken, true);
  assert.equal(row.prompt, 'first\n\nsecond "quoted"');
  assert.match(f.ops('resume', 't1', row.sha).error, /Fix the file/);
  assert.match(f.ops('run', 't1').error, /Fix the file/);
  assert.deepEqual(f.ops('repair', 't1', row.sha).ok, { repaired: true });
  assert.equal(f.parse().prompt, 'first\n\nsecond "quoted"');
  assert.equal(f.parse().status, 'PAUSED', 'repair changes nothing else');
  assert.equal(f.scanned().broken, false);
});

test('delete removes the folder and the row, and keeps a copy with the agent\'s memory', t => {
  const f = fixture(t);
  const { copy } = f.ops('delete', 't1', f.sha()).ok;
  assert.equal(existsSync(dirname(f.path)), false);
  assert.equal(sql(f.home, 'select count(*) from automations'), '0');
  assert.equal(readFileSync(join(copy, 'memory.md'), 'utf8'), 'notes the agent kept');
  assert.ok(readFileSync(join(copy, 'automation.toml'), 'utf8').includes('Watch CI'));
});

test('run now reaches the thread at once through codex queue, with the app\'s own message, and records the run', t => {
  const f = fixture(t);
  const before = sql(f.home, "select next_run_at, next_run_nominal_at from automations where id='t1'");
  assert.deepEqual(f.ops('run', 't1').ok, { via: 'queue' });
  const args = readFileSync(join(f.home, 'codex-args'), 'utf8').split('\0');
  assert.deepEqual(args.slice(0, 3), ['queue', '--thread', THREAD]);
  assert.equal(args[3], '--message');
  assert.match(args[4], /^<heartbeat>\n {2}<automation_id>t1<\/automation_id>\n {2}<current_time_iso>\d{4}-\d\d-\d\dT[\d:.]+Z<\/current_time_iso>\n {2}<instructions>\nSay "hi"/);
  assert.equal(args[5], '--resume', 'without it a thread nobody has open would just wait');
  assert.ok(Number(sql(f.home, "select last_run_at from automations where id='t1'")) > 500);
  assert.equal(sql(f.home, "select next_run_at, next_run_nominal_at from automations where id='t1'"), before, 'the next scheduled run stays as it was');
});

test('the panel receives the CLI warning when a queued thread could not resume', t => {
  const f = fixture(t);
  const stderr = 'Warning: message was queued, but could not resume thread ' + THREAD;
  writeFileSync(join(f.home, 'bin', 'codex'), `#!/bin/sh\necho '${stderr}' >&2\n`);
  assert.deepEqual(f.ops('run', 't1').ok, { via: 'queue', stderr });
  assert.ok(Number(sql(f.home, "select last_run_at from automations where id='t1'")) > 500);
});

test('run now on a paused task: it runs, and stays paused with no time left to fire on resume', t => {
  const f = fixture(t, { file: toml({ status: 'PAUSED' }) });
  sql(f.home, "update automations set status='PAUSED', next_run_at=null, next_run_nominal_at=null where id='t1'");
  const file = readFileSync(f.path, 'utf8');
  assert.deepEqual(f.ops('run', 't1').ok, { via: 'queue' });
  assert.equal(readFileSync(f.path, 'utf8'), file);
  assert.equal(sql(f.home, "select status, next_run_at from automations where id='t1'"), 'PAUSED|');
});

test('run now on a task with no thread: only the app can start it, so it\'s made due, or the reason comes back', t => {
  const f = fixture(t, { file: toml({ kind: 'cron' }) });
  const before = Date.now();
  assert.deepEqual(f.ops('run', 't1').ok, { via: 'app' });
  assert.ok(Number(sql(f.home, "select next_run_at from automations where id='t1'")) >= before);
  assert.equal(sql(f.home, "select next_run_nominal_at from automations where id='t1'"), '', 'kept, it would make the app skip the next scheduled run');
  assert.equal(existsSync(join(f.home, 'codex-args')), false);
  assert.match(fixture(t, { app: false, file: toml({ kind: 'cron' }) }).ops('run', 't1').error, /Open the app/);
  assert.match(fixture(t, { file: toml({ kind: 'cron', status: 'PAUSED' }) }).ops('run', 't1').error, /Resume it first/);
});

test('run now, and codex refuses: the reason comes back and no run is recorded', t => {
  const f = fixture(t, { codexFails: true });
  assert.equal(f.ops('run', 't1').error, 'nope');
  assert.equal(sql(f.home, "select last_run_at from automations where id='t1'"), '500');
});

test('a database row with no file does nothing in the app, so it isn\'t a task here; an account\'s row is', t => {
  const f = fixture(t);
  sql(f.home, `insert into automations values ('orphan','Orphan','x','ACTIVE','heartbeat','FREQ=HOURLY',1,1,1,'[]','${THREAD}',null,null),
    ('held','Held','y','ACTIVE','heartbeat','FREQ=HOURLY',2,2,2,'[]','${THREAD}',null,'account');`);
  const found = JSON.parse(execFileSync(PY, ['-I', SCAN, 'all'], { env: f.env, encoding: 'utf8' })).codex;
  assert.deepEqual(found.map(a => a.id).sort(), ['held', 't1']);
  assert.equal(found.find(a => a.id === 'held').hosted, true);
});

test('long instructions come through whole', t => {
  const long = 'x'.repeat(9000) + 'END';
  const f = fixture(t, { file: toml().replace(`prompt = ${quoted}`, `prompt = "${long}"`) });
  assert.equal(f.scanned().prompt, long);
  assert.ok(readdirSync(dirname(f.path)).every(n => !n.startsWith('.automation.toml.tmp')));
});

test('this mod reads a file exactly as a real TOML parser does, and rejects what it rejects', { skip: !ORACLE }, () => {
  const compare = `
import json, sys, tomllib
sys.path.insert(0, ${JSON.stringify(dirname(SCAN))})
sys.dont_write_bytecode = True
from sources import automation
for text in json.load(sys.stdin):
    try: want = tomllib.loads(text)
    except ValueError: want = 'rejected'
    try: got = automation.strict_toml(text)
    except ValueError: got = 'rejected'
    if want != got: print(json.dumps({'text': text, 'tomllib': want, 'mine': got}, ensure_ascii=False))
`;
  const cases = [
    toml(), toml({ status: 'PAUSED' }), '', '# only a comment\n', 'a = 1 # note\nb = -2\nc = 1_000\n', 'a = true\nb = false\n',
    'a = "plain"\n', 'a = "q\\"uote \\\\ back \\n \\t \\r \\b \\f"\n', 'a = "\\u4E2D \\U0001F600"\n', 'a = "中文 😀"\n', 'a = "raw\ttab"\n',
    "a = 'literal \\n stays'\n", 'a = \'\'\'long\nliteral\'\'\'\n', 'a = """\nfirst newline goes\nkept"""\n', 'a = """join \\\n    me"""\n', 'a = """two quotes"""""\n',
    'a = []\nb = ["x", "y"]\nc = [1, 2,]\nd = [\n  "x", # note\n  "y",\n]\n', 'target = { type = "project", project_id = "x" }\nempty = {}\n', '"quoted key" = 1\n', 'a = "x"\r\nb = "y"\r\n',
    // What the app's parser refuses, and so must this.
    'prompt = "bare\nnewline"\n', 'a = "\u0001"\n', 'a = "\u007f"\n', 'a = "unclosed\n', 'a = "bad \\q escape"\n', 'a = "\\uD800"\n', 'a = "\\u12"\n', 'a = 1\na = 2\n', 'a = 1 b = 2\n', 'a =\n', '= 1\n', 'a = 01\n', 'a = nope\n',
    "a = 'bare\nnewline'\n", 'a = [1 2]\n', 'a = { b = 1\n', 'a = 1\rb = 2\n',
  ];
  const r = spawnSync('python3', ['-I', '-c', compare], { input: JSON.stringify(cases), encoding: 'utf8' });
  assert.equal(r.stderr, '');
  assert.equal(r.stdout, '', 'no case where the two disagree');
});

test('what it can\'t represent it refuses, not guesses', () => {
  const r = spawnSync(PY, ['-I', '-c', `import sys;sys.path.insert(0,${JSON.stringify(dirname(SCAN))});sys.dont_write_bytecode=True;from sources import automation
for t in ['[table]\\nkey = 1\\n', 'a.b = 1\\n', 'a = 1.5\\n', 'a = 2026-01-01\\n']:
    assert automation.parse_toml(t) == (None, True), t`], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
});

test('a stale Run now cannot send into a changed thread', t => {
  const f = fixture(t);
  const seen = f.sha();
  writeFileSync(f.path,toml().replace(THREAD,'00000000-0000-4000-8000-000000000018'));
  assert.match(f.ops('run','t1',seen).error,/changed/);
  assert(!existsSync(join(f.home,'codex-args')));
});

test('a database refusal to pause does not leave a changed automation file', t => {
  const f = fixture(t);
  const seen = f.sha();
  const before = readFileSync(f.path,'utf8');
  sql(f.home,"create trigger refuse before update on automations begin select raise(abort,'write refused'); end;");
  assert.match(f.ops('pause','t1',seen).error,/write refused/);
  assert.equal(readFileSync(f.path,'utf8'),before);
});

test('an accepted queue message stays a success if only the run timestamp fails', t => {
  const f = fixture(t);
  sql(f.home,"create trigger refuse before update on automations begin select raise(abort,'write refused'); end;");
  const response = f.ops('run','t1',f.sha());
  assert(existsSync(join(f.home,'codex-args')));
  assert.equal(response.ok?.via,'queue');
  assert.match(response.ok.warning,/record/i);
});

test('a heartbeat with a name instead of a thread ID never reaches the queue', t=>{
  const f=fixture(t,{file:toml().replace(THREAD,'same-title')});
  assert.match(f.ops('run','t1').error,/thread ID/);
  assert(!existsSync(join(f.home,'codex-args')));
});
