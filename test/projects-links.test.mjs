import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { workspace } from './projects-fixture.mjs';
import {
  isSessionId,
  normalizeSessionId,
  isSessionKind,
  isValidTargetId,
  sessionLink,
  tabLink,
  terminalLink,
  nativeSessionLink,
  linksForPast,
  linksForTab,
  encodeLinkCommand,
  decodeLinkCommand,
  parseHerdrUrl,
} from '../mods/codexy-projects/sessions/links.mjs';

const CODEX_ID = '11111111-2222-3333-4444-555555555555';
const CLAUDE_ID = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
const AGY_ID = '22222222-3333-4444-5555-666666666666';
const PI_ID = '33333333-4444-5555-6666-777777777777';
const DISPATCH_PY = fileURLToPath(new URL('../tools/herdr-url-handler/dispatch.py', import.meta.url));
const INSTALL_HANDLER_PY = fileURLToPath(new URL('../tools/herdr-url-handler/install_handler.py', import.meta.url));

test('links.mjs builds, encodes, decodes and strictly validates all link types', () => {
  assert.equal(isSessionId(CODEX_ID), true);
  assert.equal(isSessionId(CODEX_ID.toUpperCase()), true);
  assert.equal(normalizeSessionId(CODEX_ID.toUpperCase()), CODEX_ID);
  assert.equal(isSessionId('not-a-uuid'), false);
  assert.equal(isSessionKind('codex'), true);
  assert.equal(isSessionKind('claude'), true);
  assert.equal(isSessionKind('agy'), true);
  assert.equal(isSessionKind('pi'), true);
  assert.equal(isSessionKind('unknown'), false);

  // All 4 agent kinds: only codex has a native link.
  for (const [kind, id] of [['codex', CODEX_ID], ['claude', CLAUDE_ID], ['agy', AGY_ID], ['pi', PI_ID]]) {
    const past = linksForPast({ kind, id: id.toUpperCase() });
    assert.equal(past.herdr, `herdr://session/${kind}/${id}`);
    assert.equal(past.sessionId, id);
    if (kind === 'codex') {
      assert.deepEqual(past.native, {
        label: 'Copy Codex link',
        title: 'Codex link copied',
        url: `codex://threads/${id}`,
      });
    } else {
      assert.equal(past.native, null);
    }
    const parsed = parseHerdrUrl(`herdr://session/${kind}/${id.toUpperCase()}`);
    assert.deepEqual(parsed, { type: 'session', kind, id });
    const cmd = encodeLinkCommand(parsed);
    assert.equal(cmd, `open-session-${kind}-${id}`);
    assert.deepEqual(decodeLinkCommand(cmd), parsed);
  }

  assert.deepEqual(linksForPast({ kind: 'other', id: CODEX_ID }), { herdr: null, sessionId: null, native: null });
  assert.deepEqual(linksForPast({ kind: 'codex', id: 'bad' }), { herdr: null, sessionId: null, native: null });

  // Tab and terminal links (local and remote machine/id)
  for (const target of [
    { type: 'tab', id: 'tab_1.a-b' },
    { type: 'tab', id: 'mac2/tab-9' },
    { type: 'terminal', address: 't1' },
    { type: 'terminal', address: 'mac2/t9' },
  ]) {
    const url = target.type === 'tab' ? tabLink(target.id) : terminalLink(target.address);
    assert.equal(url, target.type === 'tab' ? `herdr://tab/${target.id}` : `herdr://terminal/${target.address}`);
    assert.deepEqual(parseHerdrUrl(url), target);
    const cmd = encodeLinkCommand(target);
    assert.match(cmd, /^[a-z0-9-]+$/);
    assert.deepEqual(decodeLinkCommand(cmd), target);
  }

  // Reject invalid targets, URLs and commands
  for (const badTarget of ['', '.', '..', 'a/..', '../a', 'a/b/c', 'a/', '/a', 'a b', 'a%20b', 'a?x=1', 'a#b', 'a:1', 'a@b', 'a'.repeat(129)]) {
    assert.equal(isValidTargetId(badTarget), false, badTarget);
    assert.equal(tabLink(badTarget), null, badTarget);
    assert.equal(terminalLink(badTarget), null, badTarget);
  }
  for (const badUrl of [
    '',
    'http://session/codex/' + CODEX_ID,
    'herdr://session/unknown/' + CODEX_ID,
    'herdr://session/codex/not-a-uuid',
    'herdr://session/codex/' + CODEX_ID + '/extra',
    'herdr://tab/..',
    'herdr://tab/a/..',
    'herdr://tab/a/b/c',
    'herdr://tab/foo?bar=1',
    'herdr://tab/foo#frag',
    'herdr://tab/foo%20bar',
    'herdr://user@tab/foo',
    'herdr://tab:80/foo',
    'herdr://tab/foo bar',
    'herdr://tab/foo\nbar',
    'herdr://tab/' + 'a'.repeat(250),
    'herdr://unknown/foo',
    'herdr://',
  ]) {
    assert.equal(parseHerdrUrl(badUrl), null, `expected reject: ${badUrl}`);
  }
  for (const badCmd of [
    '',
    'open-session-unknown-' + CODEX_ID,
    'open-session-claude-' + CLAUDE_ID.toUpperCase(),
    'open-session-codex-short',
    'open-tab-',
    'open-tab-abc', // odd length
    'open-tab-ABCDEF', // uppercase hex
    'open-tab-2e2e', // '..'
    'open-tab-612f622f63', // 'a/b/c'
    'open-tab-0a', // newline
    'open-terminal-20', // space
    'open-terminal-' + '61'.repeat(129), // >128 chars
  ]) {
    assert.equal(decodeLinkCommand(badCmd), null, `expected reject cmd: ${badCmd}`);
  }
  assert.equal(nativeSessionLink({ kind: 'claude', id: CLAUDE_ID }), null);
  assert.equal(sessionLink({ kind: 'other', id: CODEX_ID }), null);
});

