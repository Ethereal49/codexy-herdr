export const MINUTE = 60000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
export const MIN_GAP = 5 * MINUTE;

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
export const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const pad = n => String(n).padStart(2, '0');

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

// Find just the most recent missed turn, even after a long sleep.
export function latestTurn(text, first, now) {
  if (now - first < MIN_GAP) return first;
  const rule = parseSchedule(text);
  if (rule.every) return first + Math.floor((now - first) / rule.every) * rule.every;
  let last = first, end = now;
  while (end - last >= MIN_GAP) {
    const mid = Math.floor((end + last) / 2);
    const next = cronNext(rule, mid);
    if (next != null && next <= now) last = next;
    else end = mid;
  }
  return last;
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

export const plainNumber = s => /^\d+$/.test(s);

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

export function clockTime(at, now) {
  const d = new Date(at), n = new Date(now);
  const time = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  if (d.toDateString() === n.toDateString()) return time;
  return `${MONTHS[d.getMonth()].replace(/^./, c => c.toUpperCase())} ${d.getDate()} ${time}`;
}
