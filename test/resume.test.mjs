import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

test('recovers a local replacement shell once, with normal permissions', async () => {
  const source = readFileSync(new URL('../mods/codexy-resume/main.js', import.meta.url), 'utf8')
    .replace(/^import .*;\n/gm, '').replace('export default class', 'class');
  const sent = [];
  const terms = ['t1', 't2', 't3', 'remote/t4'].map(address => ({
    address, state: 'live', pid: address === 't2' ? 41 : 42, foreground: { name: 'zsh' },
  }));
  const Resume = Function('View', 'terminals', 'hc', 'appHome', 'fs', source + '\nreturn AgentResume;')(
    class {}, () => terms, args => sent.push(args), () => '/app', { writeFile: async () => {} },
  );
  const resume = new Resume();
  const record = { kind: 'claude', pid: 41, sid: 'a0000000-0000-4000-8000-000000000001', cwd: "/project/owner's work" };
  resume.seen = Object.fromEntries(terms.map(({address}) => [address, record]));
  resume.seen.t3 = { ...record, sid: '-invalid' };
  await resume.tick();
  await resume.tick();
  assert.deepEqual(sent, [['send', 't1', `cd -- '/project/owner'\\''s work' && claude --resume ${record.sid}`]]);
});
