import test from 'node:test';
import assert from 'node:assert/strict';
import * as tasks from '../mods/codexy-schedules/tasks.mjs';
import { buildRows } from '../mods/codexy-schedules/rows.mjs';
import { auto, dueTask, world, THREAD } from './schedules-fixture.mjs';

const minute = 60000;
const at = (hour, min) => new Date(2026, 10, 3, hour, min).getTime();

test('a missed turn uses the latest eligible interval or calendar slot, not the earliest missed slot', () => {
  for (const schedule of ['1h', '0 * * * *']) {
    const t = tasks.newTask({ schedule, graceMinutes:30, thread:THREAD, prompt:'check' }, at(7,0), 't');
    assert.equal(tasks.decide(t,at(12,30),null,0).action, 'deliver');
    assert.equal(tasks.decide(t,at(12,31),null,0).action, 'skip');
    const c = tasks.claim(t,at(12,9),'r');
    assert.equal(c.runs[0].scheduledAt,at(12,0));
    assert.equal(c.nextRunAt,at(13,0));
    assert.equal(tasks.decide({...t,graceMinutes:0},at(12,0)+29000,null,0).action,'deliver');
    assert.equal(tasks.decide({...t,graceMinutes:0},at(12,2),null,0).action,'skip');
    assert.equal(tasks.decide({...t,graceMinutes:undefined},at(12,59),null,0).action,'deliver');
  }
});

test('manual run keeps a future slot; no invented planned time. A slow CLI cannot be claimed twice', () => {
  const t = tasks.newTask({ agent:'pi', sessionMode:'new', thread:THREAD, cwd:'/work', model:'a/b', effort:'max', precheck:'test -e ok', schedule:'5m', prompt:'review' }, at(9,0),'pi1');
  assert.deepEqual([t.agent,t.sessionMode,t.thread,t.model,t.effort,t.precheck],['pi','new',null,'a/b','max','test -e ok']);
  const c = tasks.claim(t,at(9,1),'manual',true);
  assert.equal(c.runs[0].scheduledAt,null);
  assert.equal(c.nextRunAt,t.nextRunAt);
  assert.equal(tasks.decide(c,at(9,6),null,0).action,'wait');
  assert.equal(tasks.settle(c,at(9,6)).runs[0].result,'pending');
  assert.equal(tasks.settle(c,at(9,13)).runs[0].result,'unknown');
});

test('the clock counts each affected schedule once, including external sources and a failed pause', async () => {
  const scan = {apps:{codex:false,claude:false}, codex:[
    auto({next_run_at:Date.now()-30*minute}), auto({id:'cloud',hosted:true}),
    auto({id:'broken',broken:true}), auto({id:'off',status:'PAUSED'})
  ], claudeApp:[{id:'desk',name:'Local',enabled:true,cron:'0 9 * * *'}]};
  const w = world({scan});
  w.seed([dueTask({status:'paused',pausedBy:'failures',runs:[{result:'failed'}]})]);
  await w.make().settle();
  assert.deepEqual(w.shared.get('codexy-schedules.summary'),{count:3,attention:4});
  const rows = buildRows(w.tasks(),scan,Date.now());
  assert.deepEqual(rows.filter(r=>r.attention).map(r=>r.key).sort(),['claude-app:desk','codex:broken','codex:watch','herdr:task1']);
  assert.equal(rows.find(r=>r.id==='cloud').runs[0].result,'unknown');
});

test('a late skip leaves evidence without running a CLI or moving the periodic anchor', async () => {
  const w = world();
  const due = Date.now() - 4*minute;
  w.seed([dueTask({graceMinutes:0,nextRunAt:due,anchor:due-10*minute})]);
  await w.make().settle();
  const [task] = w.tasks();
  assert.equal(task.nextRunAt,due+10*minute);
  assert.equal(task.runs[0].result,'skipped');
  assert.equal(task.runs[0].scheduledAt,due);
  assert.match(task.runs[0].detail,/window/i);
  assert(!w.execs.some(e=>e[0]==='codex'));
});

test('the inbox cannot authorize another provider, a command, or a switch to new sessions', async () => {
  const w = world();
  w.files.set('/app/codexy-schedules/inbox/abc.json',JSON.stringify({thread:THREAD,agent:'pi',sessionMode:'new',precheck:'do-not-run',schedule:'1h',prompt:'ok'}));
  await w.make().settle();
  const [t] = w.tasks();
  assert.equal(t.agent,'codex');
  assert(!t.precheck && t.sessionMode!=='new');
});

const recoverable = (over={}) => dueTask({agent:'pi',cwd:'/repo', ...over});
const calls = w => w.execs.filter(e=>e[0]==='codex' || e[2]?.endsWith('runner.py'));