test('linksForTab handles single-pane, multi-pane parent/child, missing tab.panes and remote rows', () => {
  const panes = [
    { tab: 'single', terminal: 't1', pane: 'p1', program: { key: 'codex', agent: true } },
    { tab: 'shell', terminal: 't2', pane: 'p2', program: { key: 'zsh', shell: true } },
    { tab: 'split', terminal: 't3', pane: 'p3', program: { key: 'pi', agent: true } },
    { tab: 'split', terminal: 't4', pane: 'p4', program: { key: 'codex', agent: true } },
    { tab: 'remote-tab', terminal: 'mac2/t9', pane: 'p9', program: { key: 'codex', agent: true } },
  ];
  const sessionOf = { t1: CODEX_ID, t3: PI_ID, t4: CODEX_ID };
  const sessionKinds = { t1: 'codex', t3: 'pi', t4: 'codex' };

  // Single-pane bound codex (without target.address, e.g. top tab bar)
  assert.deepEqual(
    linksForTab({ tab: { id: 'single' }, target: { id: 'single' }, panes, sessionOf, sessionKinds }),
    {
      herdr: `herdr://session/codex/${CODEX_ID}`,
      sessionId: CODEX_ID,
      native: { label: 'Copy Codex link', title: 'Codex link copied', url: `codex://threads/${CODEX_ID}` },
    },
  );
  // Plain shell single pane -> tab link, no sessionId, no native
  assert.deepEqual(
    linksForTab({ tab: { id: 'shell' }, target: { id: 'shell' }, panes, sessionOf, sessionKinds }),
    { herdr: 'herdr://tab/shell', sessionId: null, native: null },
  );
  // Multi-pane parent row (no target.address, even when tab.panes is omitted)
  assert.deepEqual(
    linksForTab({ tab: { id: 'split' }, target: { id: 'split' }, panes, sessionOf, sessionKinds }),
    { herdr: 'herdr://tab/split', sessionId: null, native: null },
  );
  // Multi-pane child row (with target.address)
  assert.deepEqual(
    linksForTab({ tab: { id: 'split' }, target: { id: 'split', address: 't3' }, panes, sessionOf, sessionKinds }),
    { herdr: `herdr://session/pi/${PI_ID}`, sessionId: PI_ID, native: null },
  );
  // Multi-pane unbound child row -> terminal link
  assert.deepEqual(
    linksForTab({ tab: { id: 'split' }, target: { id: 'split', address: 't5' }, panes, sessionOf, sessionKinds }),
    { herdr: 'herdr://terminal/t5', sessionId: null, native: null },
  );
  // Remote specific agent row -> terminal link
  assert.deepEqual(
    linksForTab({ tab: { id: 'remote-tab' }, target: { id: 'remote-tab', address: 'mac2/t9' }, panes, sessionOf, sessionKinds }),
    { herdr: 'herdr://terminal/mac2/t9', sessionId: null, native: null },
  );
  // Remote tab without address -> tab link
  assert.deepEqual(
    linksForTab({ tab: { id: 'remote-tab' }, target: { id: 'remote-tab' }, panes, sessionOf, sessionKinds }),
    { herdr: 'herdr://tab/remote-tab', sessionId: null, native: null },
  );
});

test('tab-menu and past-menu render copy actions, write to clipboard, notify and support keyboard Enter', () => {
  const { ui, cx, calls, state, sp, ps, fullList, screen, flat, byId, fired } = workspace();
  ui.list = fullList();
  // Add Claude and AGY tabs to test all 4 agent kinds in tab-menu
  sp[0].tabs.push(
    { id: 'tab-claude', named: false, index: 4, active: false, status: 'idle', changed_at: Date.now() },
    { id: 'tab-agy', named: false, index: 5, active: false, status: 'idle', changed_at: Date.now() },
    { id: 'tab-remote', named: false, index: 6, active: false, status: 'idle', changed_at: Date.now() },
  );
  ps.push(
    { tab: 'tab-claude', terminal: 't5', pane: 'p5', cwd: '/repo', title: 'Review', program: { name: 'Claude Code', key: 'claude-code', agent: true } },
    { tab: 'tab-agy', terminal: 't6', pane: 'p6', cwd: '/repo', title: 'Plan', program: { name: 'AGY', key: 'antigravity', agent: true } },
    { tab: 'tab-remote', terminal: 'mac2/t9', pane: 'p9', cwd: '/repo', title: 'Remote', program: { name: 'Codex', key: 'codex', agent: true } },
  );
  state.set('codexy-projects.sessions', { t1: CODEX_ID, t3: PI_ID, t4: CODEX_ID, t5: CLAUDE_ID, t6: AGY_ID });
  state.set('codexy-projects.sessionKinds', { t1: 'codex', t3: 'pi', t4: 'codex', t5: 'claude', t6: 'agy' });

  const openMenu = props => {
    calls.length = 0;
    ui.inputProps = { overlay: 'm', ...props };
    const menu = screen();
    const tree = menu.render(cx);
    return { menu, tree, nodes: flat(tree) };
  };

  // 1. Single-pane Codex tab-menu: all 3 copy items + exact icon assets
  {
    const { nodes } = openMenu({ mode: 'tab-menu', target: { id: 'tab', space: 'a', address: 't1' } });
    const copyLink = byId(nodes, 'copy-link');
    const copySid = byId(nodes, 'copy-session-id');
    const copyNative = byId(nodes, 'copy-native-link');
    assert(copyLink && copySid && copyNative);
    assert(flat(copyLink).some(n => n?.kind === 'mods/codexy-projects/assets/link.svg'));
    assert(flat(copySid).some(n => n?.kind === 'mods/codexy-projects/assets/copy.svg'));
    assert(flat(copyNative).some(n => n?.kind === 'mods/codexy-projects/assets/external.svg'));

    copyLink.attrs.on_click({}, cx);
    assert.deepEqual(fired('clipboard'), [['clipboard', `herdr://session/codex/${CODEX_ID}`]]);
    assert.deepEqual(fired('notify'), [['notify', { title: 'Session link copied' }]]);
    assert.deepEqual(fired('close'), [['close', 'm']]);

    calls.length = 0;
    copySid.attrs.on_click({}, cx);
    assert.deepEqual(fired('clipboard'), [['clipboard', CODEX_ID]]);
    assert.deepEqual(fired('notify'), [['notify', { title: 'Session ID copied' }]]);

    calls.length = 0;
    copyNative.attrs.on_click({}, cx);
    assert.deepEqual(fired('clipboard'), [['clipboard', `codex://threads/${CODEX_ID}`]]);
    assert.deepEqual(fired('notify'), [['notify', { title: 'Codex link copied' }]]);
  }

  // 2. Claude, AGY, Pi tab-menu: Copy link + Copy session ID, NO Copy Codex link
  for (const [tabId, address, kind, id] of [
    ['tab-claude', 't5', 'claude', CLAUDE_ID],
    ['tab-agy', 't6', 'agy', AGY_ID],
    ['split', 't3', 'pi', PI_ID],
  ]) {
    const { nodes } = openMenu({ mode: 'tab-menu', target: { id: tabId, space: 'a', address } });
    assert(byId(nodes, 'copy-link'));
    assert(byId(nodes, 'copy-session-id'));
    assert.equal(byId(nodes, 'copy-native-link'), undefined, `${kind} must not have native link`);
    byId(nodes, 'copy-link').attrs.on_click({}, cx);
    assert.deepEqual(fired('clipboard'), [['clipboard', `herdr://session/${kind}/${id}`]]);
  }

  // 3. Plain shell tab: Copy link -> herdr://tab/shell, no session ID, no native link
  {
    const { nodes } = openMenu({ mode: 'tab-menu', target: { id: 'shell', space: 'a' } });
    assert(byId(nodes, 'copy-link'));
    assert.equal(byId(nodes, 'copy-session-id'), undefined);
    assert.equal(byId(nodes, 'copy-native-link'), undefined);
    byId(nodes, 'copy-link').attrs.on_click({}, cx);
    assert.deepEqual(fired('clipboard'), [['clipboard', 'herdr://tab/shell']]);
  }

  // 4. Multi-pane parent row (no address): Copy link -> herdr://tab/split, no session ID, no native link
  {
    const { nodes } = openMenu({ mode: 'tab-menu', target: { id: 'split', space: 'a' } });
    assert(byId(nodes, 'copy-link'));
    assert.equal(byId(nodes, 'copy-session-id'), undefined);
    assert.equal(byId(nodes, 'copy-native-link'), undefined);
    byId(nodes, 'copy-link').attrs.on_click({}, cx);
    assert.deepEqual(fired('clipboard'), [['clipboard', 'herdr://tab/split']]);
  }

  // 5. Remote row with address: Copy link -> herdr://terminal/mac2/t9, no session ID, no native link
  {
    const { nodes } = openMenu({ mode: 'tab-menu', target: { id: 'tab-remote', space: 'a', address: 'mac2/t9' } });
    assert(byId(nodes, 'copy-link'));
    assert.equal(byId(nodes, 'copy-session-id'), undefined);
    assert.equal(byId(nodes, 'copy-native-link'), undefined);
    byId(nodes, 'copy-link').attrs.on_click({}, cx);
    assert.deepEqual(fired('clipboard'), [['clipboard', 'herdr://terminal/mac2/t9']]);
  }

  // 6. past-menu for all 4 agent kinds + keyboard navigation (Down -> Enter)
  for (const [kind, id] of [['codex', CODEX_ID], ['claude', CLAUDE_ID], ['agy', AGY_ID], ['pi', PI_ID]]) {
    const { tree, nodes } = openMenu({ mode: 'past-menu', id, kind, pinned: false });
    assert(byId(nodes, 'copy-link'));
    assert(byId(nodes, 'copy-session-id'));
    assert.equal(Boolean(byId(nodes, 'copy-native-link')), kind === 'codex');

    // Menu order: 0=preview, 1=mark, 2=pin, 3=copy-link, 4=copy-session-id, (5=copy-native-link)
    const onKeyDown = tree.attrs.on_key_down;
    for (let i = 0; i < 3; i++) onKeyDown({ key: 'down' }, cx);
    onKeyDown({ key: 'enter' }, cx);
    assert.deepEqual(fired('clipboard'), [['clipboard', `herdr://session/${kind}/${id}`]]);
    assert.deepEqual(fired('notify'), [['notify', { title: 'Session link copied' }]]);
  }
});

