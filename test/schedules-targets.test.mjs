import test from 'node:test';
import assert from 'node:assert/strict';
import { THREAD, world, byId, texts, click, dueTask, panel, auto } from './schedules-fixture.mjs';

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
  assert.equal(byId(h.render(),'session-t9:'+OTHER),undefined);
  h.view.message.set_value('send only to the selected conversation');
  bind(w,OTHER);
  await click(h,'create');
  assert.deepEqual(w.tasks(),[]);
  assert.equal(h.view.mode,'new');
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
    assert.equal(byId(h.render(),'go-task1'),undefined);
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
  assert.match(texts(h.render()),/open in t9/);
  bind(app,OTHER);
  assert.doesNotMatch(texts(h.render()),/open in t9/);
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
  const go = byId(h.render(),'go-task1');
  bind(w,OTHER);
  go.attrs.on_click({},h.cx);
  assert.deepEqual(w.closed,[]);
  assert.deepEqual(w.runs,[]);
});
