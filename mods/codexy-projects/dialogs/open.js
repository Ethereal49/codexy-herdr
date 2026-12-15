import { spaces, panes, run, openOverlay } from 'herdr';
import { MOD } from '../profile.mjs';
import { homeSection, projectFolder, canon } from '../model.mjs';
import { config, save, projectFolders } from '../preferences.js';
import SectionTabs from '../desk/tabs.js';

const POPUP_WIDTH = { 'project-menu': 240, 'closed-menu': 240, 'open-elsewhere': 260, 'new-session': 240 };
export const popup = p => openOverlay({ mod: MOD, kind: 'popup', width: POPUP_WIDTH[p.mode] ?? 220, props: p });
export const nameDialog = p => openOverlay({ mod: MOD, kind: 'dialog', width: 380, props: { mode: 'section', ...p } });
export const importDialog = () => openOverlay({ mod: MOD, kind: 'dialog', width: 640, height: 660, props: { mode: 'import' } });
export const worktreeDialog = p => openOverlay({ mod: 'worktree', kind: 'dialog', ...(p.action === 'open' ? { width: 560, height: 480 } : { width: 440, height: 260 }), props: p });

// Files an open project here, or opens the folder as a new project in this section.
export function addFolder(folder, section, links) {
  const ps = panes(), c = config();
  const existing = spaces().find(s => !s.machine && canon(c.folders[s.id] || projectFolder(s, ps), links) === folder);
  if (existing) { c.membership[existing.id] = section; c.folded[existing.id] = false; c.folded[section] = false; save(c); run('space.select', { id: existing.id }); }
  else {
    c.adding = { ...c.adding, [folder]: section }; save(c);
    run('space.new', { name: folder.split('/').filter(Boolean).pop(), folder, machine: '' });
  }
}
export function addProject(section, index) {
  const folderOf = projectFolders(), links = index?.links ?? {};
  openOverlay({ mod: MOD, kind: 'dialog', width: 460, height: 460, props: { mode: 'add-project', section, links,
    known: (index?.projects ?? []).map(p => ({ folder: p.folder, name: p.name })),
    open: spaces().filter(s => !s.machine).map(s => canon(folderOf(s), links)) } });
}
export function newSession(index) {
  const c = config(), s = spaces().find(s => s.active);
  if (s) popup({ mode: 'new-session', project: s.id, folder: c.folders[s.id] || s.folder });
  else addProject(homeSection(c), index);
}

export function start(spec) {
  if (spec.adding) { const c = config(); c.adding = { ...c.adding, ...spec.adding }; save(c); }
  for (const [name, args] of spec.commands) {
    if (args.argv) SectionTabs.launch(name, args);
    else run(name, args);
  }
}

export function openPreview({ title, address, past }, sessionOf, index) {
  const size = globalThis.window.viewport_size(), width = Math.min(440, size.width-28);
  const height = Math.min(640, size.height-110), session = past ?? (address && sessionOf?.[address] ?
    index?.sessions.find(s => s.id === sessionOf[address]) : null);
  openOverlay({ mod:MOD, kind:'popup', width, height, at:{ x:size.width-width-14, y:55 },
    props:{ mode:'preview', title, address, height, ...(session ? { session:{id:session.id,kind:session.kind} } : {}) } });
}
