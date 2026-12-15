import { DAY, nextRun, parseSchedule, scheduleError } from './calendar.mjs';
import { scheduleFromRrule } from './rrule.mjs';

export const LIFETIME = 7 * DAY, KEEP_RUNS = 20, MAX_FAILS = 3, MAX_PROMPT = 20000;

export function newTask(input, now, id) {
  const schedule = String(input.schedule ?? '').trim();
  const prompt = String(input.prompt ?? '').trim().slice(0, MAX_PROMPT);
  const firstLine = prompt.split('\n')[0].slice(0, 60);
  return {
    id,
    name: String(input.name ?? '').trim() || firstLine,
    agent: 'codex',
    thread: input.thread,
    terminal: input.terminal ?? null,
    threadName: input.threadName ?? null,
    cwd: input.cwd ?? null,
    prompt,
    schedule,
    status: 'active',
    createdBy: input.createdBy ?? 'panel',
    createdAt: now,
    expiresAt: input.from ? null : now + LIFETIME,
    anchor: now,
    nextRunAt: nextRun(schedule, now, now),
    lastRunAt: null,
    fails: 0,
    runs: [],
    ...(input.from ? { from: input.from } : {}),
  };
}

// Codex may jitter a wall-clock turn a little early. Importing that timestamp
// would run the same cron turn again at its exact minute.
export function takeoverDue(a, schedule, now) {
  if (a.status === 'ACTIVE' && a.next_run_at > now && parseSchedule(schedule)?.every
      && scheduleFromRrule(a.rrule) === schedule) return a.next_run_at;
  return nextRun(schedule, now);
}

export function takeover(a, input, now, id) {
  const task = newTask({ ...input, thread: a.target_thread_id, threadName: a.thread_name ?? null, cwd: a.cwds?.[0] ?? null, from: { id: a.id } }, now, id);
  const active = a.status === 'ACTIVE';
  const due = takeoverDue(a, task.schedule, now);
  return { ...task, status: active ? 'active' : 'paused', ...(active ? {} : { pausedBy: 'person' }), anchor: due, nextRunAt: due };
}

// A person's edit. A changed schedule starts from now; an unchanged one keeps its turn.
export function editTask(task, input, now) {
  const schedule = String(input.schedule ?? task.schedule).trim();
  const prompt = String(input.prompt ?? task.prompt).trim().slice(0, MAX_PROMPT);
  const name = String(input.name ?? '').trim() || prompt.split('\n')[0].slice(0, 60);
  const moved = schedule !== task.schedule;
  return { ...task, name, prompt, schedule, ...(moved ? { anchor: now, nextRunAt: nextRun(schedule, now, now) } : {}) };
}

// What's wrong with a task handed in from outside (an agent's inbox file), or null.
export function taskError(input, now) {
  if (!/^[0-9a-f-]{16,}$/i.test(String(input?.thread ?? ''))) return 'It needs a Codex thread id';
  if (!String(input?.prompt ?? '').trim()) return 'It needs a prompt';
  return scheduleError(input.schedule, now);
}

// What the clock does with a task now. `agent` is its terminal if that's still a live Codex agent;
// `pending` counts messages for its thread that nothing has picked up yet.
export function decide(task, now, agent, pending) {
  if (task.status !== 'active') return { action: 'wait' };
  if (task.expiresAt && now >= task.expiresAt) return { action: 'expire' };
  if (now < task.nextRunAt) return { action: 'wait' };
  if (pending === null) return { action: 'defer', reason: 'Could not read the Codex queue' };
  if (pending > 0) return { action: 'defer', reason: 'An earlier message is still queued' };
  if (agent?.status === 'working') return { action: 'defer', reason: 'The agent is working' };
  if (agent?.status === 'blocked') return { action: 'skip', reason: 'The agent is waiting for you' };
  return { action: 'deliver' };
}

const withRun = (task, run) => ({ ...task, runs: [run, ...task.runs].slice(0, KEEP_RUNS) });

// Written before anything is sent, so a reload or crash afterwards can't send it twice.
export function claim(task, now, runId) {
  const next = nextRun(task.schedule, now, task.anchor ?? task.createdAt);
  return withRun({ ...task, nextRunAt: next, lastRunAt: now, deferred: null }, { id: runId, at: now, result: 'pending' });
}

export function skip(task, now, reason) {
  return withRun({ ...task, nextRunAt: nextRun(task.schedule, now, task.anchor ?? task.createdAt), deferred: null }, { at: now, result: 'skipped', detail: reason });
}

export function record(task, runId, result, detail) {
  const runs = task.runs.map(r => r.id === runId ? { ...r, result, ...(detail ? { detail } : {}) } : r);
  const fails = result === 'failed' ? (task.fails ?? 0) + 1 : 0;
  const stop = fails >= MAX_FAILS;
  return { ...task, runs, fails, ...(stop ? { status: 'paused', pausedBy: 'failures' } : {}) };
}

// A run left `pending` by a reload or crash was maybe sent, maybe not; never send it again.
export function settle(task, now) {
  if (!task.runs.some(r => r.result === 'pending' && now - r.at > 60000)) return task;
  return { ...task, runs: task.runs.map(r => r.result === 'pending' && now - r.at > 60000 ? { ...r, result: 'unknown' } : r) };
}

export function pause(task) { return { ...task, status: 'paused', pausedBy: 'person', deferred: null }; }

// Resuming also renews the seven days, and picks up from now rather than catching up.
export function resume(task, now) {
  return { ...task, status: 'active', pausedBy: null, fails: 0, anchor: now, expiresAt: task.from ? null : now + LIFETIME, nextRunAt: nextRun(task.schedule, now, now) };
}

const xml = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// The same shape Codex's own heartbeat automations send. A taken-over task keeps its automation's id,
// which is where the agent looks for the memory file that automation has kept.
export function heartbeat(task, now) {
  return `<heartbeat>\n<automation_id>${xml(task.from?.id ?? task.id)}</automation_id>\n<current_time_iso>${new Date(now).toISOString()}</current_time_iso>\n<instructions>\n${xml(task.prompt)}\n</instructions>\n</heartbeat>`;
}
