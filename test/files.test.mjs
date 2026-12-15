import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, writeFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';

import { loadMod } from './herdr.mjs';
function fixture(on=null) {
  let props = {}, tasks = [], selected, root = '/test files', platform = 'macos', content = null;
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
  const env = {View:class{}, Editor:{new:el}, EditorState:{new:o=>({...o,release(){this.released=true;}})}, watchFolder(){throw Error("no watcher");}, panes:()=>[], div:el,svg:el,image:el,h_flex:el,v_flex:el,theme:()=>({}),
    focused:()=>({}),spaces:()=>[{active:true,folder:root,machine:on}],props:()=>props,settings:()=>({}),
    window:()=>({platform}),openOverlay:p=>{selected=p;},closeOverlay(){},notify:n=>alerts.push(n),
    appHome:()=>'/app',exec:(...cmd)=>{calls.push(cmd);return result(...cmd);},readTextFile:async()=>content};
  let result = async()=>({code:0});
  const { default: Files } = loadMod('codexy-files/main.js', env);
  const panel = Object.assign(new Files(),{root,on,context:{key:JSON.stringify({cwd:root,on})},folders:new Set(),entries:new Map(),marks:{},refreshIfDue(){}});
  const cx = {
    notify(){},stop_propagation(){},focus_handle:()=>({focus(){}}),timer:{every(){}},
    sleep:()=>new Promise(resolve=>setTimeout(resolve,1)),
    spawn(fn){
      let done = false;
      tasks.push(Promise.resolve(fn(cx)).finally(()=>{done=true;}));
      return {is_done:()=>done};
    },
  };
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
  const finish = async()=>{while(tasks.length) await tasks.shift();};
  const visit = (cwd,machine=null)=>{root=cwd;on=machine;};
  return {panel,cx,calls,alerts,row,menu,find,selected:()=>selected,finish,visit,
    stub:fn=>{result=fn;},platform:p=>{platform=p;},text:s=>{content=s;}};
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

function browse(f,listing,git='') {
  f.stub(async (cmd,args,opts) => {
    if (cmd==='sh') return listing(args.at(-1),opts.on);
    if (args[0]==='rev-parse') return {code:0,stdout:opts.cwd+'\n'};
    if (args.includes('status')) return {code:0,stdout:git};
    throw Error(cmd);
  });
  delete f.panel.context;
  f.panel.init({},f.cx);
  return f.finish();
}

test('refresh drops missing subtrees without poisoning the rest of the file list',async()=>{
  const f=fixture(), root='/test files';
  let removed=false;
  await browse(f,path=>path===root ? {code:0,stdout:removed?'f\0left\0':'d\0old\0f\0left\0'}
    : removed?{code:1,stderr:'missing'}:{code:0,stdout:'f\0notes\0'});
  f.find(f.panel.render(f.cx),'file-old').attrs.on_click({},f.cx);
  await f.finish();
  assert(f.find(f.panel.render(f.cx),'file-old/notes'));
  removed=true;
  f.panel.refresh(f.cx);
  await f.finish();
  assert.equal(f.panel.error,null);
  assert(!f.panel.folders.has('old') && !f.panel.entries.has('old'));
  assert(f.find(f.panel.render(f.cx),'file-left'));
});

test('all unmerged files are marked as conflicts, including both-added and both-deleted',async()=>{
  const f=fixture();
  f.visit('/git');
  await browse(f,()=>({code:0,stdout:'f\0one\0f\0two\0f\0three\0f\0normal\0'}),'AA one\0DD two\0AU three\0?? normal\0');
  assert.deepEqual(f.panel.marks,{'/git/one':'U','/git/two':'U','/git/three':'U','/git/normal':'A'});
});

test('a file row from a previous location cannot open a file in the next project',async()=>{
  const f=fixture();
  await browse(f,()=>({code:0,stdout:'f\0report.md\0'}));
  const stale=f.find(f.panel.render(f.cx),'file-report.md');
  f.visit('/next');
  f.panel.render(f.cx);
  await f.finish();
  stale.attrs.on_mouse_down({},f.cx);
  assert.equal(f.selected(),undefined);
  stale.attrs.on_click({},f.cx);
  await f.finish();
  assert.equal(f.panel.file,null);
});

test('Windows passes folder names as a working directory rather than PowerShell source',async()=>{
  const f=fixture(), root="C:\\Data\\It’s John's $(example)";
  f.platform('windows');
  f.visit(root);
  f.stub(async cmd=>cmd==='powershell'?{code:0,stdout:'{"name":"doc","dir":false}'}:{code:1});
  delete f.panel.context;
  f.panel.init({},f.cx);
  await f.finish();
  const [cmd,args,options]=f.calls[0];
  assert.equal(cmd,'powershell');
  assert.equal(options.cwd,root);
  assert(!args.join(' ').includes('$(example)'));
  assert(f.find(f.panel.render(f.cx),'file-doc'));
});

test('a large first CSV cell is clipped, not rejected by the CSV parser',t=>{
  const root=mkdtempSync(join(tmpdir(),'table-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const file=join(root,'large.tsv');
  writeFileSync(file,'a'.repeat(160000)+'\tvalue\n');
  const r=spawnSync('python3',['-I',fileURLToPath(new URL('../mods/codexy-files/preview.py',import.meta.url)),file,root],{encoding:'utf8'});
  assert.equal(r.status,0,r.stderr);
  assert.deepEqual(JSON.parse(r.stdout),{rows:[['a'.repeat(200),'value']],limited:true});
});

test('source view is read-only and released, and binary files stay out of the editor',async()=>{
  const f=fixture();
  f.text('a,b\nc,d');
  f.stub(async()=>({code:0,stdout:'{"rows":[["a","b"]],"limited":false}'}));
  f.panel.show('data.csv',f.cx);
  await f.finish();
  const tree=f.panel.render(f.cx);
  assert(f.find(tree,'table'));
  f.find(tree,'toggle-source').attrs.on_click({},f.cx);
  await f.finish();
  const code=f.panel.code;
  assert(code.readonly && code.value==='a,b\nc,d');
  f.text('abc\0d');
  f.panel.show('binary',f.cx);
  await f.finish();
  assert(code.released);
  assert.match(f.panel.fileError,/binary/i);
  assert(!f.panel.code);
});
