import { div, image } from 'gpui-kit';
import { h_flex } from 'gpui-base';
import { spaces, panes, focused, theme, run, layout, nextCommand } from 'herdr';
import { sessionName } from '../model.mjs';
import { config } from '../preferences.js';
import { icon, stop } from '../widgets.js';
import SectionTabs from './tabs.js';
import { deskPage, toggleHome, sidebarWidth, toggleSidebar, toggleActivity } from './pages.js';
import { linkedPanes } from '../sessions/titles.js';
import { popup } from '../dialogs/open.js';

export default class Navigation {
  init(_, cx) {
    cx.spawn(async cx => {
      for (;;) {
        const command = await nextCommand();
        if (command === 'back' || command === 'forward') {
          this.navigate(command === 'back' ? -1 : 1);
          cx.notify();
        }
      }
    });
  }
  // Observe actual pane focus. A folder fold, background tick or title update is not a visit.
  observeDesk() {
    const page = deskPage(), f = focused(), ps = panes();
    this.visits ??= [];
    const here = this.visits[this.cursor];
    const current = page === 'work-body'
      ? ps.find(p => p.pane === f?.pane) : null;
    if (page === 'work-body' && !current) return;
    const visit = current ? { page, pane: current.pane, terminal: current.terminal } : { page };
    if (here?.page === page && here.pane === visit.pane && here.terminal === visit.terminal) return;
    this.visits.splice((this.cursor ?? -1) + 1);
    this.visits.push(visit);
    if (this.visits.length > 100) this.visits.shift();
    this.cursor = this.visits.length - 1;
  }
  neighbor(step) {
    const ps = linkedPanes(), tabs = spaces().flatMap(s => s.tabs);
    for (let i = this.cursor + step; i >= 0 && i < this.visits.length; i += step) {
      const visit = this.visits[i];
      const here = this.visits[this.cursor];
      if (here.page === visit.page && here.pane === visit.pane && here.terminal === visit.terminal) continue;
      if (visit.page !== 'work-body') return { ...visit, i, title: {home:'Home','pr-inbox':'PR Inbox','schedules-page':'Schedules'}[visit.page] };
      const pane = ps.find(p => p.pane === visit.pane && p.terminal === visit.terminal);
      if (!pane) continue;
      const tab = tabs.find(tab => tab.id === pane.tab);
      return { ...visit, i, tab: pane.tab, title: tab ? sessionName(tab, ps) : pane.name || pane.title || 'Session' };
    }
  }
  navigate(step) {
    const target = this.neighbor(step);
    if (!target) return;
    this.cursor = target.i;
    if (target.pane) {
      SectionTabs.open(target.tab);
      run('pane.focus', { pane: target.pane });
    }
    if (deskPage() !== target.page) run('layout.select', { stack: 'desk', child: target.page });
  }
  render() {
    const t = theme();
    this.observeDesk();
    const width = sidebarWidth(layout()), narrow = width < 160, activity = config().activity;
    const button = (id, x, y, tip, fn, size=32) => h_flex().id(id).absolute().left(x).top(y).size(size).rounded(size/2)
      .items_center().justify_center().tooltip(tip).accessibility_label(tip).on_mouse_down('left', stop)
      .text_color(fn ? t.muted : t.dim).when(!fn, el => el.opacity(.5))
      .when(Boolean(fn), el => el.cursor_pointer().hover(s => s.bg(t.hover).text_color(t.foreground)).on_click(fn));
    const arrow = step => {
      const target = this.neighbor(step), back = step < 0, label = back ? 'Back   ⌃⌘[' : 'Forward   ⌃⌘]';
      const compact = width < 194;
      const x = compact && !narrow ? width - (back ? 48 : 24) : width - (back ? (narrow ? 59 : 78) : (narrow ? 31 : 41));
      return button(back ? 'go-back' : 'go-forward', x, narrow ? 52 : compact ? 9 : 5,
        target ? label + ' · ' + target.title : label, target && (() => this.navigate(step)), narrow ? 26 : compact ? 24 : 32)
        .child(icon(back ? 'chevron-left' : 'chevron-right', 17));
    };
    return div().id('herdr-brand').size_full().relative().bg(t.chrome)
      .on_window_mouse_up('back', () => this.navigate(-1))
      .on_window_mouse_up('forward', () => this.navigate(1))
      .child(button('sidebar-toggle',80,5,narrow ? 'Expand sidebar' : 'Collapse sidebar',toggleSidebar).child(icon('sidebar',18)))
      .child(arrow(-1)).child(arrow(1))
      .child(button('herdr-icon',6,49,'Home',toggleHome).child(image('frame/welcome/herdr.png').size(21).rounded(5)))
      .child(h_flex().id('herdr-menu').absolute().top(49).left(38).h(32).gap(5).items_center().rounded(6)
        .text_size(narrow ? 13 : width < 200 ? 14 : 18).font_semibold().text_color(t.foreground).on_mouse_down('left',stop)
        .cursor_pointer().tooltip('Workspace menu').hover(el=>el.bg(t.hover))
        .on_click(() => popup({mode:'workspace-menu'})).child('Herdr')
        .when(width >= 200,el=>el.child(icon('chevron-down',14).text_color(t.muted))))
      .when(!narrow,el=>el.child(button('toggle-activity',width-78,49,(activity ? 'Projects' : 'Activity')+' view   ⌥⌘U',toggleActivity)
        .when(activity,b=>b.bg(t.accent+'38').text_color(t.accent)).child(icon('activity',17)))
        .child(button('header-search',width-41,49,'Search   ⌘P',()=>run('mod.open',{name:'picker'})).child(icon('search',17))));
  }
}
