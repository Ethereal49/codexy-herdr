import { clockTime, describeSchedule } from './calendar.mjs';
import { buildRows } from './rows.mjs';
import { agentFor } from './targets.mjs';
import { decide, newTask, settle, skip, taskError } from './tasks.mjs';
import { checking, exec, readTextFile, notify, shared, setShared } from 'herdr';
import { MOD } from './profile.mjs';
import { change, INBOX, load, scan, update } from './store.js';
import { deliver } from './delivery.js';
import { liveCodex } from './live.js';

const TICK = 30000, SCAN_EVERY = 120000;
const SUMMARY = MOD + '.summary';

async function pendingFor(thread) {
  try { return (await scan('pending', thread)).pending; } catch { return null; }
}

async function nameOf(thread) {
  try { return (await scan('thread', thread)).name; } catch { return null; }
}

export default class Clock {
  init(cx) {
    if (checking()) return;
    this.scan = null;
    this.scannedAt = 0;
    cx.spawn(async () => {
      await exec('mkdir', ['-p', INBOX()]);
      await this.tick();
    });
    cx.timer.every(TICK, cx => { cx.spawn(() => this.tick()); });
  }

  async tick() {
    if (this.ticking) return;
    this.ticking = true;
    try {
      await this.takeInbox();
      const now = Date.now();
      const { tasks } = await load();
      await this.housekeep(tasks, now);
      for (const t of tasks) await this.step(t);
      if (now - this.scannedAt >= SCAN_EVERY) {
        this.scannedAt = now;
        this.scan = await scan('all').catch(() => this.scan);
      }
      this.publish((await load()).tasks);
    } catch (e) {
      console.log(`schedules: ${e}`);
    } finally {
      this.ticking = false;
    }
  }

  async housekeep(tasks, now) {
    const stale = t => t !== settle(t, now) || decide(t, now, null, 0).action === 'expire';
    if (!tasks.some(stale)) return;
    await change(list => list.map(t => {
      const settled = settle(t, now);
      return decide(settled, now, null, 0).action === 'expire' ? { ...settled, status: 'expired' } : settled;
    }));
  }

  async step(t) {
    const now = Date.now();
    if (decide(t, now, null, 0).action !== 'deliver') return;
    const name = await nameOf(t.thread) ?? t.threadName ?? null;
    if (name !== (t.threadName ?? null)) await update(t.id, x => ({ ...x, threadName: name }));
    const agent = agentFor(t, liveCodex(), name);
    const pending = await pendingFor(t.thread);
    const { action, reason } = decide(t, now, agent, pending);
    const current = x => x.nextRunAt === t.nextRunAt && x.status === 'active';
    if (action === 'deliver') await deliver(t.id);
    else if (action === 'skip') {
      if (!await update(t.id, x => current(x) ? skip(x, now, reason) : null)) return;
      notify({ title: `Schedule skipped: ${t.name}`, body: reason, level: 'warning', ...(agent ? { action: { name: 'agent.focus', args: { terminal: agent.address } } } : {}) });
    } else if (action === 'defer' && t.deferred !== reason) await update(t.id, x => current(x) ? { ...x, deferred: reason } : null);
  }

  // Agents ask for schedules by dropping a file here; see the codexy-schedule skill.
  async takeInbox() {
    const r = await exec('ls', ['-1', INBOX()]);
    if (r.code !== 0) return;
    for (const name of r.stdout.split('\n').filter(n => n.endsWith('.json'))) {
      const path = `${INBOX()}/${name}`;
      const now = Date.now();
      const id = `a${name.replace(/\.json$/, '').replace(/[^\w-]/g, '')}`;
      let entry = null, error = null;
      try { entry = JSON.parse(await readTextFile(path)); } catch { error = 'It was not valid JSON'; }
      if (entry?.op === 'delete') {
        await change(tasks => tasks.some(t => t.id === entry.id) ? tasks.filter(t => t.id !== entry.id) : null);
        notify({ title: 'An agent deleted a schedule', body: String(entry.id), level: 'info' });
      } else {
        error = error ?? taskError(entry, now);
        if (error) notify({ title: 'A schedule from an agent was refused', body: `${name}: ${error}`, level: 'error' });
        else {
          const { thread, name: title, schedule, prompt, cwd, terminal } = entry;
          const task = newTask({ thread, name: title, schedule, prompt, cwd, terminal, threadName: await nameOf(thread), createdBy: 'agent' }, now, id);
          await change(tasks => tasks.some(t => t.id === id) ? null : [...tasks, task]);
          notify({
            title: `An agent scheduled: ${task.name}`,
            body: `${describeSchedule(task.schedule)}, next at ${clockTime(task.nextRunAt, now)}, for 7 days. It runs with that agent's permissions, unattended.`,
            level: 'warning',
            action: { name: 'mod.open', args: { name: MOD } },
          });
        }
      }
      await exec('rm', ['-f', path]);
    }
  }

  // What the sidebar's Schedules row shows. Setting it redraws every mod, so only when it changed.
  publish(tasks) {
    const count = buildRows(tasks, this.scan, Date.now()).filter(r => r.state === 'active').length;
    const attention = tasks.some(t => t.runs?.[0]?.result === 'failed' || t.pausedBy === 'failures');
    const old = shared(SUMMARY);
    if (old?.count !== count || old?.attention !== attention) setShared(SUMMARY, { count, attention });
  }

}
