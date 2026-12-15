// The importer against fake Codex and Claude homes: what comes across, what stays out, and
// that neither store changes.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const script = join(dirname(fileURLToPath(import.meta.url)), '../mods/codexy-projects/importer.py');
// Not the system temp folder: sessions there count as scratch.
const home = realpathSync(mkdtempSync(join(homedir(), '.herdr-importer-test-')));
const codex = join(home, 'codex'), claude = join(home, 'claude'), work = join(home, 'work');
const folder = name => { const p = join(work, name); mkdirSync(p, { recursive: true }); return p; };
const [app, api, side, nested] = ['app', 'api', 'side', 'app/packages/ui'].map(folder);
mkdirSync(codex); symlinkSync(work, join(home, 'alias'));
process.on('exit', () => rmSync(home, { recursive: true, force: true }));

const SECTION = 'aaaaaaaa-0000-4000-8000-000000000001', LATER = 'aaaaaaaa-0000-4000-8000-000000000002';
const id = n => `11111111-0000-4000-8000-${String(n).padStart(12, '0')}`;
const rollout = (n, zst = false) => {
  const p = join(codex, 'sessions', `rollout-2026-01-01T00-00-00-${id(n)}.jsonl`);
  mkdirSync(dirname(p), { recursive: true }); writeFileSync(p + (zst ? '.zst' : ''), 'secret message\n');
  return p;
};
writeFileSync(join(codex, '.codex-global-state.json'), JSON.stringify({
  'local-projects': {
    P1: { id: 'P1', name: 'App', rootPaths: [join(home, 'alias/app')] },
    P2: { id: 'P2', name: 'Api', rootPaths: [api] },
    P3: { id: 'P3', name: 'Deleted', rootPaths: [join(work, 'no-such-folder')] },
  },
  'project-order': ['P2', 'P1'],
  'thread-project-assignments': { [id(1)]: { projectId: 'P1' }, [id(2)]: { projectId: 'P2' } },
  'pinned-thread-ids': [id(2)],
  'electron-owner-atoms:owner-1': { 'sidebar-custom-sections-v3': { 'not-exported': {
    sections: [
      { id: LATER, name: 'Later', itemKeys: [`codex:thread:local:${id(3)}`] },
      { id: SECTION, name: '工作', itemKeys: ['codex:project:P1', 'codex:project:P2'] },
    ],
    sectionOrder: ['pinned', `custom:${SECTION}`, `custom:${LATER}`, 'threads'],
    collapsedSectionIds: [`custom:${LATER}`],
  } } },
}));
const thread = (n, over = {}) => ({
  id: id(n), rollout_path: rollout(n), cwd: app, name: null, title: `thread ${n}`, preview: 'hi',
  source: 'vscode', thread_source: 'user', attached_thread_parent_id: null, archived: 0, is_pinned: 0,
  recency_at_ms: n * 1000, updated_at_ms: 1, created_at_ms: n, ...over,
});
const sideChat = thread(13, { thread_source: 'tui_side_chat', attached_thread_parent_id: id(3), cwd: nested });
const threads = [
  thread(1, { name: 'Named   thread\nacross lines', attached_thread_parent_id: id(2) }),
  thread(2, { cwd: api, source:'cli', rollout_path: rollout(2, true) }), // compressed in place
  thread(3, { cwd: nested, thread_source: 'agent_created_thread', rollout_path:rollout(73) }),
  thread(4, { archived: 1, thread_source: null }), thread(11, { archived: 1, thread_source: 'subagent' }), thread(5, { thread_source: 'subagent' }), thread(6, { thread_source: 'automation' }),
  thread(7, { preview: '' }), thread(8, { rollout_path: join(codex, 'missing.jsonl') }), thread(9, { cwd: join(work, 'gone') }),
  thread(10), // a spawned child, known only by its edge
  thread(12, { source: 'cli', thread_source: 'tui_side_chat', attached_thread_parent_id: id(2), cwd: api, title: 'thread 2' }),
  sideChat,
];
const columns = Object.keys(threads[0]);
execFileSync('python3', ['-I', '-c', `
import json,sqlite3,sys
db=sqlite3.connect(sys.argv[1]); cols=json.loads(sys.argv[2]); rows=json.loads(sys.argv[3])
db.execute('create table threads(%s)'%','.join(cols))
db.execute('create table thread_spawn_edges(parent_thread_id,child_thread_id,status)')
db.execute("insert into thread_spawn_edges values('x',?,'done')",(sys.argv[4],))
db.executemany('insert into threads values(%s)'%','.join('?'*len(cols)),[[r[c] for c in cols] for r in rows])
db.commit()`, join(codex, 'state_5.sqlite'), JSON.stringify(columns), JSON.stringify(threads), id(10)]);

