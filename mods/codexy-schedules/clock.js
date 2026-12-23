import { clockTime, describeSchedule } from './calendar.mjs';
import { agentFor } from './targets.mjs';
import { decide, inFlight, newTask, settle, skip, taskError, usesQueue } from './tasks.mjs';
import { checking, exec, readTextFile, notify } from 'herdr';
import { MOD } from './profile.mjs';
import { change, INBOX, load, removeTask, scan, update, withReplies } from './store.js';
import { deliver, pendingFor, recover } from './delivery.js';
import { liveAgents, publish, visible } from './live.js';

const TICK = 30000, SCAN_EVERY = 120000;

async function nameOf(thread) {
  try { return (await scan('thread', thread)).name; } catch { return null; }
}

export default class Clock {
  init(cx) {
    if (checking()) return;
    this.scan = null;
    this.scannedAt = 0;
    cx.spawn(async cx => {
      await exec('mkdir', ['-p', INBOX()]);
      await this.tick(cx);
    });
    cx.timer.every(TICK, cx => { cx.spawn(cx => this.tick(cx)); });
  }

  async tick(cx) {
    if (this.ticking) return;
    this.ticking = true;
    try {
      await this.takeInbox();
      const now = Date.now();
      const { tasks } = await load();
      await this.housekeep(tasks, now);
      for (const t of tasks) await this.step(t, cx);
      if (visible()) {
        this.scannedAt = 0;
        return;
      }
      if (now - this.scannedAt >= SCAN_EVERY) {
        this.scannedAt = now;
        this.scan = await scan('all').catch(e => ({ ...this.scan, errors:[String(e)] }));
      }
      publish(await withReplies((await load()).tasks, true), this.scan);
    } catch (e) {
      console.log(`schedules: ${e}`);
    } finally {
      this.ticking = false;
    }
  }

  async housekeep(tasks, now) {
    for (const t of tasks) if (inFlight(t) && t.runs[0].receipt) await recover(t);
    const stale = t => t !== settle(t, now) || decide(t, now, null, 0).action === 'expire';
    if (!tasks.some(stale)) return;
    await change(list => list.map(t => {
      const settled = settle(t, now);
      return decide(settled, now, null, 0).action === 'expire' ? { ...settled, status: 'expired' } : settled;
    }));
  }

  async step(t, cx) {
    const now = Date.now();
    const initial = decide(t, now, null, 0).action;
    if (initial !== 'deliver' && initial !== 'skip') return;
    const checkQueue = initial === 'deliver' && usesQueue(t);
    const name = (checkQueue ? await nameOf(t.thread) : null) ?? t.threadName ?? null;
    if (name !== (t.threadName ?? null)) await update(t.id, x => ({ ...x, threadName: name }));
    const agent = agentFor(t, liveAgents(), name);
    const pending = checkQueue ? await pendingFor(t.thread) : 0;
    const { action, reason } = decide(t, now, agent, pending);
    const current = x => x.nextRunAt === t.nextRunAt && x.status === 'active';
    if (action === 'deliver') await deliver(t.id,cx);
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
        const removed = await removeTask(entry.id);
        notify({ title: removed ? 'An agent deleted a schedule' : 'Schedule missing or still running', body: String(entry.id), level: removed ? 'info' : 'warning' });
      } else {
        error = error ?? taskError(entry, now);
        if (error) notify({ title: 'A schedule from an agent was refused', body: `${name}: ${error}`, level: 'error' });
        else {
          const { thread, name: title, schedule, prompt, cwd, terminal } = entry;
          const task = newTask({ thread, name: title, schedule, prompt, cwd, terminal, threadName: await nameOf(thread), createdBy: 'agent' }, now, id);
          await change(tasks => tasks.some(t => t.id === id) ? null : [...tasks, task]);
          notify({
            title: `An agent scheduled: ${task.name}`,
            body: `${describeSchedule(task.schedule)}, next at ${clockTime(task.nextRunAt, now)}. No end date. It runs with that agent's permissions, unattended.`,
            level: 'warning',
            action: { name: 'mod.open', args: { name: MOD } },
          });
        }
      }
      await exec('rm', ['-f', path]);
    }
  }

}
