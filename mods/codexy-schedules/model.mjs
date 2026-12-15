// What the schedules mod decides, with no Herdr in it so `node --test` can run it.

const MINUTE = 60000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
export const MIN_GAP = 5 * MINUTE, LIFETIME = 7 * DAY, KEEP_RUNS = 20, MAX_FAILS = 3, MAX_PROMPT = 20000;
// The apps' own schedulers run minutes either side of the hour, so a little late isn't late.
const LATE_AFTER = 10 * MINUTE;

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const pad = n => String(n).padStart(2, '0');

function field(text, low, high, names, base = 0) {
  const set = new Set();
  const value = s => {
    const i = names ? names.indexOf(s) : -1;
    return i >= 0 ? i + base : /^\d+$/.test(s) ? Number(s) : NaN;
  };
  for (const part of text.toLowerCase().split(',')) {
    const m = /^(\*|[a-z0-9]+(?:-[a-z0-9]+)?)(?:\/(\d+))?$/.exec(part);
    if (!m) return null;
    const step = m[2] === undefined ? 1 : Number(m[2]);
    if (step < 1) return null;
    let from = low, to = high;
    if (m[1] !== '*') {
      const [a, b] = m[1].split('-');
      from = value(a);
      to = b === undefined ? (m[2] === undefined ? from : high) : value(b);
    }
    if (!(from >= low && to <= high && from <= to)) return null;
    for (let n = from; n <= to; n += step) set.add(n);
  }
  return set;
}

// `5m`, `2h`, `1d`, or a five-field cron line in local time. Null when it's neither.
export function parseSchedule(text) {
  const s = String(text ?? '').trim();
  const every = /^(\d+)\s*(m|min|h|d)$/i.exec(s);
  if (every) {
    const unit = { m: MINUTE, min: MINUTE, h: HOUR, d: DAY }[every[2].toLowerCase()];
    const ms = Number(every[1]) * unit;
    return ms > 0 ? { every: ms } : null;
  }
  const parts = s.split(/\s+/);
  if (parts.length !== 5) return null;
  const minute = field(parts[0], 0, 59), hour = field(parts[1], 0, 23), dom = field(parts[2], 1, 31);
  const month = field(parts[3], 1, 12, MONTHS, 1), dow = field(parts[4], 0, 7, DAYS);
  if (!minute || !hour || !dom || !month || !dow) return null;
  if (dow.delete(7)) dow.add(0);
  return { minute, hour, dom, month, dow, domStar: parts[2].startsWith('*'), dowStar: parts[4].startsWith('*') };
}

// Cron's rule: when both day fields are restricted, either one matching is enough.
function dayMatches(c, d) {
  const dom = c.dom.has(d.getDate()), dow = c.dow.has(d.getDay());
  return c.domStar || c.dowStar ? dom && dow : dom || dow;
}

function cronNext(c, after) {
  const d = new Date(after);
  d.setSeconds(0, 0);
  d.setMinutes(d.getMinutes() + 1);
  // Feb 29 can be eight years away across a non-leap century.
  const limit = after + 8 * 366 * DAY;
  while (d.getTime() <= limit) {
    if (!c.month.has(d.getMonth() + 1)) { d.setMonth(d.getMonth() + 1, 1); d.setHours(0, 0, 0, 0); continue; }
    if (!dayMatches(c, d)) { d.setDate(d.getDate() + 1); d.setHours(0, 0, 0, 0); continue; }
    if (!c.hour.has(d.getHours())) { d.setHours(d.getHours() + 1, 0, 0, 0); continue; }
    if (!c.minute.has(d.getMinutes())) { d.setMinutes(d.getMinutes() + 1, 0, 0); continue; }
    return d.getTime();
  }
  return null;
}

// The first run strictly after `after`, by the wall clock: macOS pauses timers while asleep,
// so runs missed in between collapse into this one. Intervals keep their phase from `anchor`, which
// a taken-over task has in the future: its turn from the Codex app, still to come.
export function nextRun(text, after, anchor = after) {
  const s = parseSchedule(text);
  if (!s) return null;
  if (s.every) return after < anchor ? anchor : anchor + (Math.floor((after - anchor) / s.every) + 1) * s.every;
  return cronNext(s, after);
}

// Why a schedule can't be used, or null.
export function scheduleError(text, now) {
  const c = parseSchedule(text);
  if (!c) return 'Use 5m, 2h, 1d, or a cron line such as 0 9 * * 1-5';
  const tooSoon = 'Runs must be at least 5 minutes apart, to save quota';
  if (c.every) return c.every < MIN_GAP ? tooSoon : null;
  let at = cronNext(c, now);
  if (at === null) return 'This schedule never runs';
  // Include the gap from the last slot of a day to the first slot of the next one.
  for (let i = 0; i < c.hour.size * c.minute.size; i++) {
    const then = cronNext(c, at);
    if (then - at < MIN_GAP) return tooSoon;
    at = then;
  }
  return null;
}

