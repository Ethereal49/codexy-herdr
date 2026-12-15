import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync, appendFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../mods/codexy-projects/importer.py', import.meta.url));
const sid = 'ab111111-2222-3333-4444-555555555555';
const timestamp = '2026-12-12T18:45:23.122Z';
const at = Date.parse(timestamp);

function fixture(t) {
  const home = mkdtempSync(join(tmpdir(), 'herdr-calls-'));
  t.after(()=>rmSync(home,{recursive:true,force:true}));
  const env = { PATH:process.env.PATH, HOME:home };
  const write = (name,...records)=>{
    const path = join(home,name);
    mkdirSync(dirname(path), {recursive:true});
    writeFileSync(path,records.map(r=>JSON.stringify({timestamp,...r})).join('\n')+'\n');
    return path;
  };
  const read = jobs => {
    const raw = execFileSync('python3',['-I',script,'tools',JSON.stringify(jobs)],{env,encoding:'utf8'});
    assert.doesNotMatch(raw,/sensitive|private|jsonl|tool_input/i);
    return JSON.parse(raw);
  };
  return {home,env,write,read};
}

test('Claude tools follow the owning process, not the project or tool names in text', t=>{
  const {write,read} = fixture(t);
  write('.claude/sessions/123.json',{pid:123,sessionId:sid});
  const path = write('.claude/projects/test/'+sid+'.jsonl',
    {type:'user',message:{content:'Edit sensitive'}},
    {type:'assistant',message:{content:[{type:'tool_use',name:'Read',id:'r',input:{file_path:'private'}}]}},
    {type:'user',message:{content:[{type:'tool_result',tool_use_id:'r',is_error:true,content:'sensitive'}]}},
    {type:'assistant',isSidechain:true,message:{content:[{type:'tool_use',name:'Write'}]}});
  const job = {pid:123,kind:'claude'};
  const a = read({t1:job,t2:{...job,pid:456},t3:{kind:'claude',sid:'../'+sid}});
  assert.deepEqual(a.t2,{});assert.deepEqual(a.t3,{});
  assert.deepEqual(a.t1.events,[{at,name:'Read',card:'Read',status:'error'}]);
  job.stamp = a.t1.stamp;
  assert.equal(read({t1:job}).t1,null);
  appendFileSync(path, JSON.stringify({timestamp,type:'assistant',message:{content:[{type:'tool_use',name:'Bash',input:{command:'git diff private'}}]}})+'\n{"type":');
  assert.equal(read({t1:job}).t1.events[0].card,'Git');
});

test('Home keeps the ten newest calls even when a batch shares one timestamp', t=>{
  const {write,read}=fixture(t);
  const content=Array.from({length:13},(_,i)=>({type:'tool_use',name:'tool_'+i}));
  write('.claude/projects/test/'+sid+'.jsonl',{type:'assistant',message:{content}});
  const {events}=read({one:{kind:'claude',sid}}).one;
  assert.deepEqual(events.map(e=>e.name),content.slice(-10).reverse().map(e=>e.name));
});

test('Codex uses the SQLite thread path, pairs results and includes actions nested in exec', t=>{
  const {write,read,home,env} = fixture(t);
  const event = item=>({type:'event_msg', payload:{type:'item_completed',item}});
  const response = payload=>({type:'response_item',payload});
  const path = write('.codex/sessions/rollout-other.jsonl',
    response({type:'custom_tool_call',name:'exec',call_id:'1',input:'sensitive'}),
    event({type:'CommandExecution',command:['/bin/zsh','-lc','rtk git status'],id:'2',exit_code:0}),
    response({type:'custom_tool_call_output',call_id:'1',output:'private'}),
    response({type:'function_call',name:'exec_command',call_id:'3'}),
    event({type:'CommandExecution',id:'3',command:'npm test',exit_code:1}),
    response({type:'function_call_output',call_id:'3',output:'private'}),
    event({type:'Extension',kind:'web.search',query:'private'}),
    event({type:'FileChange',changes:[{path:'private'}]}),
    event({type:'ImageView',path:'private'}));
  execFileSync('python3',['-I','-c',`import sqlite3,sys
with sqlite3.connect(sys.argv[1]) as db:
 db.execute('create table threads(id,rollout_path)')
 db.execute('insert into threads values(?,?)',sys.argv[2:])`,join(home,'.codex/state_5.sqlite'),sid,path],{env});
  const {events} = read({t1:{kind:'codex',sid}}).t1;
  assert.deepEqual(events.map(e=>e.card),['Read','Edit','WebSearch','Test','Git','Exec']);
  assert.equal(events[3].status,'error');
  assert.equal(events[5].status,'returned');
});

test('AGY and Pi expose actual structured calls only, with unsupported tools kept distinct', t=>{
  const {write,read} = fixture(t);
  write('.gemini/antigravity-cli/brain/'+sid+'/.system_generated/logs/transcript.jsonl',
    {timestamp:undefined,created_at:timestamp,type:'PLANNER_RESPONSE',tool_calls:[{name:'read_file',args:{path:'private'}},{name:'search_web'}]},
    {type:'GENERIC',content:'sensitive'});
  write('.pi/agent/sessions/demo/date_'+sid+'.jsonl',
    {type:'message',message:{role:'assistant',content:[{type:'toolCall',name:'custom_action',id:'a',arguments:{body:'private'}}]}},
    {type:'message',message:{role:'toolResult',toolCallId:'a',isError:false}});
  const {a,p} = read({a:{kind:'agy',sid},p:{kind:'pi',sid}});
  assert.deepEqual(a.events.map(e=>e.card),['WebSearch','Read']);
  assert.deepEqual(p.events,[{name:'custom_action',card:'Other',at,status:'returned'}]);
});

test('An open rollout identifies its database thread, not an unrelated ID in the header', t=>{
  const {write,read,home,env} = fixture(t);
  const other = 'ab111111-2222-3333-4444-666666666666';
  const path = write('.codex/sessions/rollout-'+other+'.jsonl',
    {type:'session_meta',payload:{source:'cli',id:other}},
    {type:'event_msg',payload:{type:'item_completed',item:{type:'ImageView'}}});
  execFileSync('python3',['-I','-c',`import sqlite3,sys
with sqlite3.connect(sys.argv[1]) as db:
 db.execute('create table threads(id,rollout_path)')
 db.execute('insert into threads values(?,?)',sys.argv[2:])`,join(home,'.codex/state_5.sqlite'),sid,path],{env});
  writeFileSync(join(home,'lsof'),'#!/bin/sh\necho p404\necho "n$ROLLOUT"\n',{mode:0o755});
  env.ROLLOUT = path;
  env.PATH = home+':'+env.PATH;
  assert.equal(execFileSync('lsof',[],{env,encoding:'utf8'}),`p404\nn${path}\n`);
  assert.equal(read({t1:{kind:'codex',pid:404}}).t1.sid,sid);
});

test('An unrelated file ending in a Pi ID is not its transcript', t=>{
  const {write,read} = fixture(t);
  write('.pi/agent/sessions/demo/copy-'+sid+'.jsonl',
    {type:'message',message:{role:'assistant',content:[{type:'toolCall',name:'Read',id:'a'}]}});
  assert.deepEqual(read({p:{kind:'pi',sid}}).p,{});
});
