import { View, div } from 'gpui-kit';
import { terminals, hc, appHome, readTextFile, writeTextFile, checking, shared } from 'herdr';
import { JOURNAL, KEY } from './profile.mjs';
import { isShell, kindOf, replacementCommand, sameShell } from './policy.mjs';
import { agyLocks, identify, needsPiFallback } from './providers.js';

const file = () => `${appHome()}/data/${JOURNAL}`;

async function shellState(t) {
  const r = await hc(['get', t.address, '--json']);
  if (r.code !== 0 || !r.stdout) return null;
  const data = JSON.parse(r.stdout);
  return sameShell(t, data.terminal ?? data);
}

export default class AgentResume extends View {
  init(_props, cx) {
    if (checking()) return;
    const poll = cx => cx.spawn(() => this.tick());
    poll(cx);
    cx.timer.every(5000, poll);
  }

  async load() {
    this.snapshot = await readTextFile(file());
    return JSON.parse(this.snapshot ?? '{}');
  }

  async save() {
    const text = JSON.stringify(this.seen, null, 1);
    await writeTextFile(file(), text, this.snapshot ?? null);
    this.snapshot = text;
    this.dirty = false;
  }

  set(address, record) {
    if (this.seen[address] === record) return;
    if (record) this.seen[address] = record;
    else delete this.seen[address];
    this.dirty = true;
  }

  async tick() {
    if (this.busy) return;
    this.busy = true;
    try {
      this.seen ??= await this.load();
      const local = terminals().filter(t => t.state === 'live' && t.pid && !t.address.includes('/'));
      const context = { local, agy:await agyLocks(local), bindings:shared(KEY + '.bindings') ?? {} };
      for (const t of local) await this.observe(t, context);
      if (this.dirty) await this.save();
    } catch (e) {
      this.seen = undefined;
      this.dirty = false;
      console.log(`Agent resume: ${e}`);
    } finally {
      this.busy = false;
    }
  }

  async observe(t, context) {
    const kind = kindOf(t), rec = this.seen[t.address];
    if (kind === 'pi' || (!kind && rec?.kind === 'pi')) {
      if (this.piFallback == null || (this.piFallback && !kind && rec.pid !== t.pid && isShell(t))) {
        this.piFallback = await needsPiFallback();
      }
      if (!this.piFallback) return this.set(t.address);
    }
    if (kind) return this.set(t.address, await identify(t, kind, rec, context));
    if (!rec || !t.foreground?.name) return;
    const command = replacementCommand(t, rec);
    if (!command) return this.set(t.address);
    // Claim the replacement PID before sending. Another layout can see the same shell.
    this.set(t.address, rec.kind === 'pi' ? null : { ...rec, pid:t.pid, created_ms:t.created_ms, fg:undefined });
    await this.save();
    const ready = await shellState(t).catch(() => null);
    if (!ready) return this.set(t.address, ready === null ? rec : null);
    const result = await hc(['send', t.address, command]);
    if (result.code !== 0) this.set(t.address);
  }

  render() { return div(); }
}