test('sidebar rows, activity rows, rail and top tab bar pass exact menu arguments', () => {
  const { ui, cx, calls, sp, ps, fullList, view, flat, byId, fired, SectionTabs } = workspace();
  ui.list = fullList();
  ui.terms = ps.map(p => ({ address: p.terminal, state: 'live', program: p.program }));
  view.sessions.index = {
    at: 1,
    running: {},
    links: {},
    projects: [{ folder: '/repo', name: 'Project A' }],
    sessions: [
      { id: CODEX_ID, kind: 'codex', title: 'Fix login', cwd: '/repo', project: '/repo', at: Date.now() - 1000 },
      { id: CLAUDE_ID, kind: 'claude', title: 'Past claude', cwd: '/repo', project: '/repo', at: Date.now() - 5000 },
    ],
  };
  view.sessions.here = { [CODEX_ID]: 't1' };
  view.sessions.sessionOf = { t1: CODEX_ID };

  // Full sidebar render: check multi-pane parent vs child, single-pane, and history row
  const nodes = flat(view.render(cx));

  // Multi-pane parent row must NOT pass address
  calls.length = 0;
  byId(nodes, 'session-split').attrs.on_right_down[1]({}, cx);
  assert.deepEqual(fired('overlay')[0][1].props, { mode: 'tab-menu', target: { id: 'split', space: 'a' } });

  // Multi-pane child agent row MUST pass its address
  calls.length = 0;
  byId(nodes, 'ag-t3').attrs.on_right_down[1]({}, cx);
  assert.deepEqual(fired('overlay')[0][1].props, { mode: 'tab-menu', target: { id: 'split', space: 'a', address: 't3' } });

  // Single-pane agent row MUST pass its address
  calls.length = 0;
  byId(nodes, 'ag-t1').attrs.on_right_down[1]({}, cx);
  assert.deepEqual(fired('overlay')[0][1].props, { mode: 'tab-menu', target: { id: 'tab', space: 'a', address: 't1' } });

  // Rail view right-click passes agent address
  ui.width = 138;
  const railNodes = flat(view.render(cx));
  calls.length = 0;
  byId(railNodes, 'rail-t3').attrs.on_right_down[1]({}, cx);
  assert.deepEqual(fired('overlay')[0][1].props, { mode: 'tab-menu', target: { id: 'split', space: 'a', address: 't3' } });
  ui.width = 360;

  // Top tab strip right-click opens tab-menu without forcing a single pane address on split tab
  const strip = new SectionTabs();
  const stripNodes = flat(strip.strip({ sections: [{ id: 'projects', name: 'Projects' }], membership: {}, folded: {}, folders: {} }, ps, null));
  assert(stripNodes.length > 0);
  SectionTabs.open('tab');
  SectionTabs.open('split');
  const shownStrip = flat(strip.strip({ sections: [{ id: 'projects', name: 'Projects' }], membership: {}, folded: {}, folders: {} }, ps, null));
  calls.length = 0;
  byId(shownStrip, 'tab-split').attrs.on_right_down[1]({}, cx);
  assert.deepEqual(fired('overlay')[0][1].props, { mode: 'tab-menu', target: { id: 'split', space: 'a' } });

  // History row passes kind to past-menu
  ui.list = [];
  const pastConfig = { sections: [{ id: 'projects', name: 'Projects' }], membership: {}, folded: {}, folders: { a: '/repo' }, picks: { projects: { '/repo': true }, sessions: { [CLAUDE_ID]: true } } };
  view.sessions.here = {};
  view.sessions.sessionOf = {};
  // Narrow rail: multi-pane tab with no reporting agents must NOT pass address
  ui.width = 138;
  const railNoAgentNodes = flat(view.render(cx));
  calls.length = 0;
  byId(railNoAgentNodes, 'rail-t3').attrs.on_right_down[1]({}, cx);
  assert.deepEqual(fired('overlay')[0][1].props, { mode: 'tab-menu', target: { id: 'split', space: 'a' } });
  ui.width = 360;
  // Render via sidebar with imported past session
  sp[0].tabs = [{ id: 'shell', named: true, name: 'Notes', index: 2, active: true, status: null, changed_at: Date.now() }];
  const ws2 = workspace();
  ws2.state.set('codexy-projects', pastConfig);
  ws2.view.sessions.index = view.sessions.index;
  const histNodes = ws2.flat(ws2.view.render(ws2.cx));
  ws2.calls.length = 0;
  ws2.byId(histNodes, `history-${CLAUDE_ID}`).attrs.on_right_down[1]({}, ws2.cx);
  assert.deepEqual(ws2.fired('overlay')[0][1].props, { mode: 'past-menu', id: CLAUDE_ID, kind: 'claude', pinned: false });

  // Activity rows: multi-pane non-agent tab must NOT pass pane.terminal
  const ws3 = workspace();
  ws3.ui.list = [];
  ws3.ps.push({ tab: 'shell', terminal: 't2b', pane: 'p2b', cwd: '/repo', title: '/repo', program: { name: 'zsh', key: 'zsh', shell: true } });
  ws3.state.set('codexy-projects', { sections: [{ id: 'projects', name: 'Projects' }], membership: {}, folded: {}, folders: {}, activity: true });
  const actNodes = ws3.flat(ws3.view.render(ws3.cx));
  ws3.calls.length = 0;
  ws3.byId(actNodes, 'activity-tab-shell').attrs.on_right_down[1]({}, ws3.cx);
  assert.deepEqual(ws3.fired('overlay')[0][1].props, { mode: 'tab-menu', target: { id: 'shell', space: 'a' } });
});