test('a slow CLI holds that session across clocks, not other schedules', async () => {
  const w=world();
  let finish;
  const slow=new Promise(resolve=>{finish=resolve;});
  w.runner=(_dir,id)=>id==='first' ? slow : {result:'completed'};
  w.seed([recoverable({id:'first'}),recoverable({id:'same'}),recoverable({id:'other',thread:THREAD.replace('17','18')})]);
  const h=w.make();
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(calls(w).map(e=>e[4]),['first','other']);
  assert.equal(w.tasks()[2].runs[0].result,'completed');
  await w.make().settle();
  assert.equal(calls(w).length,2);
  finish({result:'completed'});
  await h.settle();
  assert.equal(w.tasks()[0].runs[0].result,'completed');
});

test('Codex prechecks recheck the queue and cancellation before sending', async () => {
  for (const scenario of ['pass','busy','pause','skip']) {
    const w=world();
    w.seed([dueTask({precheck:'test -e ready',cwd:'/repo'})]);
    w.runner=()=>{
      if(scenario==='busy') w.pending=1;
      if(scenario==='pause') w.seed(w.tasks().map(tasks.pause));
      return scenario==='skip'?{result:'skipped',detail:'Precheck: exit 1'}:{result:'ready'};
    };
    await w.make().settle();
    const [row]=w.tasks();
    assert.equal(row.runs[0].result,scenario==='pass'?'queued':'skipped',scenario);
    assert.equal(w.execs.filter(e=>e[0]==='codex').length,scenario==='pass'?1:0);
  }
});

test('a recovered receipt is authoritative and private; a lost one times out without another send', async () => {
  const w=world(), now=Date.now();
  const pending=tasks.claim(recoverable(),now,'run1');
  const lost=tasks.claim(recoverable({id:'lost',thread:null,sessionMode:'new'}),now,'run2');
  lost.runs[0].deadline=now-1;
  w.seed([pending,lost]);
  w.files.set('/app/codexy-schedules/runs/run1.json',JSON.stringify({result:'completed',output:'private',sessionId:THREAD}));
  await w.make().settle();
  assert.deepEqual(w.tasks().map(t=>t.runs[0].result),['completed','unknown']);
  assert(w.tasks()[0].runs[0].hasOutput);
  assert(!JSON.stringify(w.tasks()).includes('private'));
  assert.equal(calls(w).length,0);
  const writes=w.writes;
  await w.make().settle();
  assert.equal(w.writes,writes);
  assert.equal(calls(w).length,0);
});

test('retention removes only displaced receipts, and accepts an old task without history', async ()=>{
  const w=world();
  const file=i=>'/app/codexy-schedules/runs/r'+i+'.json';
  const runs=Array.from({length:20},(_,i)=>({id:'r'+i,result:'completed',receipt:true,at:Date.now()-i*minute}));
  for(const i of [0,19]) w.files.set(file(i),'{}');
  w.seed([recoverable({runs}),dueTask({id:'legacy',runs:undefined,status:'paused'})]);
  w.runner=()=>({result:'completed'});
  await w.make().settle();
  assert.equal(w.tasks()[0].runs[0].result,'completed');
  assert.equal(w.tasks()[0].runs.length,20);
  assert(w.files.has(file(0)));
  assert(!w.files.has(file(19)));
});

test('an exact live binding defers a non-queue run; a same-title neighbour does not',async()=>{
  for(const agent of ['pi','claude','agy']){
    const w=world({list:[{address:'t9',app:agent,status:'idle',title:'Fix'}]});
    w.shared.set('codexy-projects.sessions',{t9:THREAD});
    w.seed([recoverable({agent})]);
    w.runner=()=>({result:'completed'});
    const h=w.make();
    await h.settle();
    assert.match(w.tasks()[0].deferred,/close/i);
    assert.equal(calls(w).length,0);
    w.shared.set('codexy-projects.sessions',{t9:THREAD.replace('17','18')});
    await h.view.tick(h.cx);
    await h.settle();
    assert.equal(calls(w).length,1);
  }
});

test('a broken receipt does not strand other agents or replay a timed-out run',async()=>{
  const w=world(), now=Date.now();
  const damaged=tasks.claim(recoverable(),now,'broken');
  damaged.runs[0].deadline=now-1;
  w.files.set('/app/codexy-schedules/runs/broken.json','{');
  w.seed([damaged,dueTask({id:'independent'})]);
  await w.make().settle();
  assert.deepEqual(w.tasks().map(t=>t.runs[0]?.result),['unknown','queued']);
  assert.equal(calls(w).length,1);
});

test('Codex cannot treat a non-UUID target as a session name', async()=>{
  const w=world();
  w.seed([dueTask({thread:'abcdef1234567890'})]);
  await w.make().settle();
  assert.equal(calls(w).length,0);
  assert.equal(w.tasks()[0].runs[0].result,'failed');
});

test('a condition cannot send after the agent starts waiting for approval',async()=>{
  const w=world({list:[{address:'t9',app:'codex',status:'idle',title:'Fix | repo'}]});
  w.seed([dueTask({precheck:'test -f ready',cwd:'/repo'})]);
  w.runner=()=>{w.list[0].status='blocked';return {result:'ready'};};
  await w.make().settle();
  assert.equal(w.tasks()[0].runs[0].result,'skipped');
  assert(!w.execs.some(e=>e[0]==='codex'));
});
