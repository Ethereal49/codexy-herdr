import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../mods/codexy-schedules/runner.py',import.meta.url));
const importer = fileURLToPath(new URL('../mods/codexy-projects/importer.py',import.meta.url));
const python = existsSync('/usr/bin/python3') ? '/usr/bin/python3' : 'python3';
const sid = '00000000-0000-4000-8000-000000000017';
const prompt = 'check "status"\n$(touch pwn) && echo hi';
function fixture(t) {
  const home = realpathSync(mkdtempSync(join(tmpdir(),'herdr-cli-')));
  t.after(()=>rmSync(home,{recursive:true,force:true}));
  const cwd = join(home,'a project');
  mkdirSync(cwd);
  const put = (name, contents, mode=0o600) => {
    const path = join(home,name);
    mkdirSync(dirname(path),{recursive:true});
    writeFileSync(path,contents);
    chmodSync(path,mode);
    return path;
  };
  const env = {HOME:home, PATH:home+':/usr/bin:/bin', EXPECTED:sid, CLAUDE_CONFIG_DIR:join(home,'.claude')};
  const fake = `#!${python.startsWith('/')?python:'/usr/bin/env python3'}
import json,os,sys
name=os.path.basename(sys.argv[0])
sid=os.environ["EXPECTED"]
def emit(**kw):
    print(json.dumps(kw))
data=sys.stdin.read()
with open(os.path.join(os.environ["HOME"],"call"),"w") as f:
    json.dump([os.getcwd(),sys.argv[1:],data],f)
if os.getenv("BAD")=="missing":
    sys.exit(0)
if name=="agy":
    emit(event="result",result={"conversation_id":sid,"status":"SUCCESS","response":"answer"})
if name=="pi":
    emit(type="session",id=sid)
    emit(type="message_end",message={"role":"assistant","stopReason":"stop","content":[{"type":"thinking","thinking":"private"},{"type":"text","text":"answer"}]})
if name=="claude":
    emit(type="result",session_id=sid,is_error=bool(os.getenv("BAD")),result="answer")
if name=="codex":
    emit(type="thread.started",thread_id=sid)
    emit(type="item.completed",item={"type":"agent_message","text":"answer"})
    emit(type="turn.completed")
`;
  for (const cli of ['pi','claude','agy','codex']) put(cli,fake,0o700);
  put('lsof','#!/bin/sh\nexit 1\n',0o700);
  const pi = put('.pi/agent/sessions/proj/time_'+sid+'.jsonl',JSON.stringify({type:'session',id:sid,cwd})+'\n');
  put('.claude/projects/proj/'+sid+'.jsonl',JSON.stringify({type:'user',sessionId:sid,cwd,message:{content:'test'}})+'\n');
  const base = '.gemini/antigravity-cli/';
  put(base+'conversations/'+sid+'.db','');
  execFileSync('sqlite3',[join(home,base+'conversation_summaries.db'),
    `create table conversation_summaries(conversation_id, title,preview,workspace_uris,last_modified_time,nesting_depth,parent_conversation_id);
    insert into conversation_summaries values ('${sid}','test','','["${encodeURI('file://'+cwd)}"]','2026-01-01',0,'');`]);
  let n=0;
  function run(over={},manual=false) {
    const id = 'r'+(++n);
    const task = {id:'a',status:'active',sessionMode:'new',agent:'codex',prompt,cwd,model:'provider/model',effort:'high',
      runs:[{id,at:Date.now(),scheduledAt:manual?null:Date.now(),result:'pending'}],...over};
    put('tasks.json',JSON.stringify({version:1,tasks:[task]}));
    const result = JSON.parse(execFileSync(python,['-I',script,home,'a',id,importer],{env,encoding:'utf8'}));
    const file = join(home,'runs',id+'.json');
    if (result.result==='completed') {
      assert.equal(statSync(file).mode & 0o077,0);
      assert.equal(JSON.parse(readFileSync(file)).output,'answer');
      assert(!readFileSync(file,'utf8').includes('private'));
      assert(!result.output, 'outputs stay out of tasks.json');
    }
    return result;
  }
  return {run,home,env,cwd,pi,put,call:()=>JSON.parse(readFileSync(join(home,'call')))};
}