const plainNumber = s => /^\d+$/.test(s);

// A schedule in words, or the line itself when it has no short form.
export function describeSchedule(text) {
  const s = String(text ?? '').trim();
  const every = /^(\d+)\s*(m|min|h|d)$/i.exec(s);
  if (every) return `Every ${every[1]} ${{ m: 'min', min: 'min', h: 'h', d: 'd' }[every[2].toLowerCase()]}`;
  const p = s.split(/\s+/);
  if (p.length !== 5) return s;
  const [mi, h, dom, mo, dow] = p;
  const step = /^\*\/(\d+)$/;
  if (step.test(mi) && h === '*' && dom === '*' && mo === '*' && dow === '*') return `Every ${step.exec(mi)[1]} min`;
  if (mi === '*' && h === '*' && dom === '*' && mo === '*' && dow === '*') return 'Every minute';
  if (!plainNumber(mi)) return s;
  if (h === '*' && dom === '*' && mo === '*' && dow === '*') return `Hourly at :${pad(mi)}`;
  if (step.test(h) && dom === '*' && mo === '*' && dow === '*') return `Every ${step.exec(h)[1]} h at :${pad(mi)}`;
  if (!plainNumber(h)) return s;
  const time = `${pad(h)}:${pad(mi)}`;
  if (dom === '*' && mo === '*') {
    if (dow === '*') return `Daily ${time}`;
    if (dow === '1-5') return `Weekdays ${time}`;
    if (plainNumber(dow)) return `${DAY_NAMES[Number(dow) % 7]} ${time}`;
    return s;
  }
  if (plainNumber(dom) && plainNumber(mo) && dow === '*') return `${MONTHS[Number(mo) - 1].replace(/^./, c => c.toUpperCase())} ${dom} ${time}`;
  return s;
}