const transcript = (dir, sid, lines) => {
  mkdirSync(join(claude, 'projects', dir), { recursive: true });
  writeFileSync(join(claude, 'projects', dir, `${sid}.jsonl`), lines.map(l => JSON.stringify(l)).join('\n') + '\n');
};
const said = (cwd, text, extra = {}) => ({ type: 'user', cwd, entrypoint: 'cli', message: { content: text }, ...extra });
transcript('-app', id(20), [said(app, 'first prompt'), { type: 'custom-title', customTitle: 'Old title' }, { type: 'custom-title', customTitle: 'Claude title' }]);
transcript('-app', id(21), [said(join(home, 'alias/app/packages/ui'), [{ type: 'text', text: 'prompt   used as title' }])]);
transcript('-app', id(22), [said(app, '<local-command>noise</local-command>')]);
transcript('-side', id(23), [said(side, 'a folder Codex has no project for'), { type: 'ai-title', aiTitle: 'AI title' }]);
transcript('-home', id(24), [said(home, 'at home')]);
transcript('-app', id(30), [said(app, '<scheduled-task name="sweep">run</scheduled-task>')]);
transcript('-app', id(31), [said(app, 'sdk', { entrypoint: 'sdk-cli' })]);
transcript('-app', id(32), [said(app, 'side', { isSidechain: true })]);
transcript('-app', id(33), [{ type: 'bridge-session', cwd: app }]);
transcript('-tmp', id(34), [said('/tmp', 'scratch')]);
const desktop = join(home, 'Library/Application Support/Claude/scratch-workspaces/x');
mkdirSync(desktop, { recursive: true });
transcript('-desktop', id(36), [said(desktop, 'a desktop scratch chat')]);
transcript('-app', id(37), [said(app, '<wake reason="mention">linear</wake>')]);
transcript('-gone', id(35), [said(join(work, 'gone'), 'gone')]);
transcript('-app', 'agent-abc', [said(app, 'old style sub-agent')]);
symlinkSync(join(claude, 'projects', '-app'), join(claude, 'projects', '-app-again'));
mkdirSync(join(claude, 'sessions'));
writeFileSync(join(claude, 'sessions', `${process.pid}.json`), JSON.stringify({ pid: process.pid, sessionId: id(20) }));
writeFileSync(join(claude, 'sessions', '654321.json'), JSON.stringify({ pid: 999999, sessionId: id(21) }));
writeFileSync(join(claude, 'sessions', 'dead.json'), JSON.stringify({ pid: 999999, sessionId: id(21) }));

const contents = root => readdirSync(root, { recursive: true }).sort().flatMap(f => {
  const p = join(root, String(f));
  return statSync(p).isFile() ? [[p, readFileSync(p)]] : [];
});
const turns = [
  {type:'event_msg',payload:{type:'user_message',message:'请检查中文'}},
  {type:'event_msg',payload:{type:'agent_reasoning',text:'private'}},
  {type:'response_item',payload:{type:'function_call_output',output:'tool data'}},
  {type:'event_msg',payload:{type:'agent_message',message:'可以。'}},
  {type:'event_msg',payload:{type:'item_completed',item:{type:'UserMessage',content:[{type:'local_image',path:'private'},{type:'text',text:'再检查'}]}}},
  {type:'event_msg',payload:{type:'item_completed',item:{type:'Reasoning',content:[{type:'Text',text:'hidden'}]}}},
  {type:'event_msg',payload:{type:'item_completed',item:{type:'AgentMessage',content:[{type:'Text',text:'通过。'}]}}},
];
writeFileSync(threads[0].rollout_path, turns.map(t => JSON.stringify(t)).join('\n'));
transcript('-app',id(20),[said(app,'first prompt'),{type:'custom-title',customTitle:'Claude title'},
  said(app,'do not show',{isMeta:true}),said(app,[{type:'tool_result',content:'secret'}]),
  {type:'assistant',message:{content:[{type:'thinking',thinking:'private'},{type:'text',text:'Ready'}]}}]);