test('sidebar publishes sessionKinds without altering sessions shared state', () => {
  const { ui, cx, state, ps, fullList, view } = workspace();
  ui.list = fullList();
  ui.terms = [
    { address: 't1', state: 'live', pid: 10, created_ms: 1, foreground: { pid: 10, argv: ['codex'] } },
    { address: 't3', state: 'live', pid: 20, created_ms: 2, foreground: { pid: 20, argv: ['pi'] } },
    { address: 't4', state: 'live', pid: 30, created_ms: 3 },
  ];
  view.sessions.index = {
    at: 1,
    running: {},
    links: {},
    projects: [{ folder: '/repo', name: 'Project A' }],
    sessions: [{ id: CODEX_ID, kind: 'codex', title: 'Fix login', cwd: '/repo', project: '/repo', at: Date.now() }],
  };
  view.sessions.here = { [CODEX_ID]: 't1', [PI_ID]: 't3', [AGY_ID]: 't4' };
  view.sessions.sessionOf = { t1: CODEX_ID, t3: PI_ID, t4: AGY_ID };
  // Give t4 an antigravity pane program key so fallback #3 (agentKind) is exercised
  ps[3].program = { name: 'AGY', key: 'antigravity', agent: true };

  view.render(cx);
  // sessions stays address -> sessionId string
  assert.deepEqual(state.get('codexy-projects.sessions'), { t1: CODEX_ID, t3: PI_ID, t4: AGY_ID });
  // sessionKinds resolves via index -> terminalKind -> agentKind
  assert.deepEqual(state.get('codexy-projects.sessionKinds'), { t1: 'codex', t3: 'pi', t4: 'agy' });
});

test('sidebar nextCommand handles open-session, open-tab, open-terminal, refresh retry, mismatches and errors', async t => {
  const { ui, calls, state, sp, ps, env, projects, fired } = workspace();
  const pendingCommands = [];
  let commandWaiter = null;
  let closed = false;
  const sendCommand = cmd => {
    if (commandWaiter) {
      const { resolve } = commandWaiter;
      commandWaiter = null;
      resolve(cmd);
    } else {
      pendingCommands.push(cmd);
    }
  };
  t.after(() => {
    closed = true;
    if (commandWaiter) {
      const { reject } = commandWaiter;
      commandWaiter = null;
      reject(new Error('test finished'));
    }
  });
  let trackSpawns = false;
  const spawned = [];
  const customEnv = {
    ...env,
    nextCommand: () => {
      if (closed) return Promise.reject(new Error('test finished'));
      if (pendingCommands.length) return Promise.resolve(pendingCommands.shift());
      return new Promise((resolve, reject) => { commandWaiter = { resolve, reject }; });
    },
  };
  const customCx = {
    new: Cls => new Cls(),
    focus_handle: () => ({ focus() {} }),
    timer: { every() {}, after() {} },
    spawn: fn => {
      const task = Promise.resolve().then(() => fn(customCx)).catch(() => {});
      if (trackSpawns) spawned.push(task);
    },
    notify() {},
    stop_propagation() {},
    write_to_clipboard: text => calls.push(['clipboard', text]),
  };
  const flush = async () => {
    for (let i = 0; i < 6; i++) await Promise.resolve();
    while (spawned.length) {
      const batch = spawned.splice(0);
      await Promise.all(batch);
      for (let i = 0; i < 4; i++) await Promise.resolve();
    }
  };

  // Start with Home active and tab hidden from strip
  ui.layout = { id: 'root', children: [{ id: 'sidebar', size: { px: 360 } }, { id: 'work', children: [{ id: 'desk', active: 'home' }] }] };
  state.set('codexy-projects.sessionTabs', { open: [], closed: ['tab', 'shell'] });
  ui.terms = [
    { address: 't1', state: 'live', pid: 10, created_ms: 1, foreground: { pid: 10, argv: ['codex'] } },
    { address: 't-detached', state: 'live', pid: 99, created_ms: 2 },
    { address: 't-dead', state: 'exited', pid: 100, created_ms: 3 },
  ];
  // Add a project-home page tab that must be ignored by open-tab
  sp[0].tabs.push({ id: 'home-page', panes: 1, named: true, name: 'Project', index: 4, active: false });
  ps.push({ tab: 'home-page', terminal: null, pane: 'p-home', mod: 'codexy-projects' });

  const Sidebar = projects('sidebar/view.js', customEnv);
  const view = new Sidebar();
  // Suppress initial background refreshIndex during init by stubbing exec
  let resolveIndexPayload = { at: 2, running: {}, links: {}, projects: [{ folder: '/repo', name: 'Project A' }], sessions: [] };
  let slowResolve = null;
  ui.execStub = async (_cmd, args) => {
    if (args.includes('resolve')) {
      if (slowResolve) {
        const waiter = slowResolve;
        slowResolve = null;
        await waiter;
      }
      return { code: 0, stdout: JSON.stringify(resolveIndexPayload), stderr: '' };
    }
    return { code: 0, stdout: JSON.stringify({ at: 1, running: {}, links: {}, projects: [{ folder: '/repo', name: 'Project A' }], sessions: [] }), stderr: '' };
  };
  ui.hcStub = async () => ({ code: 1, stdout: '', stderr: '' });
  view.init({}, customCx);
  await flush();
  trackSpawns = true;

  // Seed live session and saved history session
  view.sessions.index = {
    at: 1,
    running: {},
    links: {},
    projects: [{ folder: '/repo', name: 'Project A' }],
    sessions: [
      { id: CODEX_ID, kind: 'codex', title: 'Live Codex', cwd: '/repo', project: '/repo', at: Date.now() },
      { id: CLAUDE_ID, kind: 'claude', title: 'Saved Claude', cwd: '/repo', project: '/repo', at: Date.now() },
    ],
  };
  view.sessions.here = { [CODEX_ID]: 't1' };
  view.sessions.sessionOf = { t1: CODEX_ID };

  // 1. open-session for live pane: focuses pane, restores hidden tab, leaves Home
  calls.length = 0;
  sendCommand(encodeLinkCommand({ type: 'session', kind: 'codex', id: CODEX_ID }));
  await flush();
  assert(state.get('codexy-projects.sessionTabs').open.includes('tab'));
  assert(calls.some(c => c[0] === 'layout.select' && c[1]?.child === 'work-body'));
  assert(calls.some(c => c[0] === 'pane.focus' && c[1]?.pane === 'p1'));

  // 2. open-session for saved history session: opens conversation resume dialog
  calls.length = 0;
  sendCommand(encodeLinkCommand({ type: 'session', kind: 'claude', id: CLAUDE_ID }));
  await flush();
  assert.equal(fired('overlay')[0][1].props.mode, 'conversation');
  assert.equal(fired('overlay')[0][1].props.session.id, CLAUDE_ID);

  // 3. Kind mismatch: rejects without focusing or resuming, shows error toast
  calls.length = 0;
  sendCommand(encodeLinkCommand({ type: 'session', kind: 'pi', id: CODEX_ID }));
  await flush();
  assert.equal(calls.some(c => c[0] === 'pane.focus'), false);
  assert.equal(fired('overlay').length, 0);
  assert.equal(fired('notify')[0][1].level, 'error');

  // 4. Cache miss -> refreshes once via readIndex('resolve') and resumes newly found session
  calls.length = 0;
  resolveIndexPayload = {
    at: 2,
    running: {},
    links: {},
    projects: [{ folder: '/repo', name: 'Project A' }],
    sessions: [
      ...view.sessions.index.sessions,
      { id: AGY_ID, kind: 'agy', title: 'Fresh AGY', cwd: '/repo', project: '/repo', at: Date.now() },
    ],
  };
  sendCommand(encodeLinkCommand({ type: 'session', kind: 'agy', id: AGY_ID }));
  await flush();
  assert.equal(fired('overlay')[0][1].props.mode, 'conversation');
  assert.equal(fired('overlay')[0][1].props.session.id, AGY_ID);

  // 4b. Concurrent race: superseded slow cache-miss refresh must not fire stale toast/overlay
  calls.length = 0;
  let releaseSlow;
  slowResolve = new Promise(resolve => { releaseSlow = resolve; });
  sendCommand(encodeLinkCommand({ type: 'session', kind: 'pi', id: PI_ID }));
  for (let i = 0; i < 6; i++) await Promise.resolve();
  sendCommand(encodeLinkCommand({ type: 'tab', id: 'shell' }));
  for (let i = 0; i < 6; i++) await Promise.resolve();
  releaseSlow();
  await flush();
  assert(calls.some(c => c[0] === 'tab.select' && c[1]?.id === 'shell'));
  assert.equal(fired('notify').length, 0);
  assert.equal(fired('overlay').length, 0);

  // 5. Still missing after refresh -> error toast
  calls.length = 0;
  sendCommand(encodeLinkCommand({ type: 'session', kind: 'pi', id: PI_ID }));
  await flush();
  assert.equal(fired('overlay').length, 0);
  assert.equal(fired('notify')[0][1].level, 'error');

  // 6. open-tab selects tab, restores hidden tab and leaves Home
  calls.length = 0;
  sendCommand(encodeLinkCommand({ type: 'tab', id: 'shell' }));
  await flush();
  assert(state.get('codexy-projects.sessionTabs').open.includes('shell'));
  assert(calls.some(c => c[0] === 'layout.select' && c[1]?.child === 'work-body'));
  assert(calls.some(c => c[0] === 'tab.select' && c[1]?.id === 'shell'));

  // 7. open-tab ignores project-home page and notifies error
  calls.length = 0;
  sendCommand(encodeLinkCommand({ type: 'tab', id: 'home-page' }));
  await flush();
  assert.equal(calls.some(c => c[0] === 'tab.select'), false);
  assert.equal(fired('notify')[0][1].level, 'error');

  // 8. open-terminal focuses pane when present, peeks detached live terminal, errors on exited/missing
  calls.length = 0;
  sendCommand(encodeLinkCommand({ type: 'terminal', address: 't3' }));
  await flush();
  assert(calls.some(c => c[0] === 'pane.focus' && c[1]?.pane === 'p3'));

  calls.length = 0;
  sendCommand(encodeLinkCommand({ type: 'terminal', address: 't-detached' }));
  await flush();
  assert(calls.some(c => c[0] === 'terminal.peek' && c[1]?.terminal === 't-detached'));

  calls.length = 0;
  sendCommand(encodeLinkCommand({ type: 'terminal', address: 't-dead' }));
  await flush();
  assert.equal(calls.some(c => c[0] === 'terminal.peek'), false);
  assert.equal(fired('notify')[0][1].level, 'error');

  // 9. Invalid open-* command is silently ignored
  calls.length = 0;
  sendCommand('open-tab-2e2e');
  await flush();
  assert.deepEqual(calls, []);

  // 10. Live pane exists without index entry, but live pane kind mismatches target kind
  calls.length = 0;
  const ORPHAN_ID = '44444444-5555-6666-7777-888888888888';
  view.sessions.here[ORPHAN_ID] = 't1';
  sendCommand(encodeLinkCommand({ type: 'session', kind: 'claude', id: ORPHAN_ID }));
  await flush();
  assert.equal(calls.some(c => c[0] === 'pane.focus'), false);
  assert.equal(fired('overlay').length, 0);
  assert.equal(fired('notify')[0][1].level, 'error');
  assert.match(fired('notify')[0][1].body, /different agent type/);
  delete view.sessions.here[ORPHAN_ID];

  // 11. readIndex('resolve') throws -> dedicated lookup error toast instead of Session not found
  calls.length = 0;
  const prevExec = ui.execStub;
  ui.execStub = async (_cmd, args) => {
    if (args.includes('resolve')) throw new Error('importer crashed');
    return prevExec(_cmd, args);
  };
  sendCommand(encodeLinkCommand({ type: 'session', kind: 'pi', id: PI_ID }));
  await flush();
  ui.execStub = prevExec;
  assert.equal(fired('overlay').length, 0);
  assert.deepEqual(fired('notify')[0][1], {
    title: 'Could not open session link',
    body: 'Could not check local sessions. Try again.',
    level: 'error',
  });
});

