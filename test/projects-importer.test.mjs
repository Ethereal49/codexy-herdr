// The importer against fake Codex and Claude homes: what comes across, what stays out, and
// that neither store changes.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const script = join(dirname(fileURLToPath(import.meta.url)), '../mods/codexy-projects/importer.py');
// Not the system temp folder: sessions there count as scratch.
const home = realpathSync(mkdtempSync(join(homedir(), 'Library/Caches/herdr-importer-test-')));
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
const thread = (n, over = {}) => ({ id: id(n), rollout_path: rollout(n), cwd: app, name: null, title: `thread ${n}`, preview: 'hi', source: 'vscode', thread_source: 'user', archived: 0, is_pinned: 0, recency_at_ms: n * 1000, updated_at_ms: 1, ...over });
const threads = [
  thread(1, { name: 'Named   thread\nacross lines' }),
  thread(2, { cwd: api, rollout_path: rollout(2, true) }), // compressed in place
  thread(3, { cwd: nested, thread_source: 'agent_created_thread' }),
  thread(4, { archived: 1 }), thread(11, { archived: 1, thread_source: 'subagent' }), thread(5, { thread_source: 'subagent' }), thread(6, { thread_source: 'automation' }),
  thread(7, { preview: '' }), thread(8, { rollout_path: join(codex, 'missing.jsonl') }), thread(9, { cwd: join(work, 'gone') }),
  thread(10), // a spawned child, known only by its edge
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
writeFileSync(join(claude, 'sessions', 'dead.json'), JSON.stringify({ pid: 999999, sessionId: id(21) }));

const contents = root => readdirSync(root, { recursive: true }).sort().flatMap(f => {
  const p = join(root, String(f));
  return statSync(p).isFile() ? [[p, readFileSync(p)]] : [];
});
const before = [...contents(codex), ...contents(claude)];
const env = { ...process.env, HOME: home, CODEX_HOME: codex, CLAUDE_CONFIG_DIR: claude };
const run = (...args) => JSON.parse(execFileSync('python3', ['-I', script, ...args], { env, encoding: 'utf8' }));
const index = run();
assert.equal(run('resume-candidates', 'codex', '', app, 'Named   thread\nacross lines | App')[0], id(1));
assert.deepEqual(run('resume-candidates', 'codex', '', "No such folder's path", ''), []);
assert.deepEqual(run('resume-candidates', 'claude', String(process.pid), '', ''), [id(20)]);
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
  'sub-agent': 5, automation: 4, empty: 2, 'folder or file gone': 3, 'scratch folder': 2, 'project folder gone': 1,
}, 'everything left out is counted');
assert(!JSON.stringify(index).includes('secret message'), 'rollouts stay unread');

// Older Codex builds kept the same atom state outside the per-owner buckets.
const state = JSON.parse(readFileSync(join(codex, '.codex-global-state.json'), 'utf8'));
state['electron-persisted-atom-state'] = { 'sidebar-custom-sections-v3': state['electron-owner-atoms:owner-1']['sidebar-custom-sections-v3'] };
delete state['electron-owner-atoms:owner-1'];
writeFileSync(join(codex, '.codex-global-state.json'), JSON.stringify(state));
assert.deepEqual(run().sections.map(s => s.name), ['工作', 'Later'], 'the older atom-state location still reads');

// lsof sees this machine's real Codex too, so only the fixtures' two are compared.
const open = run('running');
assert(open[id(20)].includes(process.pid), 'a live process counts');
assert(!open[id(21)], 'a dead one doesn\'t');
console.log('Importer: sections, projects, sessions, exclusions, symlinks, live check and read-only passed.');
