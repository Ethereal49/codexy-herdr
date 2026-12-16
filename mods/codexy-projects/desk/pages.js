import { svg } from 'gpui-kit';
import { h_flex } from 'gpui-base';
import { focused, theme, run, shared, setShared, layout } from 'herdr';
import { MOD, SCHEDULES } from '../profile.mjs';
import { config, save } from '../preferences.js';

const desk = () => layout()?.children?.find(n => n.id === 'work')?.children?.find(n => n.id === 'desk');
export const deskPage = () => desk()?.active ?? 'work-body';
export const onHome = () => deskPage() === 'home';
export function openInbox() {
  run('layout.select', { stack:'desk', child:'pr-inbox' });
}
export function openSchedules(status = 'all') {
  setShared(SCHEDULES + '.open', status);
  if (desk()?.children?.some(n => n.id === 'schedules-page'))
    run('layout.select', {stack:'desk', child:'schedules-page'});
  else run('mod.open', {name:SCHEDULES});
}
export function leaveHome() {
  if (deskPage() !== 'work-body') run('layout.select', { stack: 'desk', child: 'work-body' });
}
export function toggleHome() {
  run('layout.select', { stack: 'desk', child: onHome() ? 'work-body' : 'home' });
}
export class HomeTab {
  render(cx) {
    const t = theme(), active = onHome(), tab = focused()?.tab;
    if (deskPage() !== 'work-body' && this.lastTab && tab && tab !== this.lastTab) cx.timer.after(0, leaveHome);
    this.lastTab = tab;
    return h_flex().size_full().items_center().justify_center().child(h_flex().id('show-home').items_center().justify_center().w(76).h(30).gap(6)
      .rounded(8).cursor_pointer().font_medium().text_size(13).text_color(active ? t.accent : t.muted)
      .when(active, el => el.bg(t.accent + '1f')).hover(el => el.bg(t.hover).text_color(t.foreground))
      .tooltip(active ? 'Return to session' : 'Agent activity').on_click(toggleHome)
      .child(svg(`mods/${MOD}/assets/home.svg`).size(15)).child('Home'));
  }
}

export const sidebarWidth = node => node?.id === 'sidebar' ? node.size?.px ?? Infinity : Math.min(...(node?.children ?? []).map(sidebarWidth), Infinity);
export function toggleSidebar() {
  const width = sidebarWidth(layout());
  if (width < 160) return expandSidebar();
  setShared('sidebar.width', width);
  setShared('sidebar.collapsed', true);
  run('layout.resize', { id: 'sidebar', px: 138 });
}
export function expandSidebar() {
  setShared('sidebar.collapsed', false);
  run('layout.resize', { id: 'sidebar', px: shared('sidebar.width') ?? 268 });
}
export function toggleActivity() {
  const c = config();
  const collapsed = sidebarWidth(layout()) < 160;
  if (collapsed) expandSidebar();
  if (!collapsed && c.activity) delete c.activity;
  else c.activity = true;
  save(c);
}