test('tab-menu multi-pane parent row marks bound non-first pane session unread while keeping tab link', () => {
  const { ui, cx, calls, state, sp, ps, screen, flat, byId, fired } = workspace();
  sp[0].tabs.push({ id: 'multi-mark', named: true, name: 'Split Shell+Agent', index: 4, active: false, status: null, changed_at: Date.now() });
  ps.push(
    { tab: 'multi-mark', terminal: 't-shell-first', pane: 'p-sf', cwd: '/repo', title: '/repo', program: { name: 'zsh', key: 'zsh', shell: true } },
    { tab: 'multi-mark', terminal: 't-bound-second', pane: 'p-bs', cwd: '/repo', title: 'Fix', program: { name: 'Codex', key: 'codex', agent: true } },
  );
  state.set('codexy-projects.sessions', { 't-bound-second': CODEX_ID });
  state.set('codexy-projects.sessionKinds', { 't-bound-second': 'codex' });
  ui.inputProps = { overlay: 'm', mode: 'tab-menu', target: { id: 'multi-mark', space: 'a' } };
  const menu = screen();
  const nodes = flat(menu.render(cx));

  // Copy link must stay herdr://tab/multi-mark (not session link)
  byId(nodes, 'copy-link').attrs.on_click({}, cx);
  assert.deepEqual(fired('clipboard'), [['clipboard', 'herdr://tab/multi-mark']]);
  assert.equal(byId(nodes, 'copy-session-id'), undefined);
  assert.equal(byId(nodes, 'copy-native-link'), undefined);

  // Mark as unread must target CODEX_ID (matching rows.js / tree.mjs), not t-shell-first
  calls.length = 0;
  byId(nodes, 'mark-session').attrs.on_click({}, cx);
  assert.equal(state.get('codexy-projects').unread?.[CODEX_ID], true);
  assert.equal(state.get('codexy-projects').unread?.['t-shell-first'], undefined);
});

