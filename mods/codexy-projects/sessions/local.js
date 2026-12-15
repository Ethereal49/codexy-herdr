import { panes, terminals, exec, hc, appHome, shared } from 'herdr';
import { MOD, KEY } from '../profile.mjs';
import { resolveSessions } from './identity.mjs';

// Keep reads of local agent stores off the UI thread.
export async function readIndex(...args) {
  const r = await exec('python3', ['-I', `${appHome()}/mods/${MOD}/importer.py`, ...args]);
  if (r.code !== 0) throw new Error(r.stderr.trim().split('\n').pop() || `importer exited ${r.code}`);
  return JSON.parse(r.stdout);
}
export async function terminalDetail(address) {
  const result = await hc(['get', address, '--json']);
  if (result.code) throw new Error('Terminal unavailable');
  const out = JSON.parse(result.stdout);
  return out.terminal ?? out;
}
export async function localDetails(force) {
  const shown = new Set(panes().map(p => p.terminal));
  const local = terminals().filter(k => k.state === 'live' && !k.address.includes('/') && shown.has(k.address));
  const missing = new Map();
  const details = await Promise.all(local.map(async k => {
    if (k.address !== force && k.pid && k.foreground?.pid && Array.isArray(k.foreground.argv)) return k;
    try { return await terminalDetail(k.address); }
    catch {
      if (terminals().some(t => t.address === k.address && t.state === 'live')) missing.set(k.address,k);
    }
  }));
  return { details: details.filter(Boolean), missing };
}
export const bindingsKey = KEY + '.bindings';
export const sessionOptions = index => ({ links:index?.links, previous:shared(bindingsKey) ?? {} });
export async function currentTarget(address, id) {
  const index = await readIndex('resolve');
  const { details, missing } = await localDetails(address);
  if (missing.size || resolveSessions(index.running, details, index.sessions, sessionOptions(index)).here[id] !== address) return null;
  return details.find(k => k.address === address);
}
