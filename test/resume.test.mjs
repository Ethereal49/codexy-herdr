import assert from 'node:assert/strict';
import { loadMod } from './herdr.mjs';
import { AGY_ARGS, CLAUDE_ARGS } from '../mods/codexy-resume/profile.mjs';
import { replacementCommand } from '../mods/codexy-resume/policy.mjs';
import test from 'node:test';

const one = 'a0000000-0000-4000-8000-000000000001';
const two = 'b0000000-0000-4000-8000-000000000002';
const cwd = "/project/owner's work";
const cd = "cd -- '/project/owner'\\''s work' && ";
const shell = (address, pid = 42) => ({ address, state: 'live', keep: true, pid, foreground: { name: 'zsh', pid } });

function fixture(terms, { core = '0.1.23', pi = '1.10.0', detail = terms, afterWrite, readLocks } = {}) {
  const sent = [], locks = {}, lookups = [], bindings = {};
  let stored = null;
  const result = data => ({ code: 0, stdout: JSON.stringify(data) });
  const hc = async args => {
    if (args[0] === 'server') return result({ version: typeof core === 'function' ? core() : core });
    if (args[0] === 'get') return result(detail.find(t => t.address === args[1]));
    sent.push(args);
    return result({});
  };
  const exec = async (program, args) => {
    if (program === 'pi' && args[0] === '--version') return { code: 0, stdout: pi };
    if (program === 'ls') return { code: 0, stdout: 'date_' + one + '.jsonl\n' };
    if (program === 'python3' && args[2] === 'agy-sessions') {
      lookups.push(args.slice(3));
      return result(readLocks ? readLocks() : locks);
    }
    throw new Error('Unexpected command: ' + program + ' ' + args);
  };
  const fs = {
    writeTextFile: async (_, data, expected) => {
      if (stored !== expected) throw new Error('stale');
      stored = data;
      afterWrite?.();
    },
  };
  const { default: Resume } = loadMod('codexy-resume/main.js', {
    View: class {}, div: () => ({}), terminals: () => terms, hc, appHome: () => '/app', ...fs, exec, home: () => '/home',
    readTextFile: async () => stored, checking: () => true,
    shared: key => key === 'codexy-projects.bindings' ? bindings : undefined,
  });
  const resume = new Resume();
  resume.seen = {};
  return { resume, sent, locks, lookups, bindings, restart: async () => {
    const next = new Resume();
    next.seen = await next.load();
    return next;
  } };
}

test('checking the mod starts no background work and a fresh profile has no records', async () => {
  const { resume, restart } = fixture([]);
  resume.init({}, {});
  assert.deepEqual((await restart()).seen, {});
});

test('recovers a local replacement shell once, with normal permissions', async () => {
  const terms = [shell('t1'), shell('t2', 41), shell('t3'), shell('remote/t4'), shell('t5'), shell('t6')];
  const { resume, sent } = fixture(terms);
  const record = { kind: 'claude', pid: 41, sid: one, cwd };
  resume.seen = Object.fromEntries(terms.map(({address}) => [address, record]));
  resume.seen.t3 = { ...record, sid: '-invalid' };
  resume.seen.t5 = { ...record, kind: 'codex', verified:true };
  resume.seen.t6 = { ...record, cwd: '/folder\nbad' };
  await resume.tick();
  await resume.tick();
  assert.deepEqual(sent, [
    ['send', 't1', cd + 'claude --resume ' + one],
    ['send', 't5', cd + 'codex --no-daemon resume ' + one],
  ]);
});

