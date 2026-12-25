import { KEY, CLAUDE_ARGS, AGY_ARGS } from '../profile.mjs';
import { placeOf } from '../model.mjs';
import { resumeFlag } from './identity.mjs';
import { projectsOf } from './history.mjs';

const profileArgs = { claude: CLAUDE_ARGS, agy: AGY_ARGS };
export const resumeArgv = ({ kind, id }) => [kind, ...(profileArgs[kind] ?? []), resumeFlag[kind], id];

const slotName = (id, slot) => {
  const compact = id.replaceAll('-', '');
  return slot ? 'c' + slot.toString(16).padStart(3,'0') + compact.slice(4) : compact;
};

// A switched terminal can still own the original core name, tab and space.
export function conversationSlot(id, space, terminals, spaces) {
  const used = new Set(terminals.filter(k => k.state === 'live').flatMap(k => [k.name,k.labels?.['herdr.tab'],k.labels?.['herdr.space']]));
  for (const w of spaces) {
    used.add(w.id);
    for (const t of w.tabs) used.add(t.id);
  }
  for (let slot = 0; slot <= 0xfff; slot++) {
    const name = slotName(id, slot), tab = 'tb' + name;
    if (!used.has(name) && !used.has(tab) && (space || !used.has('sp' + name))) return { space:space ?? 'sp' + name, tab, slot };
  }
  throw new Error('No available session name');
}

export function managedId(k) {
  const id = k.labels?.[KEY], slot = Number(k.labels?.[KEY + '.slot'] ?? 0);
  if (typeof id !== 'string' || !id || k.state !== 'live' || k.address.includes('/') ||
      !Number.isInteger(slot) || slot < 0 || slot > 0xfff || k.name !== slotName(id,slot) ||
      (slot && k.labels['herdr.tab'] !== 'tb' + k.name)) return null;
  const argv = k.argv, kind = argv?.[0];
  if (!Array.isArray(argv) || typeof kind !== 'string' || !Object.hasOwn(resumeFlag, kind)) return null;
  // Older history tabs started without profile arguments.
  const expected = argv.length === 3 ? [kind, resumeFlag[kind], id] : resumeArgv({ kind, id });
  return argv.length === expected.length && expected.every((arg,i) => argv[i] === arg) ? id : null;
}

export function conversationArgs(s, space, tab, slot = 0) {
  const name = slotName(s.id,slot);
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(s.id) || name.length > 32 || !Object.hasOwn(resumeFlag, s.kind)) throw new Error('Invalid session');
  return ['run', '--json', '--bg', '--rm', '--no-parent', '--name', name, '--cwd', s.cwd,
    ...(slot ? ['--label', KEY + '.slot=' + slot] : []),
    '--label', KEY + '=' + s.id, '--label', 'herdr.space=' + space, '--label', 'herdr.tab=' + tab, '--', ...resumeArgv(s)];
}

export function reporting(k) {
  const app = k.report?.app ?? k.status?.app;
  return k.reported && app && (app === k.argv?.[0] || (app === 'claude-code' && k.argv?.[0] === 'claude')
    || (app === 'antigravity' && k.argv?.[0] === 'agy'));
}

export function idleCandidate(k, a, terms, focus) {
  return !!managedId(k) && a?.address === k.address && a.status === 'idle' && k.status === 'idle' && reporting(k) &&
    !a.pinned && !a.focused && !k.selection && focus?.tab !== a.tab && focus?.terminal !== k.address && focus?.shown !== k.address &&
    !terms.some(t => t.state === 'live' && t.parent === k.address);
}

// A non-empty or unrecognised editor may hold a draft. Never guess from 'idle' alone.
export function emptyPrompt(screen) {
  const lines = screen.trimEnd().split('\n').slice(-10).map(line => line.trim());
  const i = lines.findLastIndex(line => /^[›❯]/.test(line));
  if (i < 0 || !/^[›❯]$/.test(lines[i])) return false;
  const next = lines.slice(i + 1).find(Boolean);
  return !next || /^─{5,}$/.test(next);
}

// What opening a project or a session runs. A new space joins its section when it appears.
export function openProject(project, config) {
  return { adding: { [project.folder]: placeOf(config, project.folder) }, commands: [['space.new', { name: project.name, folder: project.folder, machine: '' }]] };
}
export function openSession(s, { config, index, homes }) {
  const argv = resumeArgv(s);
  const tab = s.title.slice(0, 60), home = homes.get(s.project);
  if (home) return { commands: [['space.select', { id: home }], ['tab.new', { space: home, folder: s.cwd, name: tab, argv }]] };
  const project = projectsOf(index, config).find(p => p.folder === s.project);
  const section = project ? placeOf(config, project.folder) : config.imports?.[s.section] ?? 'projects';
  return { adding: { [s.cwd]: section }, commands: [['space.new', { name: project?.name ?? s.cwd.split('/').filter(Boolean).pop(), folder: s.cwd, tab, argv, machine: '' }]] };
}
