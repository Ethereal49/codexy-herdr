// Drives the mod's click handlers against a stand-in for Herdr, the same way projects-sidebar's tests do:
// real mod code, fake elements that keep their handlers, a fake disk and a fake `codex`.
import { newTask } from '../mods/codexy-schedules/tasks.mjs';
import assert from 'node:assert/strict';
import { loadMod } from './herdr.mjs';

const THREAD = '00000000-0000-4000-8000-000000000017';

function world({ overlay = undefined, list = [], scan = {}, index = {}, codexResult = { code: 0, stdout: '', stderr: '' }, pending = 0 } = {}) {
  const w = { files: new Map(), execs: [], runs: [], notes: [], closed: [], shared: new Map(), sets: 0, overlay, list, scan, index, codexResult, pending, writes: 0, opResult: { code: 0, stdout: '{"via":"queue"}', stderr: '' } };
  const element = kind => {
    const data = { kind, items: [], attrs: {} };
    const proxy = new Proxy(data, { get(target, key) {
      if (key in target) return target[key];
      return (...args) => {
        if (key === 'when') { if (args[0]) args[1](proxy); }
        else if (['child','trigger','content'].includes(key)) data.items.push(args[0]);
        else if (key === 'children') data.items.push(...args[0]);
        else data.attrs[key] = args.length === 1 ? args[0] : args;
        return proxy;
      };
    } });
    return proxy;
  };
  const state = value => ({ text: value ?? '', value() { return this.text; }, set_value(v) { this.text = v; }, set_rows(n) { this.rows = n; }, on() {}, focus() {} });
  w.exec = async (cmd, args) => {
    w.execs.push([cmd, ...args]);
    if (cmd === 'python3' && args[1].endsWith('codex_ops.py')) return w.onOp?.(args[2]) ?? w.opResult;
    if (cmd === 'python3' && args[1].endsWith('importer.py')) return {code:0,stdout:JSON.stringify(w.projects ?? {sessions:[],running:{}})};
    if (cmd === 'python3' && args[1].endsWith('runner.py')) return {code:0,stdout:JSON.stringify(await w.runner(...args.slice(2)))};
    if (cmd === 'python3') {
      if (args[2] === 'all') return w.scanError ? {code:1,stderr:w.scanError} : { code: 0, stdout: JSON.stringify(w.scan), stderr: '' };
      if (args[2] === 'threads') return { code: 0, stdout: JSON.stringify(w.index), stderr: '' };
      if (args[2] === 'thread') return { code: 0, stdout: JSON.stringify({ name: w.threadNames?.[args[3]] ?? null }), stderr: '' };
      if (args[2] === 'pending' && w.queueError) return { code: 1, stderr: 'queue is busy' };
      if (args[2] === 'pending') return { code: 0, stdout: JSON.stringify({ pending: w.pending }), stderr: '' };
    }
    if (cmd === 'ls') {
      const names = [...w.files.keys()].filter(p => p.includes('/inbox/')).map(p => p.split('/').pop());
      return { code: 0, stdout: names.join('\n'), stderr: '' };
    }
    if (cmd === 'rm') { w.files.delete(args[1]); return { code: 0, stdout: '', stderr: '' }; }
    if (cmd === 'codex') {
      if (w.codexResult instanceof Error) throw w.codexResult;
      return w.codexResult;
    }
    return { code: 0, stdout: '', stderr: '' };
  };
  w.env = {
    View: class {}, div: () => element('div'), svg: p => element(p), image: p => element(p), v_flex: () => element('column'), h_flex: () => element('row'),
    InputState: { new: o => state(o?.value) }, TextareaState: { new: o => state(o?.value) }, Input: { new: () => element('input') }, Textarea: { new: () => element('textarea') },
    checking: () => !!w.checking, terminals: () => w.terms ?? [],
    layout: () => w.layout, settings: () => ({zoom:1}), pickFolder:async()=>w.folder,
    Popover:{new:id=>element('popover').id(id)}, ScrollHandle:{new:()=>({scroll_to_item(){}})},
    agents: () => w.list, panes: () => w.list.map(a => ({ terminal: a.address, cwd: '/repo' })), exec: w.exec,
    readTextFile: async p => w.files.get(p) ?? null,
    writeTextFile: async (p, text, expected) => {
      w.beforeWrite?.();
      if ((w.files.get(p) ?? null) !== expected) throw new Error('stale');
      w.writes++;
      w.files.set(p, text);
      return null;
    },
    appHome: () => '/app', theme: () => new Proxy({}, { get: () => '#aabbcc' }), run: (...a) => w.runs.push(a), props: () => w.props ?? (w.overlay === undefined ? {} : { overlay: w.overlay }),
    closeOverlay: id => w.closed.push(id), notify: n => w.notes.push(n),
    shared: k => w.shared.get(k), setShared: (k, v) => { w.sets++; w.shared.set(k, v); },
  };
  const { default: Schedules } = loadMod('codexy-schedules/main.js',w.env);
  w.tasks = () => JSON.parse(w.files.get('/app/codexy-schedules/tasks.json') ?? '{"tasks":[]}').tasks;
  w.seed = tasks => w.files.set('/app/codexy-schedules/tasks.json', JSON.stringify({ version: 1, tasks }));
  w.make = () => {
    const root = new Schedules();
    const jobs = [];
    const cx = { timer: { every() {}, after() {} }, spawn: fn => { jobs.push(fn(cx)); }, notify() { w.notified = (w.notified ?? 0) + 1; }, stop_propagation() {}, focus_handle: () => ({ focus() {} }) };
    root.init({}, cx);
    const view = root.page;
    const settle = async () => { while (jobs.length) await jobs.shift(); };
    return { view, cx, settle, render: () => root.render(cx) };
  };
  return w;
}

const flat = node => (node && typeof node === 'object' && node.items) ? [node, ...node.items.flatMap(flat)] : [];
const byId = (root, id) => flat(root).find(n => n.attrs.id === id);
const texts = root => flat(root).flatMap(n => n.items.filter(i => typeof i === 'string')).join(' | ');
async function click(harness, id) {
  const node = byId(harness.render(), id);
  assert.ok(node, `no element ${id}`);
  node.attrs.on_click({}, harness.cx);
  await harness.settle();
}
const dueTask = (over = {}) => {
  const nextRunAt = Date.now() - 1000;
  const t = newTask({ name: 'Probe', thread: THREAD, prompt: 'check', schedule: '10m', terminal: 't9', threadName: 'Fix', ...over }, nextRunAt - 3600000, 'task1');
  return { ...t, nextRunAt, ...over };
};

const panel = async (opts = {}) => {
  const w = world({ overlay: 'o1', ...opts });
  if (opts.seed) w.seed(opts.seed);
  const h = w.make();
  await h.settle();
  return { w, h };
};

// A row from scan.py, as the panel gets it, and the python3 calls it makes back.
const auto = (over = {}) => ({ id: 'watch', sha: 'abc', name: 'Watch CI', prompt: 'line one\nline two', status: 'ACTIVE', kind: 'heartbeat', rrule: 'FREQ=HOURLY;INTERVAL=2', target_thread_id: THREAD, thread_name: 'Fix', cwds: [], synced: true, next_run_at: Date.now() + 600000, last_run_at: 1, ...over });

export { THREAD, world, flat, byId, texts, click, dueTask, panel, auto };