test('Codex follows the verified current ID, not its launch label, a closed terminal or the newest thread', async () => {
  const terms = [{...shell('t1'), created_ms:100, cwd, status:'idle', report:{app:'codex'}, reported:true,
    foreground:null, labels:{'codexy-projects':one}}];
  const { resume, sent, bindings, restart } = fixture(terms);
  const link = {kind:'codex',pid:42,created_ms:100,cwd,sid:two};
  resume.seen = {t1:{kind:'codex',sid:one,pid:42,cwd}, finished:{...link,pid:17}};
  bindings.t1 = link;
  await resume.tick();
  assert.equal(resume.seen.t1.sid,two,'repair a stale guess even when foreground is absent');
  terms[0].foreground = {name:'codex',pid:63};
  bindings.t1 = {...link,fg:63,sid:one};
  await resume.tick();
  assert.equal(resume.seen.t1.sid,one,'same PID does not imply same conversation');
  const replacement = await restart();
  terms[0] = {...shell('t1',80),created_ms:100};
  delete bindings.t1;
  await replacement.tick(); await replacement.tick();
  assert.deepEqual(sent,[['send','t1',cd+'codex --no-daemon resume '+one]]);
});

test('a second restart before the sidebar scan keeps only the newly launched Codex foreground', async () => {
  const terms = [{...shell('t1',80),created_ms:100},{...shell('t2',81),created_ms:101}];
  const { resume, sent, restart } = fixture(terms);
  resume.seen.t1 = {kind:'codex',sid:one,verified:true,created_ms:100,pid:30,fg:31,cwd};
  resume.seen.t2 = {kind:'codex',sid:two,verified:true,created_ms:101,pid:32,fg:33,cwd};
  await resume.tick();
  for (const t of terms) t.foreground={name:'codex',pid:t.pid+10,argv:['codex','--no-daemon','resume',one]};
  await resume.tick();
  const next = await restart();
  assert.equal(next.seen.t1?.sid,one,'do not drop the right ID while waiting for the new PID to be indexed');
  assert.equal(next.seen.t2,undefined,'another conversation cannot use the pending record');
  terms[0] = {...shell('t1',92),created_ms:100};
  terms[1] = {...shell('t2',93),created_ms:101};
  await next.tick();
  assert.deepEqual(sent.map(x=>x[1]),['t1','t2','t1']);
});

test('an address reused by a new terminal is not the old AGY or Claude shell', async () => {
  const terms=[{...shell('t1',80),created_ms:101},{...shell('t2',81),created_ms:102}];
  const { resume, sent }=fixture(terms);
  resume.seen.t1={kind:'agy',pid:40,sid:one,cwd,created_ms:100};
  resume.seen.t2={kind:'claude',pid:41,sid:two,cwd,created_ms:100};
  await resume.tick();
  assert.deepEqual(sent,[]);
});

test('unverified Codex guesses, replaced bindings and ordinary exits do not trigger a restore', async () => {
  const terms = [{...shell('t1'),created_ms:100,foreground:{name:'codex',pid:63,cwd}}];
  const { resume, sent, bindings } = fixture(terms);
  const link = {kind:'codex',pid:42,created_ms:100,fg:63,cwd,sid:one};
  for (const diff of [{pid:41},{created_ms:90},{fg:52},{sid:null},{kind:'claude'}]) {
    bindings.t1 = {...link,...diff};
    await resume.tick();
    assert.equal(resume.seen.t1,undefined);
  }
  bindings.t1 = link;
  await resume.tick();
  assert.equal(resume.seen.t1.sid,one);
  bindings.t1 = {...link,sid:null};
  await resume.tick();
  assert.equal(resume.seen.t1,undefined,'ambiguity revokes stale proof');
  bindings.t1 = link;
  await resume.tick();
  terms[0] = {...shell('t1'),created_ms:100};
  await resume.tick();
  assert.equal(resume.seen.t1,undefined);
  terms[0] = {...shell('t1',80),created_ms:101};
  resume.seen.t1 = {...link,verified:true};
  await resume.tick();
  resume.seen.t1 = {kind:'codex',sid:two,pid:42,cwd};
  await resume.tick();
  assert.deepEqual(sent,[]);
});

