import { appHome, exec, readTextFile, writeTextFile } from 'herdr';
import { MOD } from './profile.mjs';

const DIR = () => `${appHome()}/${MOD}`;
const FILE = () => `${DIR()}/tasks.json`;
export const INBOX = () => `${DIR()}/inbox`;

export async function load() {
  const text = await readTextFile(FILE());
  if (text === null) return { text, tasks: [] };
  const data = JSON.parse(text);
  if (!Array.isArray(data?.tasks) || (data.version != null && data.version !== 1)) {
    throw new Error('Unsupported tasks.json format. No schedules were changed.');
  }
  return { text, tasks: data.tasks };
}

// Every change goes through here. writeTextFile refuses a stale snapshot, so the clock and the
// panel can't lose each other's edits. `edit` returns the new list, or null to leave it alone.
export async function change(edit) {
  for (let attempt = 0; ; attempt++) {
    const { text, tasks } = await load();
    const next = edit(tasks);
    if (next === null) return null;
    try {
      await writeTextFile(FILE(), JSON.stringify({ version: 1, tasks: next }, null, 2), text);
      return next;
    } catch (e) {
      if (attempt >= 3) throw e;
    }
  }
}

export async function update(id, edit) {
  const saved = await change(tasks => {
    const task = tasks.find(t => t.id === id);
    const next = task && edit(task);
    return next ? tasks.map(t => t === task ? next : t) : null;
  });
  return saved?.find(t => t.id === id);
}

async function python(script, args) {
  const path = `${appHome()}/mods/${MOD}/${script}`;
  const r = await exec('python3', ['-I', path, ...args]);
  if (r.code !== 0) throw new Error(r.stderr.trim() || `${script} exited ${r.code}`);
  return JSON.parse(r.stdout);
}

export const scan = (...args) => python('scan.py', args);
export const codexOp = (...args) => python('codex_ops.py', args);
