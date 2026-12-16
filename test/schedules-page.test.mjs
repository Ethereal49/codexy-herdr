import test from 'node:test';
import assert from 'node:assert/strict';
import { world, panel, click, byId, texts, dueTask, auto, THREAD } from './schedules-fixture.mjs';

const desk = {active:'schedules-page',id:'desk',children:[{id:'schedules-page'}]};
const layout = {children:[{id:'work',children:[desk]}]};
test('the desk page is never a second clock; the alert entry consumes its filter once', async () => {
  const w=world({scan:{apps:{codex:false},codex:[auto()]}});
  w.props={mode:'page'};
  w.layout=layout;
  w.seed([dueTask()]);
  w.shared.set('codexy-schedules.open','attention');
  const h=w.make();
  await h.settle();
  const tree=h.render();
  assert.equal(h.view.status,'attention');
  assert(byId(tree,'row-codex:watch'));
  assert(!byId(tree,'row-herdr:task1'));
  await click(h,'status-all');
  assert(byId(h.render(),'row-herdr:task1'));
  assert(!w.execs.some(e=>e[0]==='codex' || e[0]==='ls'));
  assert.equal(w.writes,0);
});

test('the existing mod.open shortcut selects the desk page without a second scan or clock', async () => {
  const w=world({overlay:'ov'});
  w.layout=layout;
  await w.make().settle();
  assert.deepEqual(w.closed,['ov']);
  assert.deepEqual(w.runs,[['layout.select',{stack:'desk',child:'schedules-page'}]]);
  assert.deepEqual(w.execs,[]);
});

test('status, provider, source and text filters compose; an external timestamp is not a success', async () => {
  const {h}=await panel({seed:[dueTask({status:'paused'})],scan:{apps:{codex:false},codex:[auto()]}});
  await click(h,'status-attention');
  await click(h,'filter-codex');
  await click(h,'source-codex');
  assert(byId(h.render(),'row-codex:watch'));
  h.view.search.set_value('unmatched');
  assert(!byId(h.render(),'row-codex:watch'));
  h.view.search.set_value('ci');
  await click(h,'row-codex:watch');
  await click(h,'tab-runs');
  assert.match(texts(h.render()),/Unknown/);
  assert.match(texts(h.render()),/Only the last run time/);
  await click(h,'source-all');
  h.view.search.set_value('');
  await click(h,'status-paused');
  assert(byId(h.render(),'row-herdr:task1'));
});

test('Runs shows a different receipt for each attempt, including skipped or unavailable output', async () => {
  const {w,h}=await panel({seed:[dueTask({agent:'pi',runs:[
    {id:'two',scheduledAt:9000,at:22000,startedAt:23000,result:'completed',sessionId:THREAD,receipt:true,hasOutput:true},
    {id:'one',scheduledAt:null,at:1000,result:'skipped',detail:'Precheck: exit 1'}]})]});
  w.files.set('/app/codexy-schedules/runs/two.json',JSON.stringify({output:'Result from run two'}));
  await click(h,'row-herdr:task1');
  await click(h,'tab-runs');
  assert.match(texts(h.render()),/Result from run two/);
  assert.match(texts(h.render()),/Scheduled/);
  assert.match(texts(h.render()),/Started/);
  await click(h,'attempt-1');
  assert.match(texts(h.render()),/Precheck: exit 1/);
  assert.match(texts(h.render()),/Manual/);
  assert.doesNotMatch(texts(h.render()),/Result from run two/);
});

test('a fresh agent starts in the chosen folder; model, effort and guards survive an edit', async ()=>{
  const {w,h}=await panel();
  w.folder='/my work';
  await click(h,'new');
  await click(h,'agent-pi');
  await click(h,'mode-new');
  await click(h,'pick-folder');
  h.view.message.set_value('review');
  h.view.model.set_value('org/model');
  await click(h,'effort-max');
  await click(h,'grace-30');
  h.view.precheck.set_value('test -e ready');
  await click(h,'create');
  const [t]=w.tasks();
  assert.deepEqual([t.agent,t.sessionMode,t.cwd,t.model,t.effort,t.graceMinutes,t.precheck,t.thread],
    ['pi','new',w.folder,'org/model','max',30,'test -e ready',null]);
  await click(h,'edit-'+t.id);
  assert.equal(h.view.model.value(),'org/model');
  assert.equal(h.view.precheck.value(),'test -e ready');
  h.view.precheck.set_value('');
  await click(h,'grace-0');
  await click(h,'edit-save');
  assert(!w.tasks()[0].precheck);
  assert.equal(w.tasks()[0].graceMinutes,0);
  assert.equal(w.tasks()[0].nextRunAt,t.nextRunAt);
});

