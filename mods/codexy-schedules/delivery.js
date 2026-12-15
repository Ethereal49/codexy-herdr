import { agentFor } from './targets.mjs';
import { claim, decide, heartbeat, record } from './tasks.mjs';
import { exec, notify } from 'herdr';
import { update } from './store.js';
import { liveCodex } from './live.js';

// Claims the run on disk, then sends it. `force` is Run now, which goes even if it isn't due.
export async function deliver(id, force) {
  const now = Date.now(), runId = now.toString(36);
  const task = await update(id, t =>
    force || decide(t, now, null, 0).action === 'deliver' ? claim(t, now, runId) : null);
  if (!task) return;
  const live = agentFor(task, liveCodex()) !== null;
  let result = 'queued', detail = null;
  try {
    const r = await exec('codex', ['queue', '--thread', task.thread, '--message', heartbeat(task, now), '--resume']);
    if (r.code !== 0) { result = 'failed'; detail = (r.stderr || r.stdout).trim().slice(0, 300); }
  } catch (e) {
    result = /tim(e|ed) ?out/i.test(String(e)) ? 'unknown' : 'failed';
    detail = String(e).slice(0, 300);
  }
  await update(id, t => record(t, runId, result, detail));
  if (result === 'failed') notify({ title: `Schedule failed: ${task.name}`, body: detail ?? undefined, level: 'error' });
  else if (result === 'unknown') notify({ title: `Delivery unconfirmed: ${task.name}`, body: detail, level: 'warning' });
  else if (!live) notify({
    title: `Running in the background: ${task.name}`,
    body: 'No terminal is showing this session. Click to open it.',
    level: 'info',
    action: { name: 'tab.new', args: { name: task.threadName ?? task.name, argv: ['codex', 'resume', task.thread], ...(task.cwd ? { folder: task.cwd } : {}) } },
  });
}