const before = [...contents(codex), ...contents(claude)];
const env = { ...process.env, HOME: home, CODEX_HOME: codex, CLAUDE_CONFIG_DIR: claude };
const run = (...args) => JSON.parse(execFileSync('python3', ['-I', script, ...args], { env, encoding: 'utf8' }));
const index = run();
assert.deepEqual(run('preview','codex',id(1)),[{role:'user',text:'请检查中文'},{role:'assistant',text:'可以。'},{role:'user',text:'再检查'},{role:'assistant',text:'通过。'}]);
assert.deepEqual(run('preview','claude',id(20)),[{role:'user',text:'first prompt'},{role:'assistant',text:'Ready'}]);
assert.deepEqual(run('preview','claude','../*'),[]);
assert.deepEqual(run('preview','codex',id(100)),[]);
assert.deepEqual(run('preview','unknown',id(1)),[]);
assert.equal(run('resume-candidates', 'codex', '', app, 'Named   thread\nacross lines | App')[0], id(1));
assert.deepEqual(run('resume-candidates','codex','',app,'Starting another conversation | App'),[], 'never substitute the newest thread in the directory');
assert.deepEqual(run('resume-candidates','codex','',app,''),[]);
assert.deepEqual(run('resume-candidates','codex','',api,'thread 2 | Api'),[id(2)],'a side chat with the same title does not obscure the CLI thread');
assert.deepEqual(run('resume-candidates', 'codex', '', "No such folder's path", ''), []);
assert.deepEqual(run('resume-candidates', 'claude', String(process.pid), '', ''), [id(20)]);
assert.deepEqual(run('resume-candidates', 'claude', '654321', '', ''), [], 'the file must name the same owner');
assert.equal(run('transcript-cwd', id(20)), app);
assert.deepEqual([...contents(codex), ...contents(claude)], before, 'neither store changes');

assert.deepEqual(index.sections.map(s => [s.name, s.folded]), [['工作', false], ['Later', true]], 'Codex section order and folds');
assert(!JSON.stringify(index).includes('not-exported'), 'the account key stays behind');
assert.deepEqual(index.projects.map(p => [p.name, p.folder, p.section]), [
  ['App', app, `codex-${SECTION}`], ['Api', api, `codex-${SECTION}`], ['side', side, null],
], 'projects in Codex order, through the symlink, the missing folder left out, Claude\'s own folder added');
assert.equal(index.links[join(home, 'alias')], work, 'the symlink is reported for folders seen later');

const by = Object.fromEntries(index.sessions.map(s => [s.id, s]));
assert.deepEqual(Object.keys(by).sort(), [1, 2, 3, 4, 20, 21, 22, 23, 24].map(id).sort(), 'exactly the sessions a person would resume');
assert.equal(by[id(1)].title, 'Named thread across lines', 'name first, one line');
assert.equal(by[id(1)].project, app);
assert.equal(by[id(1)].section, null);
assert.equal(by[id(1)].at, 1000);
assert.equal(by[id(1)].archived, false);
assert.equal(by[id(4)].archived, true, 'an archived thread comes across, marked');
assert.equal(by[id(20)].archived, false);
assert.equal(by[id(2)].title, 'thread 2', 'title when there is no name; a compressed rollout still counts');
assert.equal(by[id(2)].pinned, true);
assert.equal(by[id(2)].cliCreated,2);
assert.equal(by[id(1)].cliCreated,undefined);
assert.equal(by[id(3)].section, `codex-${LATER}`, 'a thread filed straight into a section');
assert.equal(by[id(3)].project, app, 'a subfolder belongs to the nearest project');
assert.equal(by[id(3)].cwd, nested, 'and resumes where it ran');
assert.equal(by[id(20)].title, 'Claude title', 'the newest title wins');
assert.equal(by[id(20)].kind, 'claude');
assert.equal(by[id(21)].title, 'prompt used as title');
assert.equal(by[id(21)].cwd, nested);
assert.equal(by[id(22)].title, 'Untitled session', 'markup is no title');
assert.equal(by[id(23)].title, 'AI title');
assert.equal(by[id(23)].project, side);
assert.equal(by[id(24)].project, null, 'home is no project');
assert.deepEqual(index.skipped, {
  'sub-agent': 5, 'side chat': 2, automation: 4, empty: 2, 'folder or file gone': 3, 'scratch folder': 2, 'project folder gone': 1,
}, 'everything left out is counted');
assert(!JSON.stringify(index).includes('secret message'), 'rollouts stay unread');