test('the same-session picker keys on provider and ID, not a same-titled neighbour', async ()=>{
  const {w,h}=await panel();
  const other=THREAD.replace('17','18');
  w.projects={sessions:['agy','pi','claude','codex'].flatMap(kind=>[THREAD,other].map(id=>({kind,id,cwd:'/repo',title:'Twice'}))),running:{}};
  await click(h,'new');
  await click(h,'agent-agy');
  await click(h,'session-saved:'+THREAD);
  assert.equal(h.view.selected.thread,THREAD);
  await click(h,'agent-claude');
  assert.equal(h.view.selected,null);
  assert(!byId(h.render(),'effort-none'));
  await click(h,'session-saved:'+other);
  h.view.message.set_value('check');
  await click(h,'create');
  const [t]=w.tasks();
  assert.equal(t.thread,other);
  assert.equal(t.agent,'claude');
  assert.equal(t.sessionMode,'same');
});

test('existing Codex sessions inherit their settings. A precheck is explicit and Run now bypasses only that check',async()=>{
  const {w,h}=await panel({list:[{address:'t9',app:'codex',title:'Fix | repo',status:'idle'}],index:{Fix:[{id:THREAD}]}});
  w.shared.set('codexy-projects.sessions',{t9:THREAD});
  await click(h,'new');
  assert.match(texts(h.render()),/session’s model/);
  assert(!byId(h.render(),'effort-high'));
  h.view.precheck.set_value('test -e ready');
  h.view.message.set_value('ok');
  await click(h,'create');
  const t=w.tasks()[0];
  assert.equal(t.precheck,'test -e ready');
  assert.match(texts(h.render()),/skip check/i);
  w.pending=1;
  await click(h,'run-'+t.id);
  assert.match(w.notes.at(-1).body,/pending/i);
  assert.equal(w.tasks()[0].runs.length,0);
  w.pending=0;
  w.list[0].status='done';
  await click(h,'run-'+t.id);
  assert.equal(w.tasks()[0].runs[0].scheduledAt,null);
  assert.equal(w.execs.filter(x=>x[0]==='codex').length,1);
  assert(!w.execs.some(x=>String(x[2]).endsWith('runner.py')));
});

test('queue completion is consistent in the list, overview and Runs without rewriting the task',async()=>{
  const w=world({overlay:'ov'}),at=Date.now()-60000;
  w.seed([dueTask({runs:[{at,id:'one',result:'queued',detail:'Could not resume'}]})]);
  w.projects={one:{output:'Confirmed answer',result:'completed',startedAt:at+1,endedAt:at+2500}};
  const h=w.make();
  await h.settle();
  assert.match(texts(h.render()),/Completed/);
  assert.equal(w.shared.get('codexy-schedules.summary').attention,0);
  await click(h,'row-herdr:task1');
  assert.match(texts(h.render()),/Completed/);
  await click(h,'tab-runs');
  assert.match(texts(h.render()),/Confirmed answer/);
  assert.equal(w.writes,0);
});

test('a current sidebar with no verified binding never preselects a matching title',async()=>{
  const {w,h}=await panel({list:[{address:'t9',app:'codex',title:'Fix | repo',focused:true}],index:{Fix:[{id:THREAD}]}});
  w.shared.set('codexy-projects.bindings',{});
  w.projects={sessions:[{id:THREAD,title:'Fix',kind:'codex',cwd:'/repo'}],running:{}};
  await click(h,'new');
  assert.equal(h.view.selected,null);
  assert(!byId(h.render(),'session-t9:'+THREAD));
  assert(byId(h.render(),'session-saved:'+THREAD));
});

test('an older sidebar may offer a title match, but only a person can choose that ID',async()=>{
  const {w,h}=await panel({list:[{address:'t9',app:'codex',title:'Fix | repo',focused:true}],index:{Fix:[{id:THREAD}]}});
  await click(h,'new');
  assert.equal(h.view.selected,null);
  h.view.message.set_value('go');
  await click(h,'create');
  assert.equal(w.writes,0);
  await click(h,'session-t9:'+THREAD);
  await click(h,'create');
  assert.equal(w.tasks()[0].thread,THREAD);
});

test('manual run never touches an open Claude, Pi or AGY conversation, even when idle',async()=>{
  for(const agent of ['claude','pi','agy']){
    const {w,h}=await panel({seed:[dueTask({agent})],list:[{app:agent,address:'t9',status:'idle'}]});
    w.shared.set('codexy-projects.sessions',{t9:THREAD});
    await click(h,'row-herdr:task1');
    await click(h,'run-task1');
    assert.match(w.notes.at(-1).body,/session in use/i);
    assert.equal(w.writes,0);
    assert(!w.execs.some(x=>x[0]==='codex' || x[2]?.endsWith('runner.py')));
  }
});

