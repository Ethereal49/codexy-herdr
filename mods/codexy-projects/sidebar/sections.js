import { div } from 'gpui-kit';
import { h_flex } from 'gpui-base';
import { spaces, run } from 'herdr';
import { topStatus, moved, landingIndex } from '../model.mjs';
import { looseItems } from './tree.mjs';
import { openProject } from '../sessions/launch.mjs';
import { config, save } from '../preferences.js';
import { icon, stop, hoverable, toolButton, rollup } from '../widgets.js';
import { popup, addProject, start } from '../dialogs/open.js';
import { gitTail } from './navigator.js';
import { looseRows, projectSessions, historyList } from './rows.js';

// A project with no space yet: quiet until it's opened or a session in it is resumed.
function closedRows(view, t, p, ctx, archived = false, section = null) {
  const key = `closed:${p.folder}`, open = Boolean(ctx.config.opened?.[key]), n = p.sessions.length;
  const menu = () => popup({ mode: 'closed-menu', project: { folder: p.folder, name: p.name } });
  const row = hoverable(view.pointer, h_flex().id(key).h(30).flex_none().mt(2).pl(4).pr(8).rounded(7).items_center().text_color(t.foreground).cursor_pointer(), key)
    .hover(el => el.bg(t.hover)).tooltip(p.folder)
    .on_click(() => { if (!view.pointer.suppressClick) view.toggleOpened(key); })
    .when(!archived, el => view.pointer.holds(el.on_mouse_down('right', menu), { kind: 'project', key: p.folder, group: p.folder, folder: p.folder, section, from: `project-block:${p.folder}`, label: p.name }))
    .child(div().w(20).h(30).flex_none().flex().items_center().justify_center().text_color(t.dim).child(icon(open ? 'chevron-down' : 'chevron-right', 11)))
    .child(icon('folder', 15).mr(7).text_color(t.dim))
    .child(div().flex_1().min_w(0).truncate().text_size(13).font_medium().child(p.name));
  const tail = view.pointer.hovered === key
    ? row.child(archived ? toolButton(`unarchive-${key}`, 'unarchive', () => view.archiveProject(p.folder, false), 'Unarchive') : toolButton(`options-${key}`, 'more', menu, 'Project options'))
      .child(toolButton(`new-${key}`, 'square-pen', () => start(openProject(p, config())), 'Open project'))
    : row.when(n > 0, el => el.child(div().flex_none().ml(6).text_size(11).text_color(t.dim).child(String(n))));
  if (!open) return [tail];
  if (!n) return [tail, div().id(`none-${key}`).pl(45).py(5).text_size(12).text_color(t.dim).child('No sessions')];
  return [tail, ...projectSessions(view, t, key, null, [], p.sessions, 0, ctx)];
}
// Out of the way but still there: folded at the bottom, each row resumable.
export function archivedRows(view, t, archived, ctx) {
  const n = archived ? archived.projects.length + archived.sessions.length : 0;
  if (!n) return [];
  const open = Boolean(config().opened?.archived);
  const head = h_flex().id('section-archived').h(28).flex_none().mt(14).pl(8).pr(12).gap(5).rounded(7).items_center().cursor_pointer().text_size(12).font_medium().text_color(t.muted)
    .hover(s => s.text_color(t.foreground)).on_click(() => view.toggleOpened('archived'))
    .child(div().child('Archived')).child(icon(open ? 'chevron-down' : 'chevron-right', 11).text_color(t.dim)).child(div().flex_1())
    .child(div().flex_none().text_size(11).text_color(t.dim).child(String(n)));
  if (!open) return [head];
  return [head, ...archived.projects.flatMap(p => closedRows(view, t, p, ctx, true)), ...historyList(view, t, 'archived', archived.sessions, 8, ctx, true)];
}
export function sectionRows(view, t, entry, first, ctx) {
  const { section, count, top } = entry, c = ctx.config, folded = c.folded[section.id], key = `section:${section.id}`;
  const inSection = looseItems(entry, ctx.priority ? [] : c.order?.sessions), looseIds = inSection.map(i => i.key);
  const over = view.pointer.drop?.key === `head:${section.id}`;
  const head = view.pointer.landsInSection(view.pointer.holds(hoverable(view.pointer, h_flex().id(`section-${section.id}`).h(28).mt(first ? 4 : 14).pl(8).pr(4).gap(5).rounded(7).items_center().cursor_pointer(), key), { kind: 'section', id: section.id, from: key, label: section.name }), section.id, looseIds, ctx)
    .when(over, el => el.bg(t.selected))
    .on_click(() => { if (!view.pointer.suppressClick) view.toggle(section.id); })
    .child(div().min_w(0).truncate().text_size(12).font_medium().text_color(t.muted).child(section.name))
    .child(icon(folded ? 'chevron-right' : 'chevron-down', 11).text_color(t.dim))
    .child(div().flex_1())
    .when(folded && view.pointer.hovered !== key, el => el.child(rollup(t, count, top)))
    .when(view.pointer.hovered === key, el => el
      .child(toolButton(`section-options-${section.id}`, 'more', () => popup({ mode: 'section-menu', section: section.id, name: section.name }), 'Section options'))
      .child(toolButton(`add-${section.id}`, 'plus', () => addProject(section.id, view.sessions.index), 'Add project to this section')));
  const block = rows => [view.pointer.block(t, `section-block-${section.id}`, key, (held, after) => {
    if (held.kind !== 'section') return undefined;
    if (held.id === section.id) return null;
    return () => {
      const fresh = config(), ids = moved(fresh.sections.map(s => s.id), held.id, section.id, after);
      save({ ...fresh, sections: ids.map(id => fresh.sections.find(s => s.id === id)) });
    };
  }).children(rows)];
  if (folded) return block([head]);
  const items = ctx.items.get(section.id), loose = looseRows(view, t, section.id, inSection, ctx);
  if (!items.length && !loose.length) return block([head, view.pointer.landsInSection(div().id(`empty-${section.id}`).pl(8).py(6).text_size(12).text_color(t.dim), section.id, looseIds, ctx).child('No projects')]);
  return block([head, ...items.map(item => projectBlock(view, t, item, section.id, ctx)), ...loose]);
}
// One place in a section's order: a closed project, or a checkout with its worktrees.
function projectBlock(view, t, item, section, ctx) {
  const key = `project-block:${item.key}`, c = ctx.config;
  const rolled = list => ({ count: list.reduce((sum, p) => sum + p.count, 0), top: topStatus(list.map(p => p.top)) });
  const lead = item.group?.[0], hidden = lead && c.folded[lead.row.w.id] && !lead.row.tree;
  const rows = item.closed ? closedRows(view, t, item.closed, ctx, false, section)
    : hidden ? projectRows(view, t, lead, section, ctx, rolled(item.group), item.key)
    : item.group.flatMap(p => projectRows(view, t, p, section, ctx, rolled([p]), item.key));
  return view.pointer.block(t, key, key, (held, after) => {
    if (held.kind === 'history') return held.filed && held.project === item.key ? () => view.unfile('filed', held.id) : undefined;
    if (held.kind === 'tab') return held.filed && item.group?.some(p => p.row.w.id === held.space) ? () => view.unfile('filedTabs', held.id) : undefined;
    if (held.kind !== 'project') return undefined;
    if (held.group === item.key) return held.key === item.key ? null : undefined;
    return () => view.pointer.placeProject(held, section, item.key, after, ctx);
  }).children(rows);
}
function projectRows(view, t, p, sectionId, ctx, rolled, group) {
  const { w: s, g, tree } = p.row, c = ctx.config;
  const folded = c.folded[s.id], key = `project:${s.id}`, hovered = view.pointer.hovered === key, depth = tree ? 16 : 0, own = ctx.keyOf(p.row);
  const color = t[ctx.colors[s.id]] ?? ctx.colors[s.id] ?? t.muted;
  const row = view.pointer.holds(hoverable(view.pointer, h_flex().id(`project-${s.id}`).relative().h(30).mt(2).pl(4 + depth).pr(8).rounded(7).items_center().text_color(t.foreground).cursor_pointer(), key)
    .when(s.active && folded, el => el.bg(t.selected)).when(!(s.active && folded), el => el.hover(el => el.bg(t.hover)))
    .tooltip(g?.branch ? `${s.name} · ${g.branch}` : s.name)
    .on_mouse_down('right', () => popup({ mode: 'project-menu', project: s.id })),
    { kind: 'project', key: own, group, space: s.id, section: sectionId, from: `project-block:${group}`, label: s.name })
    .on_click(() => { if (!view.pointer.suppressClick) view.toggle(s.id); })
    .child(div().id(`fold-${s.id}`).w(20).h(30).flex_none().flex().items_center().justify_center().text_color(t.dim).hover(s => s.text_color(t.foreground))
      .on_mouse_down('left', stop).on_click((_e, cx) => { cx.stop_propagation(); view.toggle(s.id); })
      .child(icon(folded ? 'chevron-right' : 'chevron-down', 11)))
    .child(icon(tree ? 'branch' : 'folder', 15).mr(7).text_color(color))
    .child(div().flex_1().min_w(0).truncate().text_size(13).font_medium().child(s.name));
  const tail = hovered
    ? row.child(toolButton(`options-${s.id}`, 'more', () => popup({ mode: 'project-menu', project: s.id }), 'Project options'))
      .child(toolButton(`new-${s.id}`, 'square-pen', () => popup({ mode: 'new-session', project: s.id, folder: c.folders[s.id] || s.folder }), 'New session'))
    : row.when(Boolean(s.machine), el => el.child(div().flex_none().ml(6).text_size(11).text_color(t.dim).child(s.machine)))
      // The name comes first: the branch gets what a wide sidebar has to spare.
      .when(Boolean(g) && ctx.wide, el => el.child(gitTail(g, tree, s.name, t).flex_none().flex_grow(0).max_w(Math.min(128, ctx.width - 200)).ml(6)))
      .when(folded, el => el.child(div().ml(6).child(rollup(t, rolled.count, rolled.top))));
  const rows = folded ? [tail] : [tail, ...projectSessions(view, t, `history:${s.id}`, s, p.sessions, p.history ?? [], depth, ctx)];
  if (!tree) return rows;
  // Worktrees reorder among themselves: they follow their checkout everywhere else.
  return [view.pointer.block(t, `worktree-block-${s.id}`, `worktree:${s.id}`, (held, after) => {
    if (held.kind !== 'project' || held.group !== group || held.key === group) return undefined;
    if (held.space === s.id) return null;
    const ids = spaces().map(k => k.id);
    return () => run('space.move', { id: held.space, index: landingIndex(ids, held.space, ids.indexOf(s.id) + (after ? 1 : 0)) });
  }).children(rows)];
}
