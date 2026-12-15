import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, writeFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';

import { loadMod } from './herdr.mjs';
function fixture(on=null) {
  let props = {}, tasks = [], selected;
  const calls = [], alerts = [];
  function el() {
    const o = {attrs:{}, kids:[]};
    return new Proxy(o,{get:(obj,k)=>k in obj?obj[k]:function(...args){
      if(k==='child') o.kids.push(args[0]);
      else if(k==='children') o.kids.push(...args[0]);
      else if(k==='when'){if(args[0])args[1](this);}
      else o.attrs[k]=args.at(-1);
      return this;
    }});
  }
  const root = '/test files';
  const env = {View:class{}, Editor:{}, EditorState:{}, watchFolder(){}, panes:()=>[], div:el,svg:el,image:el,h_flex:el,v_flex:el,theme:()=>({}),
    focused:()=>({}),spaces:()=>[{active:true,folder:root,machine:on}],props:()=>props,settings:()=>({}),
    window:()=>({platform:'macos'}),openOverlay:p=>{selected=p;},closeOverlay(){},notify:n=>alerts.push(n),
    appHome:()=>'/app',exec:(...cmd)=>{calls.push(cmd);return result(...cmd);},readTextFile:async()=>null};
  let result = async()=>({code:0});
  const { default: Files } = loadMod('codexy-files/main.js', env);
  const panel = Object.assign(new Files(),{root,on,context:{key:JSON.stringify({cwd:root,on})},folders:new Set(),entries:new Map(),marks:{},refreshIfDue(){}});
  const cx = {notify(){},stop_propagation(){},focus_handle:()=>({focus(){}}),spawn:fn=>tasks.push(fn(cx))};
  const flat = node => typeof node==='object' && node?[node,...node.kids.flatMap(flat)]:[];
  const find = (node,id)=>flat(node).find(n=>n.attrs.id===id);
  function row(name) {
    panel.entries.set('',[{name,dir:false}]);
    return panel.rows('',0,[],{})[0];
  }
  function menu(){
    props = {...selected.props,overlay:'test'};
    const pop=new Files();pop.init(props,cx);return pop.render(cx);
  }
  return {panel,cx,calls,alerts,row,menu,find,selected:()=>selected,finish:()=>Promise.all(tasks),stub:fn=>{ result=fn; }};
}

test('right-click targets the clicked file, not the last preview, and never constructs shell code',async()=>{
  const f=fixture(), name="sub/图 ' $(echo nope).PNG";
  f.panel.file='other';
  f.row(name).attrs.on_mouse_down({},f.cx);
  assert.equal(f.selected().mod,'codexy-files');
  assert.equal(f.calls.length,0);
  f.find(f.menu(),'open-default').attrs.on_click({},f.cx);
  await f.finish();
  assert.deepEqual(f.calls[0].slice(0,2),['/usr/bin/open',['--','/test files/'+name]]);
});
test('never sends a remote path to the local desktop',()=>{
  const f=fixture('build-host');
  f.row('report.pdf').attrs.on_mouse_down?.({},f.cx);
  assert(!f.selected());
  assert.equal(f.calls.length,0);
});
test('a stale thumbnail cannot replace the next preview, and failure to open is reported',async()=>{
  const f=fixture();
  f.stub(async(cmd)=>cmd==='python3'?{code:0,stdout:'{"image":"thumb-123456781234567812345678.png"}'}:{code:0});
  f.panel.show('chart.PNG',f.cx);f.panel.show(null);await f.finish();
  assert.equal(f.calls[0][0],'python3');
  assert(!f.panel.preview);
  assert.deepEqual(f.calls[1].slice(0,2),['/bin/rm',['-f','/app/data/codexy-files/thumb-123456781234567812345678.png']]);
  f.stub(async()=>({code:1}));
  f.row('document.pdf').attrs.on_mouse_down({},f.cx);
  f.find(f.menu(),'open-default').attrs.on_click({},f.cx);
  await f.finish();assert.equal(f.alerts[0].level,'error');
});

test('CSV preview keeps quoted multiline and Unicode cells, bounds rows and columns',t=>{
  const root=mkdtempSync(join(tmpdir(),'table-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const file=join(root,'list.csv');
  writeFileSync(file,'\ufeff"A, B","下\n一行"\n'+'1,'.repeat(24)+'end\n'+'row,2\n'.repeat(200));
  const r=spawnSync('python3',['-I',fileURLToPath(new URL('../mods/codexy-files/preview.py',import.meta.url)),file,root],{encoding:'utf8'});
  assert.equal(r.status,0,r.stderr);
  const {rows,limited}=JSON.parse(r.stdout);
  assert.deepEqual(rows[0],['A, B','下\n一行']);assert(limited);
  assert(rows.length<=100 && rows[1].length<=12);
});

test('preview opens the same local file from its header and context menu, including enlarged images',async()=>{
  const f=fixture(),file='folder/My Notes.pdf';
  f.stub(async(cmd)=>cmd==='python3'?{code:0,stdout:'{"image":"thumb-123456781234567812345678.png"}'}:{code:0});
  f.row(file).attrs.on_click({},f.cx);await f.finish();
  const tree=f.panel.render(f.cx);
  f.find(tree,'open-file').attrs.on_click({},f.cx);await f.finish();
  assert.deepEqual(f.calls[1],['/usr/bin/open',['--','/test files/'+file]]);
  f.find(tree,'enlarge-preview').attrs.on_click({},f.cx);
  assert.equal(f.selected().props.file,'/test files/'+file);
  f.find(tree,'files').attrs.on_mouse_down({},f.cx);
  assert.equal(f.selected().props.menu,'/test files/'+file);
  f.find(tree,'files-back').attrs.on_click({},f.cx);
  assert.equal(f.panel.file,null);assert.equal(f.panel.preview,null);
});
