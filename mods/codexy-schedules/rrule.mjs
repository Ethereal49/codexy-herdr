import { DAY_NAMES, pad, parseSchedule, plainNumber } from './calendar.mjs';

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
