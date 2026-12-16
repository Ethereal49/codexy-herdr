import { appHome, exec, readTextFile, writeTextFile } from 'herdr';
import { MOD, PROJECTS_MOD } from './profile.mjs';
import { inFlight, threadId, usesQueue } from './tasks.mjs';

const DIR = () => `${appHome()}/${MOD}`;
const FILE = () => `${DIR()}/tasks.json`;
export const INBOX = () => `${DIR()}/inbox`;
const importer = () => `${appHome()}/mods/${PROJECTS_MOD}/importer.py`;
const receiptPath = id => `${DIR()}/runs/${id}.json`;

export async function receipt(id) {
  return /^[a-z0-9]+$/.test(id) ? JSON.parse(await readTextFile(receiptPath(id))) : null;
}

export async function load() {
  const text = await readTextFile(FILE());
  if (text === null) return { text, tasks: [] };
  const data = JSON.parse(text);
  if (!Array.isArray(data?.tasks) || (data.version != null && data.version !== 1)) {
    throw new Error('Unsupported tasks.json format. No schedules were changed.');
  }
  for (const t of data.tasks) t.runs ??= [];
  return { text, tasks: data.tasks };
}

// Join queue receipts to exact heartbeat turns for display. Never copy a transcript into tasks.json.
export async function withReplies(tasks, latestOnly = false) {
  const wanted = {};
  for (const t of tasks) {
    if (!usesQueue(t) || !threadId(t.thread)) continue;
    for (const r of latestOnly ? t.runs.slice(0,1) : t.runs) {
      if (r.result !== 'queued' || !r.at || !r.id) continue;
      (wanted[t.thread] ??= []).push([r.id, t.from?.id ?? t.id, new Date(r.at).toISOString()]);
    }
  }
  if (!Object.keys(wanted).length) return tasks;
  const replies = await readProjects('schedule-runs', JSON.stringify(wanted)).catch(() => null);
  if (!replies) return tasks;
  return tasks.map(t => !wanted[t.thread] ? t : { ...t, runs:t.runs.map(r=>
    r.result === 'queued' && replies[r.id] ? { ...r, detail:null, ...replies[r.id] } : r) });
}

// Every change goes through here. writeTextFile refuses a stale snapshot, so the clock and the
// panel can't lose each other's edits. `edit` returns the new list, or null to leave it alone.
export async function change(edit) {
  for (let attempt = 0; ; attempt++) {
    const { text, tasks } = await load();
    const next = edit(tasks);
    if (next === null) return null;
    const json = JSON.stringify({version:1, tasks:next});
    // Leave space for each pending result, including a 300-character error message.
    const budget = 1024 * 1024 - next.filter(inFlight).length * 2048;
    if (json.length > budget / 3 && encodeURIComponent(json).replace(/%../g,'x').length > budget)
      throw new Error('Schedules reached the 1 MiB file limit. Shorten a prompt or delete an unused schedule.');
    try {
      await writeTextFile(FILE(), json, text);
    } catch (e) {
      if (attempt >= 3) throw e;
      continue;
    }
    const retained = new Set(next.flatMap(t => t.runs.map(r => r.id)));
    const expired = tasks.flatMap(t => t.runs.filter(r => r.receipt && !retained.has(r.id) && /^[a-z0-9]+$/.test(r.id)).map(r => receiptPath(r.id)));
    if (expired.length) await exec('rm', ['-f', ...expired]).catch(e => console.log(String(e)));
    return next;
  }
}

export function removeTask(id) {
  return change(tasks => tasks.some(t => t.id === id && !inFlight(t)) ? tasks.filter(t => t.id !== id) : null);
}

export async function update(id, edit) {
  const saved = await change(tasks => {
    const task = tasks.find(t => t.id === id);
    const next = task && edit(task, tasks);
    return next ? tasks.map(t => t === task ? next : t) : null;
  });
  return saved?.find(t => t.id === id);
}

async function python(script, args, timeout = 30000) {
  const path = script.startsWith('/') ? script : `${appHome()}/mods/${MOD}/${script}`;
  const r = await exec('python3', ['-I', path, ...args], {timeout});
  if (r.code !== 0) throw new Error(r.stderr.trim() || `${script} exited ${r.code}`);
  return JSON.parse(r.stdout);
}

export const scan = (...args) => python('scan.py', args);
export const codexOp = (...args) => python('codex_ops.py', args);
export const readProjects = (...args) => python(importer(), args);
export const runAgent = (key, id) => python('runner.py', [DIR(),key,id,importer()], 600000);
