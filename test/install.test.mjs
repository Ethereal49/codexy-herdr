import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
  for (const name of ['codexy-projects', 'codexy-schedules', 'codexy-resume']) {
    assert.match(JSON.stringify(layout), new RegExp(name));
    assert(existsSync(join(app, 'mods', name, 'main.js')));
  }
  assert(existsSync(join(codex, 'skills/codexy-schedule/SKILL.md')));
  assert.deepEqual(read(), { ...keys, 'layout:codexy-herdr': { 'cmd-shift-s': 'mod.open:codexy-schedules' } });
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