test('openLink waits for local layout readiness and initial readRunning before resuming on cold start', async () => {
  const { ui, calls, state, sp, ps, env, projects, fired } = workspace();
  let layoutState = 'loading';
  let readySp = [];
  let readyPs = [];
  let readyTerms = [];
  let sleepCalls = 0;
  const spawned = [];
  const customEnv = {
    ...env,
    machines: () => [{ name: null, layout: layoutState }],
    spaces: () => readySp,
    panes: () => readyPs,
    terminals: () => readyTerms,
  };
  const customCx = {
    new: Cls => new Cls(),
    focus_handle: () => ({ focus() {} }),
    timer: { every() {}, after() {} },
    spawn: fn => { spawned.push(Promise.resolve().then(() => fn(customCx))); },
    sleep: async () => {
      sleepCalls++;
      if (sleepCalls >= 2) {
        layoutState = 'ready';
        readySp = sp;
        readyPs = ps;
        readyTerms = [{ address: 't1', state: 'live', pid: 10, created_ms: 1, foreground: { pid: 10, argv: ['codex'] } }];
      }
    },
    notify() {},
    stop_propagation() {},
    write_to_clipboard: text => calls.push(['clipboard', text]),
  };
  const flush = async () => {
    while (spawned.length) {
      await Promise.all(spawned.splice(0));
      for (let i = 0; i < 4; i++) await Promise.resolve();
    }
  };

  let resolvePayload = {
    at: 2,
    running: { [CODEX_ID]: [10] },
    links: {},
    projects: [{ folder: '/repo', name: 'Project A' }],
    sessions: [
      { id: CODEX_ID, kind: 'codex', title: 'Live Codex', cwd: '/repo', project: '/repo', at: Date.now() },
      { id: CLAUDE_ID, kind: 'claude', title: 'Saved Claude', cwd: '/repo', project: '/repo', at: Date.now() },
    ],
  };
  ui.execStub = async () => ({ code: 0, stdout: JSON.stringify(resolvePayload), stderr: '' });
  ui.hcStub = async args => {
    if (args[0] === 'get' && args[1] === 't1') {
      return { code: 0, stdout: JSON.stringify({ address: 't1', pid: 10, created_ms: 1, foreground: { pid: 10, argv: ['codex'] } }), stderr: '' };
    }
    return { code: 1, stdout: '', stderr: '' };
  };

  const Sidebar = projects('sidebar/view.js', customEnv);
  const view = new Sidebar();
  // Construct minimal state without running initial refreshIndex to simulate cold start
  view.sessions = new (projects('sessions/index.js', customEnv))(() => view.ordered(), {
    ...customCx,
    spawn() {},
  });
  view.sessions.index = {
    at: 1,
    running: {},
    links: {},
    projects: [{ folder: '/repo', name: 'Project A' }],
    sessions: resolvePayload.sessions,
  };
  view.sessions.here = {};
  view.sessions.sessionOf = {};
  view.sessions.checkedSessions = undefined;
  state.set('codexy-projects.resuming', {});
  view.resumeSeq = 0;

  // 1. open-tab waits until layout becomes ready
  calls.length = 0;
  sleepCalls = 0;
  layoutState = 'loading';
  readySp = [];
  readyPs = [];
  readyTerms = [];
  view.openLink({ type: 'tab', id: 'shell' }, customCx);
  assert.equal(calls.some(c => c[0] === 'tab.select'), false, 'must wait while layout is loading');
  await flush();
  assert(sleepCalls >= 2);
  assert(calls.some(c => c[0] === 'tab.select' && c[1]?.id === 'shell'));

  // 2. open-terminal waits until layout becomes ready
  calls.length = 0;
  sleepCalls = 0;
  layoutState = 'loading';
  readySp = [];
  readyPs = [];
  readyTerms = [];
  view.openLink({ type: 'terminal', address: 't1' }, customCx);
  assert.equal(calls.some(c => c[0] === 'pane.focus'), false, 'must wait while layout is loading');
  await flush();
  assert(sleepCalls >= 2);
  assert(calls.some(c => c[0] === 'pane.focus' && c[1]?.pane === 'p1'));

  // 3. open-session while layout is loading & checkedSessions is undefined: waits, refreshes, focuses live pane instead of resuming
  calls.length = 0;
  sleepCalls = 0;
  layoutState = 'loading';
  readySp = [];
  readyPs = [];
  readyTerms = [];
  view.sessions.checkedSessions = undefined;
  view.sessions.here = {};
  view.sessions.sessionOf = {};
  view.openLink({ type: 'session', kind: 'codex', id: CODEX_ID }, customCx);
  assert.equal(fired('overlay').length, 0, 'must not open resume dialog before layout is ready');
  await flush();
  assert.equal(fired('overlay').length, 0, 'must focus live pane instead of opening resume dialog');
  assert(calls.some(c => c[0] === 'pane.focus' && c[1]?.pane === 'p1'));

  // 4. Layout already ready, but checkedSessions still undefined + cached index has exact session: must refresh and focus live pane, not resume
  calls.length = 0;
  view.sessions.checkedSessions = undefined;
  view.sessions.here = {};
  view.sessions.sessionOf = {};
  view.openLink({ type: 'session', kind: 'codex', id: CODEX_ID }, customCx);
  assert.equal(fired('overlay').length, 0, 'must not sync-resume before first readRunning');
  await flush();
  assert.equal(fired('overlay').length, 0);
  assert(calls.some(c => c[0] === 'pane.focus' && c[1]?.pane === 'p1'));

  // 5. Remote tab and terminal links wait while local is ready but remote machine is still loading
  let remoteState = 'loading';
  let remoteSpaces = sp;
  let remotePanes = ps;
  let remoteSleepCalls = 0;
  const remoteEnv = {
    ...env,
    machines: () => [{ name: null, layout: 'ready' }, { name: 'mac2', layout: remoteState }],
    spaces: () => remoteSpaces,
    panes: () => remotePanes,
    terminals: () => [],
  };
  const remoteCx = {
    ...customCx,
    spawn: fn => { spawned.push(Promise.resolve().then(() => fn(remoteCx))); },
    sleep: async () => {
      remoteSleepCalls++;
      if (remoteSleepCalls >= 2) {
        remoteState = 'ready';
        remoteSpaces = [...sp, { id: 'mac2/s1', name: 'Remote', machine: 'mac2', folder: '/r', active: false, tabs: [{ id: 'mac2/tab-r1', named: true, name: 'Remote Tab', index: 1, active: true, changed_at: Date.now() }] }];
        remotePanes = [...ps, { tab: 'mac2/tab-r1', terminal: 'mac2/t-r1', pane: 'mac2/p-r1', cwd: '/r', title: 'Remote' }];
      }
    },
  };
  const RemoteSidebar = projects('sidebar/view.js', remoteEnv);
  const remoteView = new RemoteSidebar();
  remoteView.sessions = { here: {}, sessionOf: {}, index: null };
  calls.length = 0;
  remoteView.openLink({ type: 'tab', id: 'mac2/tab-r1' }, remoteCx);
  assert.equal(calls.some(c => c[0] === 'tab.select'), false, 'must wait for mac2 layout');
  await flush();
  assert(remoteSleepCalls >= 2);
  assert(calls.some(c => c[0] === 'tab.select' && c[1]?.id === 'mac2/tab-r1'));

  calls.length = 0;
  remoteState = 'loading';
  remoteSpaces = sp;
  remotePanes = ps;
  remoteSleepCalls = 0;
  remoteView.openLink({ type: 'terminal', address: 'mac2/t-r1' }, remoteCx);
  assert.equal(calls.some(c => c[0] === 'pane.focus'), false, 'must wait for mac2 layout');
  await flush();
  assert(remoteSleepCalls >= 2);
  assert(calls.some(c => c[0] === 'pane.focus' && c[1]?.pane === 'mac2/p-r1'));
});