for (const agent of ['codex','pi','agy','claude']) test(agent+' starts a new session using stdin, with explicit model and effort', t => {
  const f=fixture(t);
  const r=f.run({agent});
  assert.equal(r.result,'completed');
  assert.equal(r.sessionId,sid);
  const [folder,argv,input]=f.call();
  assert.equal(folder,f.cwd);
  assert.equal(argv[argv.indexOf('--model')+1],'provider/model');
  assert(!argv.some(a=>/permissions|yolo|--resume|--conversation|--session|--continue|--last/.test(a)));
  assert(!argv.includes(prompt));
  assert.equal(agent==='agy'?JSON.parse(input).message.content:input,prompt);
  if (agent==='codex') assert(argv.includes('model_reasoning_effort="high"'));
  else assert.equal(argv[argv.indexOf(agent==='pi'?'--thinking':'--effort')+1],'high');
  assert(!existsSync(join(folder,'pwn')));
});

for (const [agent,flag] of [['pi','--session'],['agy','--conversation'],['claude','--resume']]) test(agent+' validates the saved target before invoking the CLI, and checks the receipt', t => {
  const f=fixture(t), task={agent,sessionMode:'same',thread:sid};
  assert.equal(f.run({...task,thread:sid.replace('17','18')}).result,'failed');
  assert.equal(f.run({...task,cwd:f.home}).result,'failed');
  assert(!existsSync(join(f.home,'call')));
  assert.equal(f.run(task).result,'completed');
  const [,argv]=f.call();
  assert.equal(argv[argv.indexOf(flag)+1],agent==='pi'?f.pi:sid);
  f.env.EXPECTED=sid.replace('17','18');
  assert.equal(f.run(task).result,'unknown');
});

test('a live Claude owner, expired claim or incomplete reply is never reported as success', t => {
  const f=fixture(t);
  f.put('.claude/sessions/'+process.pid+'.json',JSON.stringify({pid:process.pid,sessionId:sid}));
  assert.equal(f.run({agent:'claude',sessionMode:'same',thread:sid}).result,'skipped');
  assert.equal(f.run({runs:[]}).result,'skipped');
  assert(!existsSync(join(f.home,'call')));
  f.env.BAD='missing';
  assert.equal(f.run().result,'unknown');
  f.env.BAD='failed';
  assert.equal(f.run({agent:'claude'}).result,'failed');
});

test('precheck is argv, never shell syntax, runs in the task folder, and manual runs bypass it', t => {
  const f=fixture(t);
  const precheck='test -e "go now"';
  let r=f.run({precheck});
  assert.equal(r.result,'skipped');
  assert.match(r.detail,/exit 1/i);
  assert.equal(f.run({precheck:'false ; touch pwn'}).result,'skipped');
  assert(!existsSync(join(f.cwd,'pwn')));
  assert(!existsSync(join(f.home,'call')));
  assert.equal(f.run({precheck},true).result,'completed');
  f.put('a project/go now','');
  assert.equal(f.run({precheck}).result,'completed');
  assert.equal(f.run({agent:'codex',sessionMode:'same',thread:sid,precheck}).result,'ready');
  assert.equal(f.run({precheck:'missing-tool'}).checkError,true);
});