// Older Codex builds kept the same atom state outside the per-owner buckets.
const state = JSON.parse(readFileSync(join(codex, '.codex-global-state.json'), 'utf8'));
state['electron-persisted-atom-state'] = { 'sidebar-custom-sections-v3': state['electron-owner-atoms:owner-1']['sidebar-custom-sections-v3'] };
delete state['electron-owner-atoms:owner-1'];
writeFileSync(join(codex, '.codex-global-state.json'), JSON.stringify(state));
assert.deepEqual(run().sections.map(s => s.name), ['工作', 'Later'], 'the older atom-state location still reads');
const desktopState = join(codex,'.codex-global-state.json');
renameSync(desktopState, desktopState+'.backup');
assert(run().sessions.some(s=>s.id===id(1) && s.project===null),'a Codex CLI session does not require a desktop project');
renameSync(desktopState+'.backup', desktopState);

// lsof sees this machine's real Codex too, so only the fixtures' two are compared.
const open = run('running');
assert(open[id(20)].includes(process.pid), 'a live process counts');
assert(!open[id(21)], 'a dead one doesn\'t');

// Only the foreground process's open presence lock identifies the active AGY conversation.
const agy = join(home, '.gemini/antigravity-cli'), presence = join(agy, 'presence');
mkdirSync(presence, {recursive:true});
const db = join(agy, 'conversation_summaries.db');
execFileSync('python3', ['-I', '-c', `
import sqlite3,sys
b=sqlite3.connect(sys.argv[1])
b.execute("pragma journal_mode=wal")
b.execute("create table conversation_summaries(conversation_id text primary key,title text,preview text)")
b.executemany("insert into conversation_summaries values(?,?, 'not a title')",zip(sys.argv[2:],['优化  首页','Other title','']))
b.commit(); b.close()`, db, id(40), id(41), id(42)]);
const bin = join(home, 'bin');
mkdirSync(bin);
writeFileSync(join(bin,'lsof'), `#!/bin/sh
/bin/cat <<EOF
p${process.pid}
n${threads[2].rollout_path}
n${sideChat.rollout_path}
n${home}/another-store/rollout-2026-01-01T00-00-00-${id(1)}.jsonl
p123
n${threads[3].rollout_path}
n${agy}/brain/${id(41)}
n${presence}/${id(40)}.lock
p456
n${presence}/${id(41)}.lock
p7
n${presence}/${id(42)}.lock
p8
n${presence}/${id(40)}.lock
n${presence}/${id(41)}.lock
EOF
`, {mode:0o755});
env.PATH = bin + ':' + env.PATH;
for (const scan of [run('running'), run('resolve').running]) {
  assert(scan[id(3)]?.includes(process.pid), 'an open rollout belongs to the thread recorded for that path');
  assert(!scan[sideChat.id], 'a side chat cannot claim the same terminal as its parent');
  assert(Object.hasOwn(scan, id(4)), 'a thread without a recorded source still has an owner entry');
  assert(!scan[id(73)], 'a rollout filename can carry a different UUID');
  assert(!scan[id(1)], 'a similarly named rollout from a different store is not this conversation');
}
assert(execFileSync('lsof', ['-nP','-a','-p','123','-Fpn','+d',presence], {env,encoding:'utf8'}).includes(presence));
// Reproduce the sidecars that macOS can leave after a complete checkpoint.
writeFileSync(db+'-wal','');
writeFileSync(db+'-shm',Buffer.alloc(32768));
const agyBefore = contents(agy);
assert.deepEqual(run('agy-sessions','123','456','7','8'), {123:id(40),456:id(41),7:id(42)},
  'keep only unique locks, including untitled conversations');