test('open-session deduplicates concurrent resume dialogs, cleans up on close, and focuses managed live terminal', () => {
  const { ui, cx, calls, state, sp, ps, Main, flat, byId, fired, view } = workspace();
  view.sessions.index = {
    at: 1,
    running: {},
    links: {},
    projects: [{ folder: '/repo', name: 'Project A' }],
    sessions: [
      { id: CLAUDE_ID, kind: 'claude', title: 'Saved Claude', cwd: '/repo', project: '/repo', at: Date.now() },
    ],
  };
  view.sessions.here = {};
  view.sessions.sessionOf = {};
  view.sessions.checkedSessions = new Map();

  // 1. Triggering open-session twice rapidly opens only one Conversation dialog
  calls.length = 0;
  view.openLink({ type: 'session', kind: 'claude', id: CLAUDE_ID }, cx);
  view.openLink({ type: 'session', kind: 'claude', id: CLAUDE_ID }, cx);
  assert.equal(fired('overlay').length, 1);
  const firstProps = fired('overlay')[0][1].props;
  assert.equal(firstProps.mode, 'conversation');
  assert(firstProps.resumeToken);
  assert.equal(state.get('codexy-projects.resuming')[`claude:${CLAUDE_ID}`].connecting, true);

  // 2. Closing the Conversation via Main.close() clears resuming entry so reopening works
  ui.inputProps = { ...firstProps, overlay: 'ov-1' };
  const host = new Main();
  host.init({}, cx);
  host.close(cx);
  assert.equal(state.get('codexy-projects.resuming')[`claude:${CLAUDE_ID}`], undefined);

  calls.length = 0;
  view.openLink({ type: 'session', kind: 'claude', id: CLAUDE_ID }, cx);
  assert.equal(fired('overlay').length, 1);
  const secondProps = fired('overlay')[0][1].props;

  // 3. Clicking close-chat also clears resuming entry
  ui.inputProps = { ...secondProps, overlay: 'ov-2' };
  const host2 = new Main();
  host2.init({}, cx);
  const chatNodes = flat(host2.render(cx));
  byId(chatNodes, 'close-chat').attrs.on_click({}, cx);
  assert.equal(state.get('codexy-projects.resuming')[`claude:${CLAUDE_ID}`], undefined);

  // 4. Managed live terminal attached to a pane: focuses directly and closes idle non-connecting resume overlay
  const compact = CLAUDE_ID.replaceAll('-', '');
  sp[0].tabs.push({ id: 'tb' + compact, named: true, name: 'Saved Claude', index: 5, active: false, status: null, changed_at: Date.now() });
  ps.push({ tab: 'tb' + compact, terminal: 't-managed', pane: 'p-managed', cwd: '/repo', title: 'Saved Claude', program: { name: 'Claude Code', key: 'claude-code', agent: true } });
  ui.terms = [{
    address: 't-managed',
    state: 'live',
    name: compact,
    labels: { 'codexy-projects': CLAUDE_ID },
    argv: ['claude', '--resume', CLAUDE_ID],
  }];
  // 4a. Unsent draft in Conversation dialog must NOT be closed or lose focus when link is re-opened
  state.set('codexy-projects.resuming', {
    [`claude:${CLAUDE_ID}`]: { token: 'draft-tok', overlay: 'ov-draft', connecting: false, busy: false, at: Date.now() },
  });
  ui.inputProps = { mode: 'conversation', session: view.sessions.index.sessions[0], spec: { commands: [] }, resumeToken: 'draft-tok', overlay: 'ov-draft' };
  const draftHost = new Main();
  draftHost.init({}, cx);
  ui.inputValue = 'unsent draft';
  draftHost.page.connecting = false;
  draftHost.page.syncResuming();
  assert.equal(state.get('codexy-projects.resuming')[`claude:${CLAUDE_ID}`].busy, true);
  calls.length = 0;
  view.openLink({ type: 'session', kind: 'claude', id: CLAUDE_ID }, cx);
  assert.equal(fired('overlay').length, 0);
  assert.equal(calls.some(c => c[0] === 'close'), false, 'must not close dialog with unsent draft');
  assert.equal(calls.some(c => c[0] === 'pane.focus'), false, 'must keep draft dialog focused');
  assert.equal(state.get('codexy-projects.resuming')[`claude:${CLAUDE_ID}`].overlay, 'ov-draft');

  // 4b. Idle dialog (no draft, not connecting): closes overlay and focuses managed live pane
  ui.inputValue = '';
  draftHost.page.syncResuming();
  assert.equal(state.get('codexy-projects.resuming')[`claude:${CLAUDE_ID}`].busy, false);
  calls.length = 0;
  view.openLink({ type: 'session', kind: 'claude', id: CLAUDE_ID }, cx);
  assert.equal(fired('overlay').length, 0);
  assert(calls.some(c => c[0] === 'close' && c[1] === 'ov-draft'));
  assert(calls.some(c => c[0] === 'pane.focus' && c[1]?.pane === 'p-managed'));
  assert.equal(state.get('codexy-projects.resuming')[`claude:${CLAUDE_ID}`], undefined);

  // 5. Switched terminal (launched for A, now checked and bound to B): opening A resumes A instead of focusing B
  view.sessions.here = { [CODEX_ID]: 't-managed' };
  view.sessions.sessionOf = { 't-managed': CODEX_ID };
  view.sessions.checkedSessions = new Map([['t-managed', { pid: 10, created: 1, fg: 10 }]]);
  calls.length = 0;
  view.openLink({ type: 'session', kind: 'claude', id: CLAUDE_ID }, cx);
  assert.equal(calls.some(c => c[0] === 'pane.focus'), false, 'must not focus terminal switched to another session');
  assert.equal(fired('overlay').length, 1);
  assert.equal(fired('overlay')[0][1].props.session.id, CLAUDE_ID);
});