test('editing preserves an existing interval preview, and never silently truncates the instructions', async()=>{
  const next=Date.now()+37*60000;
  const {h,w}=await panel({seed:[dueTask({schedule:'2h',nextRunAt:next})]});
  await click(h,'row-herdr:task1');
  await click(h,'edit-task1');
  const time=new Date(next);
  assert(texts(h.render()).includes(String(time.getHours()).padStart(2,'0')+':'+String(time.getMinutes()).padStart(2,'0')));
  h.view.editBody.set_value('x'.repeat(20001));
  await click(h,'edit-save');
  assert.equal(w.writes,0);
  assert.match(h.view.formError,/20,?000/);
});

test('a stale deletion confirmation cannot remove a running task and orphan its receipt',async()=>{
  const task=dueTask({agent:'pi'});
  const {w,h}=await panel({seed:[task]});
  await click(h,'row-herdr:task1');
  await click(h,'delete-task1');
  w.seed([{...task,runs:[{result:'pending',receipt:true,id:'alreadyrunning',at:Date.now()}]}]);
  await click(h,'delete-task1');
  assert.equal(w.tasks().length,1);
  assert(!byId(h.render(),'delete-task1'));
  assert(!byId(h.render(),'edit-task1'));
});

test('a sidebar alert opens results while a draft stays attached to its original task', async()=>{
  const {w,h}=await panel({seed:[dueTask(),dueTask({id:'failed',runs:[{result:'failed',at:1}]})]});
  await click(h,'row-herdr:task1');
  await click(h,'edit-task1');
  h.view.editBody.set_value('Keep this draft');
  w.shared.set('codexy-schedules.open','attention');
  assert(byId(h.render(),'row-herdr:failed'));
  assert(!byId(h.render(),'row-herdr:task1'));
  await click(h,'row-herdr:failed');
  assert(!byId(h.render(),'edit-failed'));
  await click(h,'resume-draft');
  assert.equal(h.view.editBody.value(),'Keep this draft');
  await click(h,'edit-save');
  assert.equal(w.tasks()[0].prompt,'Keep this draft');
  assert.equal(w.tasks()[1].prompt,'check');
});

test('Cancel discards a new draft. Oversize instructions never create a shortened task.', async()=>{
  const {w,h}=await panel();
  await click(h,'new');
  await click(h,'mode-new');
  h.view.name.set_value('Draft 1');
  h.view.folder.set_value('/repo');
  h.view.message.set_value('x'.repeat(20001));
  await click(h,'create');
  assert.equal(w.writes,0);
  assert.match(h.view.formError,/20,?000/);
  await click(h,'cancel');
  await click(h,'new');
  assert.equal(h.view.name.value(),'');
  assert.equal(h.view.message.value(),'');
});

test('a failed external scan leaves Herdr tasks visible and cannot report all clear', async()=>{
  const w=world({overlay:'o1'});
  w.seed([dueTask()]);
  w.scanError='No scan available';
  const h=w.make();
  await h.settle();
  assert(byId(h.render(),'row-herdr:task1'));
  await click(h,'status-attention');
  assert.match(texts(h.render()),/No scan available/);
  assert(w.shared.get('codexy-schedules.summary').incomplete);
  assert.doesNotMatch(texts(h.render()),/No schedules need attention/);
});

test('one history read covers all queued attempts, even if two tasks were scheduled in the same millisecond', async()=>{
  const w=world({overlay:'ov'}), at=Date.now()-5000;
  w.seed(['a','b'].map(id=>dueTask({id,runs:[{id:'run'+id,at,result:'queued'}]})));
  w.projects={runb:{result:'completed',output:'Second only'}};
  const h=w.make();
  await h.settle();
  assert.equal(w.execs.filter(e=>e[3]==='schedule-runs').length,1);
  assert.deepEqual(h.view.tasks.map(t=>t.runs[0].result),['queued','completed']);
});

test('Run now shows a busy attempt until the provider returns, then refreshes without a timer', async()=>{
  const {w,h}=await panel({seed:[dueTask({agent:'pi',sessionMode:'new',thread:null,cwd:'/repo'})]});
  let finish;
  w.runner=()=>new Promise(resolve=>{finish=resolve;});
  await click(h,'row-herdr:task1');
  const done=click(h,'run-task1');
  await new Promise(resolve=>setImmediate(resolve));
  assert.match(texts(h.render()),/In progress/);
  assert(!byId(h.render(),'run-task1'));
  finish({result:'completed',sessionId:THREAD});
  await done;
  assert.match(texts(h.render()),/Completed/);
});
