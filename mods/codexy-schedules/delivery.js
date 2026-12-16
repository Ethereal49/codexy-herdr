import { checking, exec, notify } from 'herdr';
import { agentFor } from './targets.mjs';
import { claim, decide, heartbeat, inFlight, record, threadId, usesQueue } from './tasks.mjs';
import { load, receipt, runAgent, scan, update } from './store.js';
import { liveAgents } from './live.js';

export function resumeWarning(stderr) {
  return stderr?.includes('could not resume thread')
    ? 'Codex could not resume the session. Open it to pick up the message.' : null;
}

export async function pendingFor(thread) {
  try { return (await scan('pending', thread)).pending; } catch { return null; }
}

async function queue(task, at) {
  const r = await exec('codex', ['queue', '--thread', task.thread, '--message', heartbeat(task, at), '--resume']);
  if (r.code !== 0) return {result:'failed', detail:(r.stderr || r.stdout).trim().slice(0,300)};
  return {result:'queued', detail:agentFor(task, liveAgents()) ? null : resumeWarning(r.stderr)};
}

async function execute(task, run) {
  if (!usesQueue(task)) return runAgent(task.id, run.id);
  if (!threadId(task.thread)) return {result:'failed',detail:'Invalid Codex thread ID.'};
  if (task.precheck && run.scheduledAt !== null) {
    const checked = await runAgent(task.id,run.id);
    if (checked.result !== 'ready') return checked;
    const pending = await pendingFor(task.thread);
    const current = (await load()).tasks.find(t=>t.id===task.id);
    if (JSON.stringify(current) !== JSON.stringify(task)) return {result:'skipped',detail:'Schedule changed during precheck'};
    const status = decide({...task,runs:[],nextRunAt:run.scheduledAt}, Date.now(), agentFor(task,liveAgents()), pending);
    if (status.action !== 'deliver') return {result:'skipped',detail:status.reason ?? 'No longer due'};
  }
  return queue(task, run.at);
}

async function finish(task, run, response) {
  const {result,detail,output,...evidence} = response;
  if (output) evidence.hasOutput = true;
  const saved = await update(task.id, t => t.runs[0]?.id === run.id && inFlight(t)
    ? record(t,run.id,result,detail,evidence) : null);
  if (!saved) return;
  if (result === 'failed') notify({title:`Schedule failed: ${task.name}`,body:detail,level:'error'});
  else if (result === 'unknown') notify({title:`Delivery unconfirmed: ${task.name}`,body:detail,level:'warning'});
  else if (result === 'queued' && !agentFor(task,liveAgents())) notify({
    title: `Queued: ${task.name}`, body:detail ?? 'Click to open the session.', level:detail ? 'warning' : 'info',
    action: { name:'tab.new', args:{name:task.threadName ?? task.name,argv:['codex','resume',task.thread],...(task.cwd ? {folder:task.cwd} : {})} },
  });
}

// A CLI may have written its receipt while the view was reloading.
export async function recover(task) {
  const run = task.runs[0];
  const result = await receipt(run.id).catch(() => null);
  if (['completed','failed','skipped','unknown'].includes(result?.result)) await finish(task,run,result);
}

async function send(task) {
  const run = task.runs[0];
  let response;
  try {
    response = await execute(task,run);
  } catch (e) {
    const uncertain = run.receipt || /tim(e|ed) ?out/i.test(String(e));
    response = {result:uncertain ? 'unknown':'failed',detail:String(e).slice(0,300)};
  }
  await finish(task,run,response);
}

export async function deliver(id, cx, {manual = false, onClaim} = {}) {
  if (checking()) return;
  const now = Date.now(), runId = now.toString(36) + Math.random().toString(36).slice(2);
  if (manual) {
    const t = (await load()).tasks.find(t => t.id === id);
    if (!t) throw new Error('Schedule no longer exists');
    const pending = usesQueue(t) ? await pendingFor(t.thread) : 0;
    const live = agentFor(t,liveAgents());
    if (pending !== 0) throw new Error('Check the pending Codex queue before running again.');
    if (live && (!usesQueue(t) || !['idle','done'].includes(live.status))) throw new Error('Session in use. Wait for Codex or close the session first.');
  }
  const task = await update(id, (t, list) => {
    if (inFlight(t) || (t.thread && list.some(x => x.agent === t.agent && x.thread === t.thread && inFlight(x)))) {
      if (manual) throw new Error('A run is already in progress.');
      return null;
    }
    if (!manual && decide(t, now, null, 0).action !== 'deliver') return null;
    return claim(t,now,runId,manual);
  });
  if (!task) return;
  if (onClaim) cx.spawn(onClaim);
  // A manual run already has its own job. Keep the clock free during long CLI runs.
  if (!manual && task.runs[0].receipt) cx.spawn(() => send(task));
  else await send(task);
}
