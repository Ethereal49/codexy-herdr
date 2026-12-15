import { agentFor } from './targets.mjs';
import { claim, decide, heartbeat, record } from './tasks.mjs';
import { exec, notify } from 'herdr';
import { update } from './store.js';
import { liveCodex } from './live.js';

// A queue receipt survives even when the daemon can't start the thread.
export function resumeWarning(stderr) {
  return stderr?.includes('could not resume thread')
    ? 'Codex could not resume the session. Open it to pick up the message.' : null;
}

// Claims the run on disk, then sends it. `force` is Run now, which goes even if it isn't due.
export async function deliver(id, force) {
  const now = Date.now(), runId = now.toString(36);
  const task = await update(id, t =>
    force || decide(t, now, null, 0).action === 'deliver' ? claim(t, now, runId) : null);
  if (!task) return;
  let result = 'queued', detail = null;
  try {
    const r = await exec('codex', ['queue', '--thread', task.thread, '--message', heartbeat(task, now), '--resume']);
    if (r.code !== 0) { result = 'failed'; detail = (r.stderr || r.stdout).trim().slice(0, 300); }
    else detail = resumeWarning(r.stderr);
  } catch (e) {
    result = /tim(e|ed) ?out/i.test(String(e)) ? 'unknown' : 'failed';
    detail = String(e).slice(0, 300);
  }
  const live = agentFor(task, liveCodex());
  if (live && result === 'queued') detail = null;
  await update(id, t => record(t, runId, result, detail));
  if (result === 'failed') notify({ title: `Schedule failed: ${task.name}`, body: detail ?? undefined, level: 'error' });
  else if (result === 'unknown') notify({ title: `Delivery unconfirmed: ${task.name}`, body: detail, level: 'warning' });
  else if (!live) notify({
    title: `Queued: ${task.name}`,
    body: detail ?? 'Click to open the session.',
    level: detail ? 'warning' : 'info',
    action: { name: 'tab.new', args: { name: task.threadName ?? task.name, argv: ['codex', 'resume', task.thread], ...(task.cwd ? { folder: task.cwd } : {}) } },
  });
}
