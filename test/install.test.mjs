import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const installer = fileURLToPath(new URL('../install.py', import.meta.url));

function fixture(t) {
  const home = mkdtempSync(join(tmpdir(), 'codexy-install-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const config = join(home, 'xdg'), app = join(config, 'herdr-app'), codex = join(home, 'codex');
  mkdirSync(app, { recursive: true });
  const keys = join(app, 'keys.json');
  const write = v => writeFileSync(keys, JSON.stringify(v));
  const read = () => JSON.parse(readFileSync(keys, 'utf8'));
  const install = (...args) => spawnSync('python3', ['-I', installer, ...args], {
    env: { ...process.env, HOME: home, XDG_CONFIG_HOME: config, HERDR_APP_HOME: '', CODEX_HOME: codex }, encoding: 'utf8',
  });
  return { home, app, codex, keys, write, read, install };
}

test('installs the complete layout beside existing settings and is safe to repeat', t => {
  const { app, codex, write, read, install } = fixture(t);
  const keys = { global: { 'cmd-shift-s': 'my.action', 'cmd-t': 'tab.new' } };
  write(keys);
  for (let i = 0; i < 2; i++) {
    const result = install();
    assert.equal(result.status, 0, result.stderr);
  }
  const layout = JSON.parse(readFileSync(join(app, 'layouts/codexy-herdr.json'), 'utf8'));
  const bar = layout.children.find(n=>n.id==='sidebar');
  assert.equal(bar.min,138);
  assert.equal(bar.children[0].content.props.mode,'brand');
  const [strip, desk] = layout.children.find(n => n.id === 'work').children;
  assert.equal(strip.size.px,56);
  assert.deepEqual(strip.children[1].content,{mod:'codexy-projects',props:{mode:'section-tabs'}});
  assert.deepEqual(strip.children.map(n=>n.id), ['home-tab','tabs']);
  assert.deepEqual(desk.children.map(n=>n.id), ['work-body','home','pr-inbox','schedules-page']);
  assert.deepEqual(desk.children.at(-1).content,{mod:'codexy-schedules',props:{mode:'page'}});
  assert.equal(desk.active,'work-body');
  const panel = desk.children[0].children.find(block=>block.id==='panel');
  assert.equal(panel.children[0].children.find(b=>b.id==='files').content.mod,'codexy-files');
  for (const name of ['preview.py','external.svg','mod.json']) assert(existsSync(join(app,'mods','codexy-files',name)));
  const projects = join(app, 'mods', 'codexy-projects');
  for (const name of ['desk/home.js','desk/inbox.js','desk/inbox.py','importer.py','stores/tools.py','desk/tabs.js',
    'sidebar/view.js','dialogs/conversation.js','sessions/identity.mjs','sessions/links.mjs',
    'assets/home.svg','assets/link.svg','assets/copy.svg','assets/external.svg']) {
    assert(existsSync(join(projects,name)), name);
  }
  assert(!readdirSync(projects).some(name => /[.](?:png|d[.]ts)$|^jsconfig[.]json$/.test(name)));
  for (const name of ['codexy-projects', 'codexy-schedules', 'codexy-resume', 'codexy-files']) {
    assert.match(JSON.stringify(layout), new RegExp(name));
    assert(existsSync(join(app, 'mods', name, 'main.js')));
  }
  assert(existsSync(join(codex, 'skills/codexy-schedule/SKILL.md')));
  assert.deepEqual(read(), { ...keys, 'layout:codexy-herdr': {
    'cmd-shift-s': 'mod.open:codexy-schedules', 'cmd-alt-u': 'codexy-projects.activity', 'cmd-b': 'codexy-projects.sidebar',
    'cmd-w':'codexy-projects.close-tab', 'cmd-shift-w':'codexy-projects.close-pane',
    'cmd-shift-t':'codexy-projects.restore', 'cmd-shift-u':'codexy-projects.unread',
    'cmd-ctrl-[':'codexy-projects.back', 'cmd-ctrl-]':'codexy-projects.forward',
  } });
});

test('refuses a conflicting mod without changing keys or copying anything else', t => {
  const { app, codex, write, read, install } = fixture(t);
  const keys = { global: { 'cmd-t': 'tab.new' } };
  write(keys);
  mkdirSync(join(app, 'mods/codexy-resume'), { recursive: true });
  const result = install();
  assert.equal(result.status, 1);
  assert.match(result.stderr, /codexy-resume.*already exists/);
  assert(!existsSync(join(app, 'mods/codexy-schedules')));
  assert(!existsSync(codex));
  assert.deepEqual(read(), keys);
});

test('can install the full Herdr layout without the optional Codex skill', t => {
  const { app, codex, write, install } = fixture(t);
  write({});
  const result = install('--no-skill');
  assert.equal(result.status, 0, result.stderr);
  assert(existsSync(join(app, 'layouts/codexy-herdr.json')));
  assert(!existsSync(codex));
});

test('upgrades a published copy in place, backs up once and restores only its own writes', t => {
  const { app, codex, write, read, install } = fixture(t);
  const scope = 'layout:codexy-herdr';
  const keys = { global: { 'cmd-b':'other' }, [scope]: { 'cmd-k': 'my.action' } };
  write(keys);
  assert.equal(install('--no-skill').status, 0);
  const mod = join(app, 'mods', 'codexy-projects');
  const entry = join(mod, 'main.js');
  const extra = join(mod, 'private.txt');
  writeFileSync(entry,'old project code');
  writeFileSync(extra,'private');
  write(keys);
  assert.equal(install().status,1);
  const result = install('--upgrade');
  assert.equal(result.status, 0, result.stderr);
  const backup = join(app,'backups',readdirSync(join(app,'backups'))[0]);
  assert(result.stdout.includes(backup));
  assert.equal(read()[scope]['cmd-k'], 'my.action');
  assert.deepEqual(read().global,keys.global);
  assert.equal(read()[scope]['cmd-b'], 'codexy-projects.sidebar');
  const updated = readFileSync(entry);
  assert(!updated.equals(Buffer.from('old project code')));
  assert.equal(install('--upgrade').status,0);
  assert.equal(readdirSync(join(app,'backups')).length,1);
  writeFileSync(entry,'personal edit after upgrade');
  assert.equal(install('--rollback',backup).status,1);
  assert.equal(readFileSync(entry,'utf8'),'personal edit after upgrade');
  assert.equal(read()[scope]['cmd-b'], 'codexy-projects.sidebar');
  writeFileSync(entry,updated);
  for (let i=0; i<2; i++) {
    const rolled = install('--rollback',backup);
    assert.equal(rolled.status,0,rolled.stderr);
    assert.equal(readFileSync(extra,'utf8'),'private');
    assert.equal(readFileSync(entry,'utf8'),'old project code');
    assert.deepEqual(read(),keys);
    assert(!existsSync(join(codex,'skills/codexy-schedule')));
  }
});

test('an upgrade never rebinds a shortcut or adopts an unrelated directory', t => {
  const { app, write, read, install } = fixture(t);
  const keys = { 'layout:codexy-herdr': { 'cmd-b':'custom.action' } };
  write(keys);
  assert.equal(install('--upgrade').status,1);
  assert.deepEqual(read(),keys);
  write({});
  mkdirSync(join(app,'mods/codexy-resume'), {recursive:true});
  assert.equal(install('--upgrade').status,1);
  assert(!existsSync(join(app,'mods/codexy-schedules')));
  assert.deepEqual(read(),{});
});

test('refuses linked destinations and rolls back earlier writes if keys change mid-install', t => {
  const { home, app, codex, write, read, install } = fixture(t);
  write({});
  mkdirSync(join(app,'mods'));
  const external = join(home,'other');
  mkdirSync(external);
  const linked = join(app,'mods/codexy-schedules');
  symlinkSync(external,linked);
  assert.equal(install('--upgrade').status,1);
  assert.deepEqual(readdirSync(external),[]);
  rmSync(linked);
  const conflict = spawnSync('python3', ['-I','-c',`
import runpy, sys
m = runpy.run_path(sys.argv[1])
pending = m["installation"](False,False)
(m["APP"] / "keys.json").write_text('{"global": {"a":"changed"}}')
m["apply"](pending)
`,installer],{env:{...process.env, HOME:home, HERDR_APP_HOME:app, CODEX_HOME:codex},encoding:'utf8'});
  assert.equal(conflict.status,1);
  assert.match(conflict.stderr,/keys.json changed/);
  assert.deepEqual(read(),{global:{a:'changed'}});
  assert.deepEqual(readdirSync(join(app,'mods')),[]);
  assert(!existsSync(join(codex,'skills/codexy-schedule')));
  assert(!existsSync(join(app,'layouts/codexy-herdr.json')));
});

test('a fresh install contains the same mod files as the Gallery payload', t => {
  const { app, write, install } = fixture(t);
  write({});
  assert.equal(install().status,0);
  const src = fileURLToPath(new URL('../mods/',import.meta.url));
  const files = root => readdirSync(root,{recursive:true,withFileTypes:true})
    .filter(e => e.isFile() && !['gpui-kit.d.ts','jsconfig.json','.DS_Store'].includes(e.name) && !e.name.endsWith('.pyc'))
    .map(e => relative(root,join(e.parentPath,e.name))).sort();
  const dest = join(app,'mods');
  assert.deepEqual(files(dest), files(src));
  for (const path of files(src)) assert.deepEqual(readFileSync(join(dest,path)),readFileSync(join(src,path)),path);
});

test('upgrade checks the identity of an existing mod, layout and skill before replacing files',t=>{
  const {app, codex, write, read, install} = fixture(t);
  write({});
  assert.equal(install().status,0);
  const keys=read();
  for (const [file,text] of [
    [join(app,'mods/codexy-schedules/mod.json'),'{"title":"Another clock","place":"none"}'],
    [join(app,'layouts/codexy-herdr.json'),'{"id":"root","children":[]}'],
    [join(codex,'skills/codexy-schedule/SKILL.md'),'---\nname: another-tool\n---\n'],
  ]) {
    const original=readFileSync(file);
    writeFileSync(file,text);
    const result=install('--upgrade');
    assert.equal(result.status,1,file);
    assert.match(result.stderr,/not a Codexy installation/);
    assert.equal(readFileSync(file,'utf8'),text);
    assert.deepEqual(read(),keys);
    assert(!existsSync(join(app,'backups')));
    writeFileSync(file,original);
  }
});