test('AGY follows the foreground lock across a conversation switch and a restart in the same folder', async () => {
  const terms = ['agy', 'antigravity', 'agy', 'agy'].map((name, i) => ({
    ...shell(i === 3 ? 'remote/t4' : 't' + (i+1), 10+i), foreground: { name, pid: 100+i, cwd },
  }));
  const { resume, sent, locks, lookups, restart } = fixture(terms);
  locks[100] = two;
  await resume.tick();
  assert.deepEqual(lookups, [['100', '101', '102']]);
  assert.equal(resume.seen.t1.sid, two);
  assert.equal(resume.seen.t2, undefined);
  locks[100] = one;
  locks[101] = two;
  await resume.tick();
  const loaded = await restart();
  assert.equal(loaded.seen.t1.sid, one);
  assert.equal(loaded.seen.t2.sid, two);
  assert.equal(loaded.seen.t3, undefined);
  terms.splice(0, terms.length, shell('t1', 80), shell('t2', 81), shell('t3', 82));
  await loaded.tick();
  const launching = await restart();
  assert.deepEqual(launching.seen.t1, { kind: 'agy', pid: 80, sid: one, cwd }, 'keep the binding until the next lock scan');
  await loaded.tick();
  assert.deepEqual(sent, [
    ['send', 't1', cd + 'agy --conversation ' + one],
    ['send', 't2', cd + 'agy --conversation ' + two],
  ]);
  assert.deepEqual((await restart()).seen, {});
});

test('an empty AGY process cwd uses the terminal folder and repairs an existing binding', async () => {
  const terms = [{ ...shell('t1'), cwd, foreground: { name: 'antigravity', pid: 137, cwd: '' } }];
  const { resume, sent, locks, restart } = fixture(terms);
  locks[137] = one;
  resume.seen.t1 = { kind: 'agy', pid: 42, sid: one, cwd: '' };
  await resume.tick();
  assert.equal(resume.seen.t1.cwd, cwd);
  const loaded = await restart();
  terms[0] = shell('t1', 80);
  await loaded.tick();
  assert.deepEqual(sent, [['send', 't1', cd + 'agy --conversation ' + one]]);
});

test('AGY never restores an old conversation after the process loses its unique lock or exits normally', async () => {
  const terms = [{ ...shell('t1'), foreground: { name: 'antigravity', pid: 137, cwd } }];
  const { resume, sent, locks } = fixture(terms);
  locks[137] = one;
  await resume.tick();
  delete locks[137];
  await resume.tick();
  assert.equal(resume.seen.t1, undefined);
  locks[137] = two;
  await resume.tick();
  terms[0] = shell('t1');
  await resume.tick();
  terms[0] = shell('t1', 99);
  await resume.tick();
  assert.deepEqual(sent, []);
});

test('an unavailable lock scan preserves only the same AGY foreground', async () => {
  const terms = [51,52].map((pid, i) => ({
    ...shell('t'+i), created_ms:100, foreground:{name:'agy', pid, cwd},
  }));
  let online = true;
  const {resume, sent, restart} = fixture(terms, { readLocks() {
    if (!online) throw new Error('lsof timed out');
    return {51:one, 52:two};
  } });
  await resume.tick();
  online = false;
  terms[1].foreground.pid = 59;
  await resume.tick();
  const next = await restart();
  terms.forEach((t, i) => { terms[i] = {...shell(t.address, 80+i), created_ms:100}; });
  await next.tick();
  assert.deepEqual(sent,[['send','t0',cd+'agy --conversation '+one]]);
});

test('native Pi resume owns both the initial shell and the running editor, including old saved records', async () => {
  const terms = [
    shell('t1'), { ...shell('t2'), foreground: { name: 'node', argv: ['pi'], pid: 57, cwd } },
    { ...shell('t3'), foreground: null, status: 'idle' },
  ];
  const { resume, sent } = fixture(terms);
  resume.seen.t1 = { kind: 'pi', pid: 23, sid: two, cwd };
  resume.seen.t2 = { kind: 'pi', pid: 42, sid: one, cwd };
  resume.seen.t3 = { kind: 'pi', pid: 42, sid: 'legacy', cwd };
  await resume.tick();
  assert.deepEqual(sent, []);
  assert.deepEqual(resume.seen, {});
  terms[0].foreground = { name: 'pi', pid: 58, cwd };
  await resume.tick();
  assert.deepEqual(resume.seen, {});
});

