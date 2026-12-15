import { panes, shared, setShared } from 'herdr';
import { KEY } from './profile.mjs';
import { defaults, homeSection, projectFolder } from './model.mjs';

export const config = () => shared(KEY) ?? defaults();
export const save = value => setShared(KEY, value);
export const SORTS = [
  { id: 'manual', label: 'Manual order', icon: 'sort' },
  { id: 'priority', label: 'Priority', icon: 'clock' },
];

export function projectFolders() {
  const c = config(), ps = panes();
  return s => c.folders[s.id] || projectFolder(s, ps);
}
export function mark(key, on) {
  if (!key) return;
  const c = config();
  if (Boolean(c.unread?.[key]) === on) return;
  c.unread ??= {};
  if (on) c.unread[key] = true;
  else delete c.unread[key];
  save(c);
}
export function pinSaved(s) {
  const c = config();
  c.historyPins = {...c.historyPins,[s.id]:!s.pinned};
  save(c);
}

export function shareMap(suffix, value) {
  const key = KEY + '.' + suffix, previous = shared(key) ?? {};
  const keys = Object.keys(value);
  if (keys.length !== Object.keys(previous).length || keys.some(k => value[k] !== previous[k])) setShared(key, value);
}

export const homeName = c => c.sections.find(s => s.id === homeSection(c))?.name;
