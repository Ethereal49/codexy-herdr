import { readFileSync } from 'node:fs';
import { createRequire, registerHooks } from 'node:module';

const require = createRequire(import.meta.url);
const mods = new URL('../mods/', import.meta.url);
const platform = new Set(['herdr', 'gpui-kit', 'gpui-base', 'fs/promises']);
let instance = 0;

// Give each fixture its own module cache. Node links the real relative imports.
export function loadMod(file, host) {
  const entry = '#fixture-' + ++instance;
  const base = new URL('fixture-' + instance + '/', import.meta.url).href;
  const hooks = registerHooks({
    resolve(spec, ctx, next) {
      if (spec === entry) return { url: base + file, format: 'module', shortCircuit: true };
      if (!ctx.parentURL?.startsWith(base)) return next(spec, ctx);
      const url = platform.has(spec) ? base + 'host' : new URL(spec, ctx.parentURL).href;
      return { url, format: 'module', shortCircuit: true };
    },
    load(url, ctx, next) {
      if (!url.startsWith(base)) return next(url, ctx);
      const source = url === base + 'host'
        ? 'export const { ' + Object.keys(host).join(', ') + ' } = globalThis.herdrFixture;'
        : readFileSync(new URL(url.slice(base.length), mods), 'utf8');
      return { source, format: 'module', shortCircuit: true };
    },
  });
  globalThis.herdrFixture = host;
  try { return require(entry); }
  finally {
    hooks.deregister();
    delete globalThis.herdrFixture;
  }
}
