import { div } from 'gpui-kit';
import { h_flex } from 'gpui-base';
import { spaces, run } from 'herdr';
import { sessionLead, sessionName, agentName, topStatus, kidStatus, subTree, duration, moved, landingIndex } from '../model.mjs';
import { HISTORY_FIRST, projectFeed } from './tree.mjs';
import { config, mark, pinSaved } from '../preferences.js';
import { STATUS_WORD, icon, programIcon, HERE, ELSEWHERE, sessionIcon, stop, hoverable, toolButton, statusBadge, rollup } from '../widgets.js';
import SectionTabs, { focus, peek } from '../desk/tabs.js';
import { KIND } from '../sessions/titles.js';
import { popup, openPreview } from '../dialogs/open.js';

// The fold on a row with agents under it; folded, how many, colored by the most urgent.
function foldChip(view, t, key, kids) {
  const open = !view.foldedRows.has(key), top = topStatus(kids);
  return div().id(`fold-${key}`).h(18).px(3).gap(3).flex().flex_none().items_center().rounded(4).text_size(11)
    .text_color(open ? t.dim : t[top] ?? t.dim).cursor_pointer().hover(s => s.bg(t.selected).text_color(t.foreground))
    .tooltip(open ? 'Hide agents under this one' : 'Show agents under this one')
    .on_mouse_down('left', stop)
    .on_click((_e, cx) => {
      cx.stop_propagation();
      if (open) view.foldedRows.add(key); else view.foldedRows.delete(key);
      cx.notify();
    })
    .child(icon(open ? 'chevron-down' : 'chevron-right', 11))
    .when(!open, el => el.child(String(kids.length)));
}
export function sessionClick(view, e, info, action) {
  if (view.pointer.suppressClick) return;
  if (e?.modifiers?.alt) return openPreview(info, view.sessions.sessionOf, view.sessions.index);
  const key = info.past?.id ?? view.sessions.sessionOf[info.address] ?? info.address;
  if (view.unread?.[key]) mark(key, false);
  action();
}
function unreadDot(view, t, address) {
  return view.unread?.[view.sessions.sessionOf[address] ?? address]
    ? div().size(7).rounded(4).flex_none().bg(t.accent).tooltip('Marked unread') : null;
}
function pastMenu(s) {
  popup({mode:'past-menu', id:s.id, pinned:!!s.pinned});
}
function hoverTools(view, id, menu, a, past) {
  const tools = [];
  if (a || past) {
    const target = a ?? past;
    tools.push(toolButton('pin-'+(a?.address ?? past.id),target.pinned?'pin-off':'pin',()=>{
      if (a) run('terminal.pin',{terminal:a.address,pinned:!a.pinned});
      else pinSaved(past);
      view.pointer.hovered=null;
    },target.pinned?'Unpin':'Pin to the top'));
  }
  if (id) {
    const visibility = SectionTabs.visibility(id);
    tools.push(toolButton('visibility-'+(a?.address ?? id),visibility.hidden?'plus':'minus',visibility.toggle,
      visibility.hidden?'Show in tab bar':'Hide from tab bar'));
  }
  tools.push(toolButton('options-'+(a?.address ?? past?.id ?? id),'more',menu,'More actions'));
  return h_flex().items_center().flex_none().children(tools);
}
function subRow(view, t, s, shown, x, wide) {
  const k = s.t, st = kidStatus(k, view.listed), on = k.address === shown, pic = programIcon(k.program, 14, t.foreground);
  return h_flex().id(`sub-${k.address}`).h(26).flex_none().pl(x).pr(8).rounded(7).items_center().text_size(12.5).cursor_pointer()
    .when(on, el => el.bg(t.selected)).when(!on, el => el.hover(s => s.bg(t.hover)))
    .on_click(() => peek(k.address))
    // A line runs on through its row while a sibling follows, so the tree reads as one piece.
    .children(s.lines.map(l => div().relative().self_start().mt(-4).w(9).h(l === '└' ? 17 : 26).mr(4).flex_none()
      .when(Boolean(l), el => el.border_l(1.5).border_color(t.input))
      .when(l === '└', el => el.border_b(1.5).rounded_bl(6))
      .when(l === '├', el => el.child(div().absolute().top(15.5).left(0).w(9).h(1.5).bg(t.input)))))
    .when(Boolean(pic), el => el.child(div().mr(7).child(pic)))
    .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(k.name || k.template || k.program?.name || k.address))
    .child(statusBadge(t, { status: st }, !wide));
}
// One agent. x: where its icon starts; name, more: its text; selected: draws it as the shown one.
function agentRow(view, t, e, { x, name, more, selected, shown, wide, now, menu, hold }) {
  const { a, subs } = e, key = `agent:${a.address}`, hovered = view.pointer.hovered === key, when = view.since(a);
  const pic = programIcon(a.program, 15, t.foreground) ?? icon('terminal', 15).text_color(t.muted);
  const machine = a.address.includes('/') ? a.address.split('/')[0] : null;
  const dot = unreadDot(view, t, a.address);
  const row = hoverable(view.pointer, h_flex().id(`ag-${a.address}`).h(30).flex_none().pl(x).pr(8).gap(7).rounded(7).items_center().cursor_pointer(), key)
    .when(selected, el => el.bg(t.selected)).when(!selected, el => el.hover(s => s.bg(t.hover)))
    .tooltip(more ? `${name} · ${more}` : name)
    .on_click((e, cx) => sessionClick(view, e,{title:more || name,address:a.address},()=>focus(a,cx)))
    .on_mouse_down('right', menu)
    .when(Boolean(hold), el => view.pointer.holds(el, hold))
    .child(sessionIcon(t, pic, HERE))
    .child(h_flex().flex_1().min_w(0).gap(5).items_center()
      .child(div().min_w(0).truncate().text_color(t.foreground).child(name))
      .when(Boolean(more), el => el.child(div().flex_1().min_w(0).truncate().text_color(t.dim).child(`· ${more}`))))
    .when(Boolean(machine), el => el.child(div().flex_none().text_size(10).text_color(t.dim).child(machine)))
    .when(subs.length > 0, el => el.child(foldChip(view, t, a.address, subs.map(s => kidStatus(s.t, view.listed)))))
    // Closing ends the agent, so not while it's at work. It's resumable from the archive.
    .when(hovered && Boolean(view.sessions.sessionOf?.[a.address]) && (a.status === 'idle' || a.status === 'done'), el => el.child(div().id(`archive-${a.address}`).flex_none().p(2).rounded(4).text_color(t.dim).cursor_pointer()
      .hover(s => s.bg(t.selected).text_color(t.foreground)).on_mouse_down('left', stop).tooltip('Archive and close')
      .on_click((_e, cx) => { cx.stop_propagation(); view.archiveLive(a); cx.notify(); })
      .child(icon('archive', 13))))
    .when(hovered, el => el.child(hoverTools(view, a.tab,menu,a)))
    .when(dot,el=>el.child(dot))
    .when(!hovered && wide && Boolean(when), el => el.child(div().flex_none().text_size(11).text_color(t.dim).child(duration(now - when))))
    .child(statusBadge(t, a, hovered || !wide));
  const kids = view.foldedRows.has(a.address) ? [] : subs.map(s => subRow(view, t, s, shown, x + 8, wide));
  return [row, ...kids];
}
// tab.move only reorders inside a space, so among projects a live session stays in its own.
function sessionRows(view, t, s, session, depth, ctx, list, ids) {
  const { tab } = session, key = `session:${tab.id}`;
  const hold = { kind: 'tab', id: tab.id, space: s.id, from: key, list, label: sessionName(tab, ctx.ps) };
  return [view.pointer.block(t, `session-block-${tab.id}`, key, (held, after) => {
    if (held.list !== list) return undefined;
    if (held.id === tab.id) return null;
    return () => {
      view.pointer.placeSession(held, null, moved(ids, held.id, tab.id, after));
      if (held.kind === 'tab') {
        const tabs = s.tabs.map(k => k.id);
        run('tab.move', { id: held.id, index: landingIndex(tabs, held.id, tabs.indexOf(tab.id) + (after ? 1 : 0)) });
      }
    };
  }).children(sessionLines(view, t, s, session, depth, ctx, hold))];
}
// A live session straight in a section. Its place there is this tree's own: the tab doesn't move.
function looseTab(view, t, section, { space, session }, ids, ctx) {
  const { tab } = session, key = `session:${tab.id}`;
  return view.pointer.block(t, `session-block-${tab.id}`, key, (held, after) => {
    if (held.id === tab.id) return null;
    if (!(held.kind === 'tab' || (held.kind === 'history' && held.list !== 'archived'))) return undefined;
    return () => view.pointer.placeSession(held, section, moved(ids, held.id, tab.id, after));
  }).children(sessionLines(view, t, space, session, -16, ctx, { kind: 'tab', id: tab.id, space: space.id, filed: true, list: 'loose:' + section, from: key, label: sessionName(tab, ctx.ps) }));
}
// What sits straight in a section. The limit on what shows is for past sessions: running ones always do.
export function looseRows(view, t, section, items, ctx) {
  const list = `loose:${section}`, ids = items.map(i => i.key), shown = view.shownHistory[list] ?? HISTORY_FIRST;
  let past = 0;
  const rows = items.flatMap(item => item.live ? [looseTab(view, t, section, item.live, ids, ctx)]
    : item.past.live || past++ < shown ? [historyRow(view, t, item.past, 8, ctx, list, ids)] : []);
  return [...rows, ...moreRow(view, t, list, 8, shown, past - shown)];
}
export function sessionLines(view, t, s, session, depth, ctx, hold) {
  const { tab, agents: mine } = session, ps = ctx.ps, selected = s.active && tab.active;
  const menu = () => SectionTabs.openMenu(tab.id, s.id, mine[0]?.a.address);
  const x = 24 + depth;
  if (mine.length === 1) return agentRow(view, t, mine[0], { ...ctx, x, name: sessionName(tab, ps), selected, menu, hold });
  const title = mine.length > 1 ? (tab.named ? tab.name : `Session ${tab.index}`) : sessionName(tab, ps);
  const lead = ps.find(p => p.tab === tab.id && p.terminal !== null)?.program;
  // A tab Herdr knows no agent for can still show a Claude session whose status only Claude has.
  const shown = ps.find(p => p.tab === tab.id && p.terminal && view.sessions.sessionOf?.[p.terminal]);
  const bg = mine.length === 0 && shown ? view.sessions.states?.[view.sessions.sessionOf[shown.terminal]] : null;
  // Attached, Herdr only knows the pane's program; the store knows which one it really is.
  const kind = view.sessions.attachedProgram(shown);
  const pic = mine.length > 1 ? icon('panel-right', 15).text_color(t.muted) : programIcon(kind ?? lead, 15, t.foreground) ?? icon('terminal', 15).text_color(t.muted);
  const address = shown?.terminal ?? sessionLead(tab,ps)?.terminal, dot = unreadDot(view, t,address);
  const hoverKey = 'live-'+tab.id;
  const head = hoverable(view.pointer, h_flex(),hoverKey).id(`session-${tab.id}`).h(30).flex_none().pl(x).pr(8).gap(7).rounded(7).items_center().cursor_pointer()
    .when(selected, el => el.bg(t.selected)).when(!selected, el => el.hover(el => el.bg(t.hover)))
    .text_color(t.foreground).tooltip(title)
    .on_click(e => sessionClick(view, e,{title,address},()=>SectionTabs.select(tab.id)))
    .on_mouse_down('right', menu)
    .when(Boolean(hold), el => view.pointer.holds(el, hold))
    .child(sessionIcon(t, pic, (mine.length || shown || lead?.agent) && HERE))
    .child(div().flex_1().min_w(0).truncate().child(title))
    .when(view.pointer.hovered===hoverKey, el=>el.child(hoverTools(view, tab.id,menu)))
    .when(dot,el=>el.child(dot))
    .when(Boolean(bg), el => el.child(statusBadge(t, { status: bg })))
    .when(tab.settled, el => el.child(icon('archive', 12).text_color(t.muted)))
    .when(mine.length > 1, el => el.child(foldChip(view, t, tab.id, mine.flatMap(e => e.statuses))));
  if (mine.length < 2 || view.foldedRows.has(tab.id)) return [head];
  return [head, ...mine.flatMap(e => agentRow(view, t, e, { ...ctx, x: x + 22, name: agentName(e.a), selected: e.a.focused, menu:()=>SectionTabs.openMenu(tab.id,s.id,e.a.address) }))];
}
function historyRow(view, t, s, x, ctx, list, ids, archived = false) {
  const kind = KIND[s.kind], elsewhere = Boolean(view.sessions.running[s.id]), key = `history-${s.id}`, hovered = view.pointer.hovered === key;
  const section = list.startsWith('loose:') ? list.slice(6) : null, at = view.pointer.drop?.key === key ? view.pointer.drop : null;
  // Codex asks before it resumes a thread archived there, and unarchives it if you say yes.
  const how = s.archived && s.kind === 'codex' ? 'Codex will ask to unarchive it' : kind.name;
  const hold = { kind: 'history', id: s.id, list, project: s.project, filed: Boolean(ctx.config.filed?.[s.id]), from: key, label: s.title };
  const row = hoverable(view.pointer, h_flex().id(key).relative().h(30).flex_none().pl(x).pr(8).gap(7).rounded(7).items_center().cursor_pointer().text_color(t.foreground), key);
  // A section takes sessions from anywhere; a project only its own, which is where they resume.
  const block = view.pointer.lands(row, key, (held, after) => {
    if (held.kind === 'tab') return (section || held.list === list) ? () => view.pointer.placeSession(held, section, moved(ids, held.id, s.id, after)) : undefined;
    if (held.kind !== 'history') return undefined;
    if (held.id === s.id) return null;
    if (held.list !== list && (!section || held.list === 'archived')) return undefined;
    return () => view.pointer.placeSession(held, section, moved(ids, held.id, s.id, after));
  })
    .when(Boolean(view.pointer.drop) && view.pointer.held?.from === key, el => el.opacity(0.5))
    .when(Boolean(at), el => el.child(view.pointer.dropLine(t, at.after)));
  if (s.live) {
    const { session, space } = s.live;
    return block.h_auto().pl(0).pr(0).gap(0).flex_col().items_stretch()
      .children(sessionLines(view, t, space, session, x - 24, ctx, hold));
  }
  return view.pointer.holds(block, hold).hover(el => el.bg(t.hover).text_color(t.foreground))
    .tooltip(`${s.title} · ${duration(ctx.now - s.at)} ago · ${elsewhere ? `open in another app (${kind.name})` : how}`)
    .on_click(e => sessionClick(view, e,{title:s.title,past:s},()=>view.resume(s)))
    .on_mouse_down('right',()=>pastMenu(s))
    .child(sessionIcon(t, programIcon(kind, 15, t.foreground), elsewhere && ELSEWHERE))
    .child(div().flex_1().min_w(0).truncate().child(s.title))
    .when(hovered, el => el.child(toolButton(`archive-${s.id}`, archived ? 'unarchive' : 'archive', () => view.archiveSession(s.id, !archived), archived ? 'Unarchive' : 'Archive')))
    .when(hovered && !archived,el=>el.child(hoverTools(view, null,()=>pastMenu(s),null,s)))
    .when(view.unread?.[s.id],el=>el.child(unreadDot(view, t,s.id)))
    .when(!hovered && s.pinned, el => el.child(icon('pin', 11).text_color(t.dim)))
    .when(!hovered && ctx.wide, el => el.child(div().flex_none().text_size(11).text_color(t.dim).child(duration(ctx.now - s.at))));
}
export function projectSessions(view, t, key, space, sessions, saved, depth, ctx) {
  const limit = view.shownHistory[key] ?? HISTORY_FIRST;
  const { rows, more } = projectFeed(sessions, saved, ctx, limit);
  const ids = rows.map(item => item.key);
  const children = rows.flatMap(({ session, past }) => session
    ? sessionRows(view, t, space, session, depth, ctx, key, ids)
    : [historyRow(view, t, past, depth + 24, ctx, key, ids)]);
  return [...children, ...moreRow(view, t, key, 24 + depth, limit, more)];
}
export function historyList(view, t, key, sessions, x, ctx, archived = false) {
  const shown = view.shownHistory[key] ?? HISTORY_FIRST;
  const ids = sessions.map(s => s.id);
  let past = 0;
  const rows = sessions.filter(s => s.live || past++ < shown);
  if (ctx.priority) rows.sort((a, b) => (b.live?.session.urgency ?? 0) - (a.live?.session.urgency ?? 0));
  return [...rows.map(s => historyRow(view, t, s, x, ctx, key, ids, archived)), ...moreRow(view, t, key, x, shown, past - shown)];
}
function moreRow(view, t, key, x, shown, rest) {
  if (rest <= 0) return [];
  const step = Math.max(shown, HISTORY_FIRST);
  return [h_flex().id(`more-${key}`).h(26).flex_none().pl(x + 21).pr(8).rounded(7).items_center().cursor_pointer().text_size(12).text_color(t.dim)
    .hover(el => el.bg(t.hover).text_color(t.muted))
    .on_click((_e, cx) => { view.shownHistory[key] = shown + step; cx.notify(); })
    .child(rest > step ? `Show ${step} more of ${rest}` : `Show ${rest} more`)];
}
export function pinnedRows(view, t, tree, ctx) {
  const c = config(), open = !c.folded.pinned, tabs = spaces().flatMap(s => s.tabs);
  const head = h_flex().id('section-pinned').h(28).mt(4).pl(8).pr(4).gap(5).items_center().text_size(12).font_medium().text_color(t.muted).cursor_pointer()
    .hover(s => s.text_color(t.foreground)).on_click(() => view.toggle('pinned'))
    .child(div().child('Pinned')).child(icon(open ? 'chevron-down' : 'chevron-right', 11)).child(div().flex_1())
    .when(!open, el => el.child(rollup(t, tree.pinned.length, topStatus(tree.pinned.flatMap(e => e.statuses)))));
  if (!open) return [head];
  return [head, ...tree.pinned.flatMap(e => {
    const tab = tabs.find(tab => tab.id === e.a.tab);
    const detail = tab && ctx.list.filter(a => a.tab === tab.id).length === 1 ? sessionName(tab, ctx.ps) : agentName(e.a);
    const menu = () => tab && SectionTabs.openMenu(tab.id, e.a.space, e.a.address);
    return agentRow(view, t, e, { ...ctx, x: 8, name: e.a.space_name || detail, more: e.a.space_name ? detail : null, selected: e.a.focused, menu });
  })];
}
export function activityRows(view, t, groups, ctx) {
  return groups.flatMap(({ label, items }, i) => {
    const key = `activity:${label}`, shown = view.shownHistory[key] ?? HISTORY_FIRST;
    const head = h_flex().h(30).flex_none().mt(i ? 14 : 4).px(8).items_center().text_size(12.5).font_medium().text_color(t.muted).child(label)
      .when(label === 'Priority', el => el.id('activity-priority').tooltip('Needs you, unread results and pinned sessions'));
    if (!items.length) return [head, div().px(8).py(5).text_size(12.5).text_color(t.muted).child('No sessions need attention.')];
    const rows = items.slice(0, shown).flatMap(({ title, project, at, status, pinned, entry, tab, space, pane, past }) => {
      const a = entry?.a, selected = a ? a.focused : space?.active && tab.active;
      const id = a ? `agent-${a.address}` : past ? `history-${past.id}` : `tab-${tab.id}`;
      const elsewhere = past && view.sessions.running[past.id];
      const program = past ? KIND[past.kind] : a?.program ?? view.sessions.attachedProgram(pane) ?? pane?.program;
      const tool = program?.key === 'antigravity' ? 'AGY (Antigravity)' : program?.name;
      const pic = programIcon(program, 15, t.foreground) ?? (tool && !program.shell ? div().max_w(58).truncate().text_size(11).text_color(t.muted).child(tool) : icon('terminal', 15).text_color(t.muted));
      const family = entry?.subs ?? (pane?.terminal ? subTree(ctx.terms, pane.terminal) : []);
      const subs = family.filter(s => !view.listed.has(s.t.address));
      const own = a?.status ?? status;
      const presence = past ? elsewhere && ELSEWHERE : (a || view.sessions.sessionOf[pane?.terminal] || pane?.program?.agent) && HERE;
      const detail = past ? (elsewhere ? 'Open elsewhere' : '') : STATUS_WORD[own];
      const tip = [title, tool, project, detail, at ? `${duration(ctx.now - at)} ago` : ''].filter(Boolean).join(' · ');
      const address = a?.address ?? pane?.terminal;
      const dot = unreadDot(view, t,past?.id ?? address);
      const menu = () => past ? pastMenu(past) : SectionTabs.openMenu(a?.tab ?? tab.id,a?.space ?? space.id,address);
      const key = 'activity-'+id, hovered = view.pointer.hovered===key;
      const row = hoverable(view.pointer, h_flex(),key).id(key).h(30).px(8).gap(7).flex_none().rounded(7).items_center().cursor_pointer().tooltip(tip)
        .on_mouse_down('right',menu)
        .when(selected, el => el.bg(t.selected)).when(!selected, el => el.hover(s => s.bg(t.hover)))
        .on_click((e,cx)=>sessionClick(view, e,{title,past,address},()=>{
          if (a) focus(a, cx);
          else if (past) view.resume(past);
          else SectionTabs.select(tab.id);
        }))
        .when(dot,el=>el.child(dot))
        .child(sessionIcon(t, pic, presence))
        .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(title))
        .when(subs.length > 0, el => el.child(foldChip(view, t, key, subs.map(s => kidStatus(s.t, view.listed)))))
        .when(hovered,el=>el.child(hoverTools(view, a?.tab ?? tab?.id,menu,a,past)))
        .when(!hovered && pinned, el => el.child(icon('pin', 12).text_color(t.muted)))
        .when(Boolean(own), el => el.child(statusBadge(t, { status:own }, hovered || !ctx.wide)));
      if (view.foldedRows.has(key)) return [row];
      return [row, ...subs.map(s => subRow(view, t, s, ctx.shown, 16, ctx.wide))];
    });
    return [head, ...rows, ...moreRow(view, t, key, 0, shown, items.length - shown)];
  });
}