test('a new core can take over Pi without restarting the layout', async () => {
  const terms = [{ ...shell('t1'), foreground: { name: 'pi', pid: 52, cwd } }];
  let version = '0.1.22';
  const { resume, sent } = fixture(terms, { core: () => version, pi: '1.7.0' });
  await resume.tick();
  assert.equal(resume.seen.t1.sid, one);
  version = '0.1.23';
  terms[0] = shell('t1', 80);
  await resume.tick();
  assert.deepEqual(sent, []);
});

test('legacy Pi never picks the other terminal’s session by recency or treats echo as a wrapper', async () => {
  const terms = [
    { ...shell('t1'), foreground: { name:'node', argv:['node','/bin/pi','--session',two], pid:52, cwd } },
    { ...shell('t2'), foreground: { name:'pi', pid:53, cwd } },
    { ...shell('t3'), foreground: { name:'echo', argv:['echo','pi','--session',one], pid:54, cwd } },
  ];
  const { resume, sent } = fixture(terms, { core:'0.1.22' });
  await resume.tick();
  assert.deepEqual(Object.keys(resume.seen),['t1']);
  terms.splice(0,terms.length,shell('t1',91),shell('t2',92),shell('t3',93));
  await resume.tick();
  assert.deepEqual(sent,[['send','t1',cd+'pi --session '+two]]);
});

test('older cores or Pi versions still resume a saved session in a replacement shell', async () => {
  for (const versions of [{ core: '0.1.22' }, { pi: '1.6.1' }]) {
    const terms = [{ ...shell('t1'), foreground: { name: 'pi', pid: 52, cwd } }];
    const { resume, sent, restart } = fixture(terms, versions);
    await resume.tick();
    terms[0] = shell('t1', 101);
    const loaded = await restart();
    await loaded.tick();
    assert.deepEqual(sent, [['send', 't1', cd + 'pi --session ' + one]]);
  }
});

test('reject stale shells, running agents, unkept terminals and malformed AGY records', async () => {
  const terms = ['t1','t2','t3','t4','t5','t6'].map(address => shell(address));
  const detail = [
    { ...shell('t1'), foreground: { name: 'node', argv: ['pi'], pid: 97 } },
    { ...shell('t2'), foreground: { name: 'zsh', pid: 98 } },
    shell('t3', 127),
    { ...shell('t4'), status: { app: 'pi', state: 'idle' } },
    { ...shell('t5'), keep: false },
    shell('t6'),
  ];
  const { resume, sent } = fixture(terms, { detail });
  for (const t of terms) resume.seen[t.address] = { kind: 'agy', pid: 41, sid: one.replace(/^a/, t.address[1]), cwd };
  resume.seen.t6.sid = 'not-a-uuid';
  await resume.tick();
  assert.deepEqual(sent, []);
});

test('an AGY lock change must not inherit another conversation’s working folder', async () => {
  const terms = [{...shell('t1'),created_ms:33,foreground:{pid:123,name:'agy',cwd}}];
  const {resume,sent,bindings,locks} = fixture(terms);
  bindings.t1 = {kind:'agy',sid:one,cwd:'/previous',created_ms:33,pid:42,fg:123};
  locks[123] = two;
  await resume.tick();
  terms[0] = {...shell('t1',87),created_ms:33};
  await resume.tick();
  assert.deepEqual(sent,[['send','t1',cd+'agy --conversation '+two]]);
});

test('a new Claude foreground cannot reuse the last process’s record while waiting for identification', async () => {
  const terms = [{...shell('t1'),created_ms:33,foreground:{pid:123,name:'claude',cwd}}];
  const {resume,sent,bindings,restart} = fixture(terms);
  bindings.t1 = {kind:'claude',sid:one,cwd,created_ms:33,pid:42,fg:123};
  await resume.tick();
  assert.equal(resume.seen.t1.sid,one);
  terms[0].foreground.pid = 124;
  await resume.tick();
  const next = await restart();
  terms[0] = {...shell('t1',87),created_ms:33};
  await next.tick();
  assert.deepEqual(sent,[]);
});