test('matches an exact Codex heartbeat and its turn only, never an adjacent or mixed reply', t=>{
  const f=fixture(t);
  const stamp='2026-11-03T15:00:00.000Z', id='job1';
  const user=(turn_id,text)=>({type:'item_completed',thread_id:sid,turn_id,item:{type:'UserMessage',content:[{type:'text',text}]}});
  const done=(turn_id,last_agent_message)=>({type:'task_complete',turn_id,last_agent_message,started_at:1793700000,completed_at:1793700030});
  const marker='<heartbeat>\n<automation_id>'+id+'</automation_id>\n<current_time_iso>'+stamp+'</current_time_iso>\n<instructions>\nTest\n</instructions>\n</heartbeat>';
  const save = events=>f.put('rollout.jsonl',events.map(payload=>JSON.stringify({type:'event_msg',payload})).join('\n'));
  const file=save([user('one',marker),done('one','ours'),user('two','hello'),done('two','private')]);
  mkdirSync(join(f.home,'.codex'));
  execFileSync('sqlite3',[join(f.home,'.codex/state_5.sqlite'),`create table threads(id,rollout_path);insert into threads values('${sid}','${file}');`]);
  const read=()=>JSON.parse(execFileSync(python,['-I',importer,'schedule-runs',JSON.stringify({[sid]:[['run1',id,stamp],['run2','job2',stamp]]})],{env:f.env}));
  assert.deepEqual(read(),{run1:{result:'completed',startedAt:1793700000000,endedAt:1793700030000,output:'ours'}});
  save([user('one',marker),user('one','another message'),done('one','private')]);
  assert.deepEqual(read(),{});
  save([user('one',marker.replace(id,'another')),done('one','private')]);
  assert.deepEqual(read(),{});
  save([user('one',marker+'\nA separate request'),done('one','private')]);
  assert.deepEqual(read(),{});
  save([user('one',marker),done('one',null)]);
  assert.equal(read().run1.result,'unknown');
  save([user('one',marker),user('two',marker.replace(id,'job2')),done('two','another'),done('one','ours')]);
  const both=read();
  assert.equal(both.run1.output,'ours');
  assert.equal(both.run2.output,'another');
});

test('invalid resume mode and a Claude transcript with a different ID cannot launch a new conversation', t=>{
  const f=fixture(t);
  const task={agent:'claude',sessionMode:'same',thread:sid};
  assert.equal(f.run({...task,sessionMode:'unknown'}).result,'failed');
  f.put('.claude/projects/proj/'+sid+'.jsonl',JSON.stringify({type:'user',sessionId:sid.replace('17','18'),cwd:f.cwd})+'\n');
  assert.equal(f.run(task).result,'failed');
  assert(!existsSync(join(f.home,'call')));
});

test('a timed out check stops its child process and blocks launch',t=>{
  const f=fixture(t);
  const source=`import runpy,json,sys
r=runpy.run_path(sys.argv[1])
r['check'].__globals__['CHECK_SECONDS']=0.1
print(json.dumps(r['check']('sleep 10',sys.argv[2])))`;
  const r=JSON.parse(execFileSync(python,['-I','-c',source,script,f.cwd],{env:f.env,timeout:3000}));
  assert.equal(r.result,'skipped');
  assert.equal(r.checkError,true);
  assert.match(r.detail,/timed out/);
});

test('a busy AGY lock or a live Pi session owner blocks a second writer',t=>{
  const f=fixture(t);
  const base='.gemini/antigravity-cli/presence/';
  const lock=f.put(base+sid+'.lock','');
  f.put('lsof','#!/bin/sh\nprintf "p'+process.pid+'\\nn'+lock+'\\n"\n',0o700);
  f.put('.local/state/herdr-core/default/terminals.json',JSON.stringify({terminals:{t9:{
    state:'live',pid:process.pid,status:{app:'pi'},resume:{words:{0:{record:{argv:['pi','--session',sid],owner:{pid:process.pid}}}}}
  }}}));
  for (const agent of ['pi','agy']){
    const r=f.run({agent,sessionMode:'same',thread:sid});
    assert.equal(r.result,'skipped');
    assert.equal(r.busy,true);
  }
  assert(!existsSync(join(f.home,'call')));
});

test('a malformed final event leaves the outcome unknown, never an exception or a success', t=>{
  const f=fixture(t);
  for(const [agent,event] of [['codex',{type:'item.completed'}],['agy',{event:'result'}],['pi',{type:'message_end'}]]) {
    f.put(agent,"#!/bin/sh\nprintf '%s\\n' '"+JSON.stringify(event)+"'\n",0o700);
    assert.equal(f.run({agent}).result,'unknown');
  }
});