// A Codex automation's RRULE in words. Hours follow the rule's own clock: UTC under a `Z` DTSTART,
// so they're shown here in local time; an unzoned rule is taken as local already.
export function describeRrule(rrule) {
  const text = String(rrule ?? '');
  const line = text.split('\n').find(l => /FREQ=/.test(l)) ?? '';
  const parts = Object.fromEntries(line.replace(/^RRULE:/, '').split(';').map(p => p.split('=')));
  const n = Number(parts.INTERVAL ?? 1);
  const utc = /^DTSTART:\d+T\d+Z/m.test(text);
  const clock = () => {
    if (parts.BYHOUR === undefined) return '';
    const h = Number(parts.BYHOUR), m = Number(parts.BYMINUTE ?? 0);
    if (!utc) return ` ${pad(h)}:${pad(m)}`;
    const d = new Date(Date.UTC(2026, 0, 15, h, m));
    return ` ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  };
  const weekly = () => {
    const names = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 };
    const day = names[parts.BYDAY];
    if (day === undefined) return 'Weekly';
    if (parts.BYHOUR === undefined || !utc) return `${DAY_NAMES[day]}`;
    const d = new Date(Date.UTC(2026, 0, 4 + day, Number(parts.BYHOUR), Number(parts.BYMINUTE ?? 0)));
    return DAY_NAMES[d.getDay()];
  };
  switch (parts.FREQ) {
    case 'MINUTELY': return n === 1 ? 'Every minute' : `Every ${n} min`;
    case 'HOURLY': return n === 1 ? 'Hourly' : `Every ${n} h`;
    case 'DAILY': return `${n === 1 ? 'Daily' : `Every ${n} d`}${clock()}`;
    case 'WEEKLY': return `${weekly()}${clock()}`;
    default: return line || 'Custom';
  }
}

const RRULE_DAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];

// What Herdr would write for a Codex automation's RRULE, or null when no schedule here means the same.
export function scheduleFromRrule(rrule) {
  const text = String(rrule ?? '');
  const line = text.split('\n').find(l => /FREQ=/.test(l));
  if (!line) return null;
  const parts = Object.fromEntries(line.replace(/^RRULE:/, '').split(';').map(p => p.split('=')));
  if (Object.keys(parts).some(k => !['FREQ', 'INTERVAL', 'BYDAY', 'BYHOUR', 'BYMINUTE', 'BYSECOND'].includes(k))) return null;
  if (![undefined, '0'].includes(parts.BYSECOND)) return null;
  const n = Number(parts.INTERVAL ?? 1), minute = parts.BYMINUTE;
  if (!(n >= 1) || (minute !== undefined && !plainNumber(minute))) return null;
  const utc = /^DTSTART:\d+T\d+Z/m.test(text);
  // A rule tied to another zone's clock has no fixed local hour.
  if (/^DTSTART;TZID/m.test(text) && parts.BYHOUR !== undefined) return null;
  // Hours and days in local time; a UTC rule keeps its own clock, so it's moved here.
  const local = (h, day = 4) => {
    const d = new Date(utc ? Date.UTC(2026, 0, day, Number(h), Number(minute ?? 0)) : 2026, ...(utc ? [] : [0, day, Number(h), Number(minute ?? 0)]));
    return { hour: d.getHours(), minute: d.getMinutes(), day: d.getDay() };
  };
  switch (parts.FREQ) {
    case 'MINUTELY': return parts.BYDAY || parts.BYHOUR || minute ? null : `${n}m`;
    case 'HOURLY':
      if (parts.BYDAY || parts.BYHOUR) return null;
      if (minute === undefined || minute === '0') return n % 24 === 0 ? `${n / 24}d` : `${n}h`;
      return n === 1 ? `${minute} * * * *` : `${minute} */${n} * * *`;
    case 'DAILY':
      if (parts.BYDAY) return null;
      if (parts.BYHOUR === undefined) return `${n}d`;
      if (n !== 1 || !/^\d+(,\d+)*$/.test(parts.BYHOUR)) return null;
      { const at = parts.BYHOUR.split(',').map(h => local(h)); return `${at[0].minute} ${at.map(a => a.hour).join(',')} * * *`; }
    case 'WEEKLY': {
      if (n !== 1 || !plainNumber(parts.BYHOUR ?? '') || !parts.BYDAY) return null;
      const days = parts.BYDAY.split(',').map(d => RRULE_DAYS.indexOf(d));
      if (days.includes(-1)) return null;
      const at = days.map(d => local(parts.BYHOUR, 4 + d));
      return `${at[0].minute} ${at[0].hour} * * ${at.map(a => a.day).join(',')}`;
    }
    default: return null;
  }
}

// The RRULE for a schedule typed in the panel, or null when the app has no way to say it. An RRULE
// passes through. Cron here is local time, and so is a Codex rule with no DTSTART. A day is 24 hours,
// because the app reads FREQ=DAILY with no hour as a time of day, not a gap.
export function rruleFromSchedule(text) {
  const s = String(text ?? '').trim();
  if (/^(DTSTART[:;]\S+\s+)?(RRULE:)?FREQ=(MINUTELY|HOURLY|DAILY|WEEKLY|MONTHLY|YEARLY)(;[A-Z]+=[^;\s]+)*$/.test(s)) return s.replace(/\s+/, '\n');
  const every = /^(\d+)\s*(m|min|h|d)$/i.exec(s);
  if (every) {
    const n = Number(every[1]);
    if (n < 1) return null;
    const unit = every[2].toLowerCase();
    return unit === 'h' ? `FREQ=HOURLY;INTERVAL=${n}` : unit === 'd' ? `FREQ=HOURLY;INTERVAL=${n * 24}` : `FREQ=MINUTELY;INTERVAL=${n}`;
  }
  const c = parseSchedule(s);
  if (!c) return null;
  const [mi, h, dom, mo, dow] = s.split(/\s+/);
  if (dom !== '*' || mo !== '*') return null;
  const stepMi = /^\*\/(\d+)$/.exec(mi), stepH = /^\*\/(\d+)$/.exec(h);
  if (stepMi && h === '*' && dow === '*') return `FREQ=MINUTELY;INTERVAL=${stepMi[1]}`;
  if (!plainNumber(mi)) return null;
  if (h === '*' && dow === '*') return `FREQ=HOURLY;INTERVAL=1;BYMINUTE=${Number(mi)}`;
  if (stepH && dow === '*') return `FREQ=HOURLY;INTERVAL=${stepH[1]};BYMINUTE=${Number(mi)}`;
  if (!/^\d+(,\d+)*$/.test(h)) return null;
  const clock = `BYHOUR=${[...c.hour].sort((a, b) => a - b).join(',')};BYMINUTE=${Number(mi)};BYSECOND=0`;
  if (dow === '*') return `FREQ=DAILY;${clock}`;
  return `FREQ=WEEKLY;BYDAY=${[...c.dow].sort((a, b) => a - b).map(d => RRULE_DAYS[d]).join(',')};${clock}`;
}

// The thread a Codex terminal is on, from its title: "<spinner> <thread> | <project>", with
// "[ ! ] Action Required | " in front while it waits. A title with no " | " names no thread yet.
export function threadName(title) {
  const clean = String(title ?? '').replace(/[\x00-\x1f\x7f-\x9f]/g, ' ').replace(/\s+/g, ' ').trim()
    .replace(/^\[ [!.] \] Action Required(?: \| |$)/, '').replace(/^[⠀-⣿]+\s*/u, '').trim();
  const cut = clean.lastIndexOf(' | ');
  return cut > 0 ? clean.slice(0, cut).trim() : '';
}

export const isCodex = a => String(a?.app ?? a?.program?.key ?? '').toLowerCase() === 'codex';

// Running Codex agents and the threads their titles could be. `index` is name -> [{id, updated_at}],
// newest first; a name reused by several threads is left for the person to choose.
export function sessionChoices(agents, index) {
  return agents.filter(isCodex).map(a => {
    const name = threadName(a.title);
    return { address: a.address, name, title: a.title, space: a.space_name, threads: name ? index[name] ?? [] : [] };
  });
}

// The terminal showing a task's thread, if any. The title decides, because the address can't be
// relied on: Codex runs an agent's commands from its daemon, so the agent can't see its own, and a
// resumed session comes back somewhere else. Two terminals on one thread: the busiest counts.
// `name` is the thread's name now, so a terminal that has since moved to another thread doesn't match.
export function agentFor(task, agents, name = task.threadName) {
  const codex = agents.filter(isCodex);
  const named = name ? codex.filter(a => threadName(a.title) === name) : [];
  if (named.length) return named.find(a => a.status === 'working') ?? named.find(a => a.status === 'blocked') ?? named[0];
  const at = codex.find(a => a.address === task.terminal);
  return at && (!name || !threadName(at.title)) ? at : null;
}

// The Herdr terminal holding a Codex automation's thread, if any.
export const heldBy = (a, agents) => (a.thread_name ? agentFor({}, agents, a.thread_name) : null);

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

// One row per task, from every place tasks live, for the panel and the button's count.
export function buildRows(tasks, scan, now) {
  const rows = [];
  const codexById = new Map((scan?.codex ?? []).map(a => [a.id, a]));
  const handedTo = new Set(tasks.filter(t => t.from).map(t => t.from.id));
  for (const t of tasks) {
    const last = t.runs?.[0];
    const original = t.from ? codexById.get(t.from.id) : null;
    const twice = t.status === 'active' && original?.status === 'ACTIVE';
    const lost = t.from && scan?.codex && !original;
    rows.push({
      key: `herdr:${t.id}`, id: t.id, source: t.from ? 'Herdr, from Codex app' : 'Herdr', agent: 'codex', own: true, name: t.name, schedule: t.schedule,
      when: describeSchedule(t.schedule), next: t.status === 'active' ? t.nextRunAt : null, last: t.lastRunAt,
      state: t.status, target: t.threadName ?? t.thread, cwd: t.cwd, prompt: t.prompt, terminal: t.terminal, thread: t.thread, threadName: t.threadName ?? null,
      runs: t.runs ?? [], deferred: t.deferred ?? null, failed: last?.result === 'failed',
      note: twice ? 'Also active in the Codex app, so it runs twice. Pause one of them.'
        : lost ? 'Its automation is gone from the Codex app, so it can’t go back there.'
        : t.status === 'paused' && t.pausedBy === 'failures' ? 'Paused after repeated failures' : null,
      expiresAt: t.expiresAt, from: t.from ?? null, original: original ?? null,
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
      target: a.thread_name ?? a.target_thread_id, cwd: a.cwds?.[0] ?? null, prompt: a.prompt, note,
    });
  }
  for (const c of scan?.claudeApp ?? []) {
    const next = c.enabled ? nextRun(c.cron, now) : null;
    rows.push({
      key: `claude-app:${c.id}`, source: 'Claude app', agent: 'claude', name: c.name, when: describeSchedule(c.cron),
      next, last: c.lastRunAt, state: c.enabled ? 'active' : 'paused', target: c.cwd, cwd: c.cwd, prompt: c.prompt,
      note: c.enabled && scan.apps?.claude === false ? 'The Claude app is closed, so this won’t run' : null,
    });
  }
  for (const j of scan?.claudeSessions ?? []) {
    const row = { key: `claude-session:${j.sessionId}:${j.id}`, source: 'Claude session', agent: 'claude', state: 'active', target: j.session, cwd: j.cwd, prompt: j.prompt, last: null, note: 'Ends with its session' };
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
  const order = (a, b) => (a.next ?? Infinity) - (b.next ?? Infinity) || a.name.localeCompare(b.name);
  return rows.sort(order);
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

export function clockTime(at, now) {
  const d = new Date(at), n = new Date(now);
  const time = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  if (d.toDateString() === n.toDateString()) return time;
  return `${MONTHS[d.getMonth()].replace(/^./, c => c.toUpperCase())} ${d.getDate()} ${time}`;
}