test('switching from an agent to an unrelated program does not resurrect it after restart', async () => {
  const terms = [{...shell('t1'),created_ms:100,foreground:{pid:45,name:'vim',argv:['vim']}}];
  const {resume,sent} = fixture(terms);
  resume.seen.t1 = {kind:'agy',pid:42,created_ms:100,fg:43,sid:one,cwd};
  await resume.tick();
  terms[0] = {...shell('t1',80),created_ms:100};
  await resume.tick();
  assert.deepEqual(sent,[]);
});

test('legacy Pi identifies an explicit session file and refuses conflicting flags', async () => {
  const terms = [
    {...shell('t1'),foreground:{name:'pi',pid:123,cwd,argv:['pi','--session','/folder/date_'+two+'.jsonl']}},
    {...shell('t2'),foreground:{name:'pi',pid:124,cwd,argv:['pi','--session',one,'--session',two]}},
  ];
  const {resume,sent} = fixture(terms,{core:'0.1.22'});
  await resume.tick();
  terms.splice(0,2,shell('t1',99),shell('t2',98));
  await resume.tick();
  assert.deepEqual(sent,[['send','t1',cd+'pi --session '+two]]);
});

test('an unanswered shell check is retried before any command is attempted', async () => {
  const terms = [shell('t1',80)];
  const detail = [];
  const {resume,sent} = fixture(terms,{detail});
  resume.seen.t1={kind:'agy',pid:42,sid:one,cwd};
  await resume.tick();
  assert.deepEqual(sent,[]);
  detail.push(terms[0]);
  await resume.tick();
  await resume.tick();
  assert.deepEqual(sent,[['send','t1',cd+'agy --conversation '+one]]);
});


test('two layouts observing the same replacement shell submit only one command', async () => {
  const terms = [{...shell('t1'),foreground:{name:'agy',pid:52,cwd}}];
  const {resume,sent,locks,restart} = fixture(terms);
  locks[52] = one;
  await resume.tick();
  const other = await restart();
  terms[0] = shell('t1',80);
  await Promise.all([resume.tick(),other.tick()]);
  assert.deepEqual(sent,[['send','t1',cd+'agy --conversation '+one]]);
});

test('an application that starts while saving the claim receives no shell command',async()=>{
  const terms = [shell('t1',80)];
  const {resume,sent} = fixture(terms,{afterWrite(){
    terms[0].foreground={pid:82,name:'pi'};
  }});
  resume.seen.t1={kind:'agy',pid:42,sid:one,cwd};
  await resume.tick();
  await resume.tick();
  assert.deepEqual(sent,[]);
});

test('recovery commands honor AGY and Claude profile arguments without affecting Codex or Pi', t => {
  const s = shell('t1', 80);
  assert.equal(replacementCommand(s, { kind: 'agy', pid: 42, sid: one, cwd }), cd + 'agy --conversation ' + one);
  AGY_ARGS.push('--dangerously-skip-permissions');
  CLAUDE_ARGS.push('--permission-mode', 'plan');
  t.after(() => { AGY_ARGS.splice(-1); CLAUDE_ARGS.splice(-2); });
  assert.equal(replacementCommand(s, { kind: 'agy', pid: 42, sid: one, cwd }), cd + 'agy --dangerously-skip-permissions --conversation ' + one);
  assert.equal(replacementCommand(s, { kind: 'claude', pid: 42, sid: one, cwd }), cd + 'claude --permission-mode plan --resume ' + one);
  assert.equal(replacementCommand(s, { kind: 'codex', pid: 42, sid: one, cwd, verified: true }), cd + 'codex --no-daemon resume ' + one);
  assert.equal(replacementCommand(s, { kind: 'pi', pid: 42, sid: one, cwd }), cd + 'pi --session ' + one);
});
