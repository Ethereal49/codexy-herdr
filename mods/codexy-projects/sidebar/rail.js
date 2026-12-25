import { div } from 'gpui-kit';
import { v_flex, h_flex } from 'gpui-base';
import { run, shared } from 'herdr';
import { sessionLead, sessionName, agentName, topStatus } from '../model.mjs';
import { config, save } from '../preferences.js';
import { STATUS_WORD, icon, programIcon, HERE, sessionIcon, statusBadge } from '../widgets.js';
import SectionTabs, { focus } from '../desk/tabs.js';
import { deskPage, openInbox, expandSidebar, toggleActivity } from '../desk/pages.js';
import { KIND } from '../sessions/titles.js';
import { popup, newSession } from '../dialogs/open.js';
import { sessionClick } from './rows.js';

export function renderRail(view, t, tree, items, ps, overrides) {
  const c = config(), colors = shared('space.colors') ?? {};
  const tool = (id, glyph, tip, fn) => h_flex().id(id).size(32).flex_none().items_center().justify_center().rounded(8)
    .cursor_pointer().tooltip(tip).text_color(t.muted).hover(el => el.bg(t.hover).text_color(t.foreground)).on_click(fn).child(icon(glyph, 17));
  const label = text => div().flex_1().min_w(0).truncate().child(text);
  const line = id => h_flex().id(id).h(27).flex_none().rounded(6).items_center().pr(5).gap(5)
    .text_color(t.foreground).cursor_pointer().hover(el => el.bg(t.hover));

  // Use the physical tab for membership even when the agent is pinned or its history row replaced it.
  const groups = new Map(tree.sections.map(({ section }) => [section.id, new Map()]));
  for (const [section, entries] of items) {
    for (const { group, closed } of entries) {
      if (closed) groups.get(section).set('closed:' + closed.folder, { closed, tabs: [] });
      for (const { row } of group ?? []) {
        const project = { row, parent: group[0].row.w.id, tabs: [] };
        groups.get(section).set(row.w.id, project);
        for (const tab of row.w.tabs) {
          const target = groups.get(c.filedTabs?.[tab.id]) ?? groups.get(overrides[tab.id]) ?? groups.get(section);
          if (!target.has(row.w.id)) target.set(row.w.id, { ...project, filed: true, tabs: [] });
          target.get(row.w.id).tabs.push(tab);
        }
      }
    }
  }
  const rows = [];
  for (const { section } of tree.sections) {
    const projects = groups.get(section.id), key = 'rail-section-' + section.id;
    const folded = view.foldedRows.has(key);
    rows.push(line(key).pl(5).mt(5).text_size(11.5).font_semibold().text_color(t.accent)
      .tooltip(section.name).on_click((_e, cx) => {
        if (folded) view.foldedRows.delete(key); else view.foldedRows.add(key);
        cx.notify();
      })
      .child(icon('layers', 14)).child(label(section.name))
      .child(icon(folded ? 'chevron-right' : 'chevron-down', 10).text_color(t.muted)));
    if (folded) continue;
    for (const [id, { row, parent, closed, tabs, filed }] of projects) {
      const s = row?.w, name = s?.name ?? closed.name;
      const color = t[colors[id]] ?? colors[id] ?? t.ansi3;
      const path = section.name + ' · ' + name;
      rows.push(line(filed ? key + '-' + id : 'space-' + id).pl(9).mt(2).text_size(12.5).font_semibold()
        .tooltip(path + ' · Show in sidebar')
        .on_mouse_down('right', () => popup(s ? { mode: 'project-menu', project: id } : { mode: 'closed-menu', project: { name, folder: closed.folder } }))
        .on_click(() => {
          const cfg = config();
          delete cfg.activity;
          cfg.folded[section.id] = false;
          if (s) cfg.folded[id] = cfg.folded[parent] = false;
          else cfg.opened = { ...cfg.opened, [id]: true };
          save(cfg); expandSidebar();
        })
        .child(icon(row?.tree ? 'branch' : 'folder', 15).text_color(color)).child(label(name)));
      for (const tab of tabs) {
        const entries = tree.entries.filter(e => e.a.tab === tab.id);
        const pane = ps.find(p => p.tab === tab.id && view.sessions.sessionOf[p.terminal]) ?? sessionLead(tab, ps);
        const attached = view.sessions.attachedProgram(pane);
        if (!entries.length && !attached && (!pane?.program?.agent || tab.settled)) continue;
        for (const entry of entries.length ? entries : [null]) {
          const a = entry?.a, program = a?.program ?? attached ?? pane?.program;
          const app = a?.app ?? program?.key;
          const tool = program?.icon ? program : KIND[app === 'antigravity' ? 'agy' : app === 'claude-code' ? 'claude' : app] ?? program;
          const title = entries.length > 1 ? agentName(a) : sessionName(tab, ps);
          const status = entry ? topStatus(entry.statuses) : view.sessions.states[view.sessions.sessionOf[pane.terminal]] ?? tab.status;
          const active = a ? a.focused : s.active && tab.active;
          const tip = [path, tool?.key === 'antigravity' ? 'AGY' : tool?.name, title, STATUS_WORD[status]].filter(Boolean).join(' · ');
          rows.push(line('rail-' + (a?.address ?? pane.terminal)).pl(19).text_size(12)
            .tooltip(tip).accessibility_label(tip).when(active, el => el.bg(t.selected))
            .on_mouse_down('right', () => SectionTabs.openMenu(tab.id, id, a?.address ?? (ps.filter(p => p.tab === tab.id).length === 1 ? pane?.terminal : undefined)))
            .on_click((e,cx) => sessionClick(view, e,{title,address:a?.address ?? pane.terminal},()=>{
              if (a) focus(a, cx);
              else SectionTabs.select(tab.id);
            }))
            .child(sessionIcon(t, programIcon(tool, 16, t.foreground) ?? icon('terminal', 15).text_color(t.muted), HERE))
            .child(label(title)).when(Boolean(status) && status !== 'idle', el => el.child(statusBadge(t, { status }, true))));
        }
      }
    }
  }
  return v_flex().id('projects-rail').size_full().min_h(0).bg(t.chrome)
    .child(h_flex().justify_center().gap(1).flex_none().pb(5).border_b(1).border_color(t.border)
      .child(tool('rail-new', 'square-pen', 'New session', () => newSession(view.sessions.index)))
      .child(tool('rail-pr','inbox','PR Inbox',openInbox).when(deskPage()==='pr-inbox', el=>el.bg(t.selected).text_color(t.accent)))
      .child(tool('rail-search', 'search', 'Search', () => run('mod.open', { name: 'picker' })))
      .child(tool('rail-activity', 'activity', 'Activity view   ⌥⌘U', () => toggleActivity()).when(c.activity, el => el.bg(t.accent + '26').text_color(t.accent))))
    .children(view.retryActions(t))
    .child(v_flex().id('rail-projects').flex_1().min_h(0).px(5).pb(12).overflow_y_scrollbar().children(rows));
}
