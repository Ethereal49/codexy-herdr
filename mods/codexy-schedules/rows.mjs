import { LIFETIME, QUEUE_UNREADABLE } from './tasks.mjs';
import { MINUTE, nextRun, describeSchedule } from './calendar.mjs';
import { describeRrule } from './rrule.mjs';
import { heldBy } from './targets.mjs';

// The apps' own schedulers run minutes either side of the hour, so a little late isn't late.
const LATE_AFTER = 10 * MINUTE;

// One row per task, from every place tasks live, for the panel and the button's count.
export function buildRows(tasks, scan, now, agents = []) {
  const rows = [];
  const codexById = new Map((scan?.codex ?? []).map(a => [a.id, a]));
  const handedTo = new Set(tasks.filter(t => t.from).map(t => t.from.id));
  for (const t of tasks) {
    const last = t.runs?.[0];
    const original = t.from ? codexById.get(t.from.id) : null;
    const twice = t.status === 'active' && original?.status === 'ACTIVE';
    const lost = t.from && scan?.codex && !original;
    rows.push({
      key: `herdr:${t.id}`, id: t.id, source: t.from ? 'Herdr, from Codex app' : 'Herdr', agent: t.agent, own: true, name: t.name, schedule: t.schedule,
      when: describeSchedule(t.schedule), next: t.status === 'active' ? t.nextRunAt : null, last: t.lastRunAt,
      state: t.status, target: t.sessionMode === 'new' ? 'New session each run' : t.threadName ?? t.thread,
      cwd: t.cwd, prompt: t.prompt, terminal: t.terminal, thread: t.thread, threadName: t.threadName ?? null,
      sessionMode: t.sessionMode ?? 'same', model: t.model, effort: t.effort, precheck: t.precheck, graceMinutes: t.graceMinutes,
      runs: t.runs ?? [], deferred: t.deferred ?? null,
      note: twice ? 'Also active in the Codex app, so it runs twice. Pause one of them.'
        : lost ? 'Its automation is gone from the Codex app, so it can’t go back there.'
        : t.status === 'paused' && t.pausedBy === 'failures' ? 'Paused after repeated failures' : null,
      expiresAt: t.expiresAt, from: t.from ?? null, original: original ?? null,
      attention: Boolean(twice || lost || t.deferred === QUEUE_UNREADABLE || t.pausedBy === 'failures' || last?.result === 'unknown' ||
        (last?.result === 'queued' && last.detail) || last?.checkError || last?.busy),
    });
  }
  for (const a of scan?.codex ?? []) {
    if (handedTo.has(a.id)) continue;
    const active = a.status === 'ACTIVE' && !a.broken;
    const closed = scan.apps?.codex === false, stale = active && a.synced === false;
    const note = a.broken ? 'The Codex app can’t read this file, so the task isn’t running and isn’t in its list. Fix the file to bring it back.'
      : a.hosted ? 'Kept in your OpenAI account, so it’s changed in the app.'
      : active && closed ? 'The ChatGPT app is closed, so this won’t run'
      : stale ? 'The Codex app picks this up within 5 minutes' : null;
    rows.push({
      key: `codex:${a.id}`, id: a.id, source: 'Codex app', agent: 'codex', name: a.name, when: describeRrule(a.rrule), codex: a,
      next: active && !stale ? a.next_run_at : null, last: a.last_run_at, state: active ? 'active' : 'paused',
      target: a.thread_name ?? a.target_thread_id, thread:a.target_thread_id, cwd: a.cwds?.[0] ?? null, prompt: a.prompt, note,
      runs: a.runs, held: active && !a.hosted && a.target_thread_id ? heldBy(a, agents) : null,
      attention: Boolean(a.broken || (!a.hosted && active && (closed || stale))),
    });
  }
  for (const c of scan?.claudeApp ?? []) {
    const next = c.enabled ? nextRun(c.cron, now) : null;
    rows.push({
      key: `claude-app:${c.id}`, source: 'Claude app', agent: 'claude', name: c.name, when: describeSchedule(c.cron),
      next, last: c.lastRunAt, state: c.enabled ? 'active' : 'paused', target: c.cwd, cwd: c.cwd, prompt: c.prompt,
      attention: c.enabled && scan.apps?.claude === false,
      note: c.enabled && scan.apps?.claude === false ? 'The Claude app is closed, so this won’t run' : null,
    });
  }
  for (const j of scan?.claudeSessions ?? []) {
    const row = { key: `claude-session:${j.sessionId}:${j.id}`, source: 'Claude session', agent: 'claude', state: 'active', target: j.session, thread:j.sessionId, cwd: j.cwd, prompt: j.prompt, last: null, note: 'Ends with its session' };
    if (j.kind === 'wakeup') {
      if (j.next < now - 5 * MINUTE) continue;
      rows.push({ ...row, name: j.reason || 'Dynamic /loop', when: '/loop, next wakeup', next: j.next });
    } else if (j.recurring) {
      if (now >= j.createdAt + LIFETIME) continue;
      rows.push({ ...row, name: j.prompt.split('\n')[0].slice(0, 60), when: describeSchedule(j.cron), next: j.nextFireAt > now ? j.nextFireAt : nextRun(j.cron, now) });
    } else {
      if (j.nextFireAt < now - 5 * MINUTE) continue;
      rows.push({ ...row, name: j.prompt.split('\n')[0].slice(0, 60), when: `Once, ${describeSchedule(j.cron)}`, next: j.nextFireAt });
    }
  }
  for (const r of rows) {
    r.runs ??= [];
    if (!r.own && r.last && r.last > (r.runs[0]?.at ?? 0))
      r.runs = [{ at:r.last, result:'unknown', detail:'Only the last run time was reported.' }, ...r.runs].slice(0,20);
    r.last = r.runs[0]?.at ?? r.last;
    r.attention = Boolean(r.attention || r.held || isLate(r,now) || r.runs[0]?.result === 'failed');
  }
  const order = (a, b) => (a.next ?? Infinity) - (b.next ?? Infinity) || a.name.localeCompare(b.name);
  return rows.sort(order);
}

export function summary(rows) {
  return {count:rows.filter(r => r.state === 'active').length, attention:rows.filter(r => r.attention).length};
}

export function ago(ms) {
  const m = Math.max(1, Math.round(ms / MINUTE));
  if (m < 60) return `${m}m`;
  const h = Math.round(m / 60);
  return h < 48 ? `${h}h` : `${Math.round(h / 24)}d`;
}

export const isLate = (row, now) => row.state === 'active' && row.next != null && now - row.next > LATE_AFTER;

// When a row runs next, in the fewest words.
export function nextLabel(row, now) {
  if (row.state === 'expired') return 'Expired';
  if (row.state !== 'active') return 'Paused';
  if (row.deferred) return 'Waiting';
  if (row.next === null || row.next === undefined) return '—';
  if (isLate(row, now)) return `Overdue ${ago(now - row.next)}`;
  return row.next <= now ? 'Due now' : `in ${ago(row.next - now)}`;
}