test('dispatch.py discovers active mod dynamically, supports fallback, retries cold start and blocks invalid URLs', t => {
  const dir = mkdtempSync(join(tmpdir(), 'herdr-dispatch-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const appHome = join(dir, 'herdr-app');
  mkdirSync(join(appHome, 'layouts'), { recursive: true });
  mkdirSync(join(appHome, 'mods', 'projects-sidebar-agents', 'sessions'), { recursive: true });
  mkdirSync(join(appHome, 'mods', 'codexy-projects', 'sessions'), { recursive: true });
  writeFileSync(join(appHome, 'mods', 'projects-sidebar-agents', 'sessions', 'links.mjs'), 'export {};\n');
  writeFileSync(join(appHome, 'mods', 'codexy-projects', 'sessions', 'links.mjs'), 'export {};\n');

  writeFileSync(join(appHome, 'layouts', 'projects.json'), JSON.stringify({
    id: 'root',
    children: [
      { id: 'brand', content: { mod: 'projects-sidebar-agents', props: { mode: 'brand' } } },
      { id: 'sidebar', content: { mod: 'projects-sidebar-agents' } },
    ],
  }));
  writeFileSync(join(appHome, 'layouts', 'codexy-herdr.json'), JSON.stringify({
    id: 'root',
    children: [
      { id: 'sidebar', content: { mod: 'codexy-projects' } },
      { id: 'tabs', content: { mod: 'codexy-projects', props: { mode: 'section-tabs' } } },
    ],
  }));
  writeFileSync(join(appHome, 'layouts', 'main.json'), JSON.stringify({
    id: 'root',
    children: [{ id: 'tabs', content: { mod: 'tabs' } }],
  }));

  const logFile = join(dir, 'calls.jsonl');
  const stateFile = join(dir, 'state.json');
  const fakeBin = join(dir, 'fake-herdr-app');
  writeFileSync(fakeBin, `#!/usr/bin/env python3
import json, os, sys
log_path = os.environ["FAKE_LOG"]
state_path = os.environ["FAKE_STATE"]
state = json.loads(open(state_path).read())
with open(log_path, "a") as fh:
    fh.write(json.dumps(sys.argv[1:]) + "\\n")
args = sys.argv[1:]
if not args:
    state["started"] = True
    open(state_path, "w").write(json.dumps(state))
    sys.exit(0)
if args[0] == "status":
    if not state.get("started", True):
        sys.exit(1)
    print(json.dumps({"layout": state["layout"]}))
    sys.exit(0)
if args[0] == "do":
    fails = state.get("unknown_fails", 0)
    if fails > 0:
        state["unknown_fails"] = fails - 1
        open(state_path, "w").write(json.dumps(state))
        sys.stderr.write("error: unknown command\\n")
        sys.exit(1)
    do_fails = state.get("do_fails", 0)
    if do_fails > 0:
        state["do_fails"] = do_fails - 1
        open(state_path, "w").write(json.dumps(state))
        sys.stderr.write("error: target not ready\\n")
        sys.exit(1)
    print(json.dumps({"ok": True}))
    sys.exit(0)
sys.exit(1)
`);
  chmodSync(fakeBin, 0o755);

  const runDispatch = (url, stateObj) => {
    writeFileSync(logFile, '');
    writeFileSync(stateFile, JSON.stringify(stateObj));
    const res = spawnSync('python3', ['-I', DISPATCH_PY, '--no-activate', '--', url], {
      env: {
        ...process.env,
        HERDR_APP_BIN: fakeBin,
        HERDR_APP_HOME: appHome,
        FAKE_LOG: logFile,
        FAKE_STATE: stateFile,
      },
      encoding: 'utf8',
    });
    const log = readFileSync(logFile, 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
    return { res, log };
  };

  // 1. projects layout -> dynamically discovers projects-sidebar-agents
  {
    const { res, log } = runDispatch(`herdr://session/codex/${CODEX_ID}`, { layout: 'projects', started: true });
    assert.equal(res.status, 0, res.stderr);
    assert.deepEqual(log.at(-1), ['do', `projects-sidebar-agents.open-session-codex-${CODEX_ID}`]);
  }

  // 2. codexy-herdr layout -> dynamically discovers codexy-projects
  {
    const { res, log } = runDispatch('herdr://tab/mac2/tab-1', { layout: 'codexy-herdr', started: true });
    assert.equal(res.status, 0, res.stderr);
    assert.deepEqual(log.at(-1), ['do', `codexy-projects.${encodeLinkCommand({ type: 'tab', id: 'mac2/tab-1' })}`]);
  }

  // 3. main layout fallback: tab -> JSON arg (including leading '-'), terminal -> JSON arg, session -> clear error
  {
    const { res, log } = runDispatch('herdr://tab/-dash-tab', { layout: 'main', started: true });
    assert.equal(res.status, 0, res.stderr);
    const last = log.at(-1);
    assert.deepEqual(last.slice(0, 2), ['do', 'tab.select']);
    assert.deepEqual(JSON.parse(last[2]), { id: '-dash-tab' });
  }
  {
    const { res, log } = runDispatch('herdr://terminal/mac2/t9', { layout: 'main', started: true });
    assert.equal(res.status, 0, res.stderr);
    const last = log.at(-1);
    assert.deepEqual(last.slice(0, 2), ['do', 'pane.focus']);
    assert.deepEqual(JSON.parse(last[2]), { terminal: 'mac2/t9' });
  }
  {
    const { res, log } = runDispatch(`herdr://session/codex/${CODEX_ID}`, { layout: 'main', started: true });
    assert.notEqual(res.status, 0);
    assert.match(res.stderr, /main.*does not support/);
    assert.equal(log.some(a => a[0] === 'do'), false);
  }

  // 4. Cold start + unknown command retry succeeds
  {
    const { res, log } = runDispatch(`herdr://session/claude/${CLAUDE_ID}`, {
      layout: 'codexy-herdr',
      started: false,
      unknown_fails: 2,
    });
    assert.equal(res.status, 0, res.stderr);
    const doCalls = log.filter(a => a[0] === 'do');
    assert.equal(doCalls.length, 3);
    assert.deepEqual(doCalls.at(-1), ['do', `codexy-projects.open-session-claude-${CLAUDE_ID}`]);
  }

  // 4b. Cold start + native fallback retry succeeds for tab.select and pane.focus on main layout
  {
    const { res, log } = runDispatch('herdr://tab/tab-cold', {
      layout: 'main',
      started: false,
      do_fails: 2,
    });
    assert.equal(res.status, 0, res.stderr);
    const doCalls = log.filter(a => a[0] === 'do');
    assert.equal(doCalls.length, 3);
    assert.deepEqual(doCalls.at(-1).slice(0, 2), ['do', 'tab.select']);
    assert.deepEqual(JSON.parse(doCalls.at(-1)[2]), { id: 'tab-cold' });
  }
  {
    const { res, log } = runDispatch('herdr://terminal/t-cold', {
      layout: 'main',
      started: false,
      do_fails: 2,
    });
    assert.equal(res.status, 0, res.stderr);
    const doCalls = log.filter(a => a[0] === 'do');
    assert.equal(doCalls.length, 3);
    assert.deepEqual(doCalls.at(-1).slice(0, 2), ['do', 'pane.focus']);
    assert.deepEqual(JSON.parse(doCalls.at(-1)[2]), { terminal: 't-cold' });
  }

  // 5. Malicious / invalid URLs rejected before ever calling herdr-app
  for (const bad of [
    'herdr://session/codex/not-a-uuid',
    'herdr://tab/../../etc/passwd',
    'herdr://tab/foo?cmd=evil',
    'herdr://tab/foo%20bar',
    'herdr://tab/foo;id',
    'https://example.com',
    'herdr://tab/' + 'x'.repeat(250),
  ]) {
    const { res, log } = runDispatch(bad, { layout: 'codexy-herdr', started: true });
    assert.notEqual(res.status, 0, bad);
    assert.deepEqual(log, [], `herdr-app must never be invoked for ${bad}`);
  }
});

test('install_handler.py compiles a self-contained app bundle idempotently and uninstalls cleanly', { skip: process.platform !== 'darwin' }, t => {
  const dir = mkdtempSync(join(tmpdir(), 'herdr-handler-app-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const appPath = join(dir, 'Herdr URL Handler.app');

  for (let i = 0; i < 2; i++) {
    const res = spawnSync('python3', ['-I', INSTALL_HANDLER_PY, '--no-register', '--app-dir', dir], { encoding: 'utf8' });
    assert.equal(res.status, 0, res.stderr);
  }
  const binary = join(appPath, 'Contents', 'MacOS', 'HerdrURLHandler');
  const bundledDispatch = join(appPath, 'Contents', 'Resources', 'dispatch.py');
  const plist = join(appPath, 'Contents', 'Info.plist');
  assert(existsSync(binary));
  assert((statSync(binary).mode & 0o111) !== 0);
  assert(existsSync(bundledDispatch));
  assert(existsSync(plist));
  const plistText = readFileSync(plist, 'utf8');
  assert.match(plistText, /<string>herdr<\/string>/);
  assert.match(plistText, /<key>LSBackgroundOnly<\/key>\s*<true\/>/);
  assert(!plistText.includes('@PYTHON_EXECUTABLE@'));
  // Verify plist is well-formed XML via plutil
  const lint = spawnSync('plutil', ['-lint', plist], { encoding: 'utf8' });
  assert.equal(lint.status, 0, lint.stderr);

  // Uninstall twice (idempotent)
  for (let i = 0; i < 2; i++) {
    const res = spawnSync('python3', ['-I', INSTALL_HANDLER_PY, '--uninstall', '--no-register', '--app-dir', dir], { encoding: 'utf8' });
    assert.equal(res.status, 0, res.stderr);
  }
  assert(!existsSync(appPath));
});
