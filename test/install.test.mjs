import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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
  return { app, codex, keys, write, read, install };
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
  assert.deepEqual(desk.children.map(n=>n.id), ['work-body','home','pr-inbox']);
  assert.equal(desk.active,'work-body');
  const panel = desk.children[0].children.find(block=>block.id==='panel');
  assert.equal(panel.children[0].children.find(b=>b.id==='files').content.mod,'codexy-files');
  for (const name of ['preview.py','external.svg','mod.json']) assert(existsSync(join(app,'mods','codexy-files',name)));
  const projects = join(app, 'mods', 'codexy-projects');
  for (const name of ['home.js','inbox.js','inbox.py','importer.py','tool_feed.py','tabs.js',
    'activity.svg','home.svg','inbox.svg','more.svg','sort.svg','unarchive.svg']) {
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