assert.deepEqual(run('agy-sessions','456','123,7','-1'), {456:id(41)}, 'scope lookup to requested numeric PIDs');
assert.deepEqual(run('agy-sessions'), {}, 'an empty request must not inspect every process');
assert.deepEqual(run('agy-titles','123','456','7','8'), {123:'优化 首页',456:'Other title'});
assert.deepEqual(run('agy-titles','123'), {123:'优化 首页'},'no titles from unrelated processes');
assert.deepEqual(contents(agy), agyBefore, 'no changes to AGY files, including SQLite sidecars');
const conversations = join(agy,'conversations');
mkdirSync(conversations);
for (const n of [40,41,42]) writeFileSync(join(conversations,id(n)+'.db'),'binary, never read');
execFileSync('python3',['-I','-c',`
import json,sqlite3,sys,pathlib
db=sqlite3.connect(sys.argv[1])
for field in ['workspace_uris text','last_modified_time text','nesting_depth integer','parent_conversation_id text']:
    db.execute('alter table conversation_summaries add column '+field)
db.execute("update conversation_summaries set workspace_uris=?, last_modified_time='2026-01-01 00:00:01.2+00:00', nesting_depth=1",(json.dumps([pathlib.Path(sys.argv[2]).as_uri()]),))
db.execute("update conversation_summaries set nesting_depth=0 where conversation_id=?",(sys.argv[3],))
db.commit()`,db,app,id(40)]);
const agyIndexBefore = contents(agy);
const imported = run().sessions.filter(s=>s.kind==='agy');
assert.deepEqual(imported.map(s=>[s.title,s.project,s.id,s.at]),[['优化 首页',app,id(40),Date.UTC(2026,0,1,0,0,1)]]);
assert.deepEqual(run('preview','agy',id(40)),[{role:'preview',text:'not a title'}]);
assert.deepEqual(contents(agy),agyIndexBefore,'AGY index and preview are read only');
// A running agent can have a newer title in its WAL than in the main file.
execFileSync('python3', ['-I', '-c', `
import json,sqlite3,sys,subprocess
db=sqlite3.connect(sys.argv[1])
db.execute("update conversation_summaries set title='New title' where conversation_id=?", (sys.argv[3],))
db.commit()
result=subprocess.check_output([sys.executable,'-I',sys.argv[2],'agy-titles','123'])
assert json.loads(result)=={'123':'New title'}
db.close()`,db,script,id(40)],{env});
// Two Pi sessions in one folder. Only the live core record identifies which one is open.
env.PI_CODING_AGENT_DIR = join(home,'pi');
env.XDG_STATE_HOME = join(home,'state');
env.HC_SESSION = 'test';
const pi = join(env.PI_CODING_AGENT_DIR,'sessions','--app--'), core = join(env.XDG_STATE_HOME,'herdr-core','test');
mkdirSync(pi,{recursive:true});mkdirSync(core,{recursive:true});
const piFile = n => join(pi,'2026-12-01T11-00-00Z_'+id(n)+'.jsonl');
for (const n of [61,62,63]) writeFileSync(piFile(n),[
  {type:'session',id:id(n===63 ? 64:n),cwd:app},
  {type:'message',message:{role:'user',content:'Question '+n}},
  {type:'message',message:{role:'toolResult',content:'private tool output'}},
  {type:'user',message:{content:'not a Pi message'}},
  {type:'message',message:{role:'assistant',content:[{type:'thinking',thinking:'private'},{type:'text',text:'Ready'}]}},
  ...(n===61 ? [{type:'session_info',name:'Renamed Pi'}] : []),
].map(r=>JSON.stringify(r)).join('\n'));
const record = n => ({record:{owner:{pid:process.pid},argv:['/bin/pi','--session',id(n),'--no-extensions'],gone_since:null}});
const livePi = words => writeFileSync(join(core,'terminals.json'),JSON.stringify({terminals:{bad:{state:'live',status:{app:'pi'},resume:{words:{a:{}}}},t1:{
  state:'live',pid:process.pid,status:{app:'pi'},resume:{words,token:'never-export-this'},
}}}));
livePi({a:record(61)});
const piBefore = [...contents(pi),...contents(core)];
const piIndex = run();
assert.deepEqual(piIndex.sessions.filter(s=>s.kind==='pi').map(s=>[s.id,s.project,s.title]),
  [[id(61),app,'Renamed Pi'],[id(62),app,'Question 62']]);
assert.deepEqual(run('preview','pi',id(61)),[{role:'user',text:'Question 61'},{role:'assistant',text:'Ready'}]);
assert.deepEqual(run('preview','pi',id(63)),[],'a filename cannot override a different header id');
assert(piIndex.running[id(61)].includes(process.pid) && !piIndex.running[id(62)]);
assert(!JSON.stringify(piIndex).includes('never-export-this'));
assert.deepEqual([...contents(pi),...contents(core)],piBefore);
livePi({a:record(61),b:record(62)});
const ambiguous=run('running');
assert(!ambiguous[id(61)]&&!ambiguous[id(62)],'never guess between native session ids');
const stale=record(61);stale.record.gone_since=1;livePi({a:stale});
assert(!run('running')[id(61)],'a departed owner is not live');
const foreign=record(61);foreign.record.owner.pid=1;livePi({a:foreign});
assert(!run('running')[id(61)],'an unrelated process cannot claim the terminal');
const duplicate=join(pi,'copy_'+id(61)+'.jsonl');
writeFileSync(duplicate,readFileSync(piFile(61)));
assert(!run().sessions.some(s=>s.id===id(61)),'two different files with one ID are ambiguous');
console.log('Importer: sections, projects, sessions, exclusions, symlinks, live check and read-only passed.');
