import { div } from 'gpui-kit';
import { v_flex, h_flex } from 'gpui-base';
import { spaces, run, settings } from 'herdr';
import { moved, remembered, sessionSlot, spaceIndex } from '../model.mjs';
import { config, save } from '../preferences.js';
import { icon } from '../widgets.js';
import { HISTORY_FIRST } from './tree.mjs';

// Crossing only session rows must not reorder native spaces in other sections.
function moveSpace({ key, space }, items, order) {
  const open = new Map(items.filter(i => i.group).map(i => [i.key, i.group[0].row.w]));
  const before = [...open.keys()].indexOf(key);
  const all = spaces(), current = all.find(s => s.id === space);
  if (!current) return;
  open.set(key, current);
  const next = order.map(k => open.get(k)).filter(Boolean);
  if (before === next.indexOf(current)) return;
  const index = spaceIndex(all, space, next);
  if (index) run('space.move', { id: space, index });
}

export default class Drag {
  held = null;
  drop = null;
  hovered = null;
  // Keep the first few pixels a click, not a reorder.
  holds(el, held) {
    return el.on_mouse_down('left', (e, cx) => {
      this.suppressClick = false;
      this.held = { ...held, origin: e.position };
      this.drop = null;
      cx.notify();
    });
  }
  dragging(e) {
    const d = this.held;
    if (!d) return false;
    if (!d.active && d.origin && Math.hypot(e.position.x - d.origin.x, e.position.y - d.origin.y) < 5) return false;
    this.hovered = null;
    d.active = true;
    return true;
  }
  follow(e, cx) {
    if (e.pressed_button !== 'left') return this.endDrag(cx);
    if (!this.dragging(e)) return;
    const { x, y } = e.local_position, z = settings().zoom;
    this.held.y = (y + 15 > e.bounds.height - 32 ? y - 44 : y + 15) / z;
    this.held.x = Math.max(6, Math.min(x / z - 22, e.bounds.width / z - 193));
    if (this.drop?.point && (this.drop.point.x !== e.position.x || this.drop.point.y !== e.position.y)) this.drop = null;
    cx.notify();
  }
  dragLabel(t, width) {
    const d = this.held;
    return h_flex().id('drag-label').absolute().top(d.y).left(d.x).h(30).w(Math.min(186, width - 12)).px(10).gap(7).items_center().rounded(8)
      .bg(t.popover).border_1().border_color(this.drop ? t.accent : t.input).shadow_md().text_size(12).text_color(t.foreground)
      .child(icon(d.kind === 'project' ? 'folder' : d.kind === 'section' ? 'layers' : 'file-text', 14).text_color(t.muted))
      .child(div().flex_1().min_w(0).truncate().child(d.label));
  }
  // A place to land. land(held, after) says what dropping here does: a function, null where it
  // already is, nothing when this place doesn't take what's held (the last place then still stands).
  lands(el, key, land, into) {
    return el.on_mouse_move((e, cx) => {
      if (!this.dragging(e)) return;
      // Only the 32px project heading takes sessions. Its children have their own targets.
      const y = e.local_position.y / settings().zoom;
      if (into && y > 32 && this.held.kind !== 'project') return;
      const inside = into && y >= 8 && y <= 24 && into(this.held);
      const after = inside ? null : into ? y > 16 : e.local_position.y > e.bounds.height / 2;
      const commit = inside || land(this.held, after);
      if (commit === undefined) return;
      const same = commit ? this.drop?.key === key && this.drop.after === after : !this.drop;
      this.drop = commit && { key, after, commit, point: e.position };
      if (!same) cx.notify();
    });
  }
  // A block something lands beside: the line on the edge it would take, dimmed while it's what's held.
  block(t, id, key, land, into) {
    const at = this.drop?.key === key ? this.drop : null;
    return this.lands(v_flex().id(id).relative().flex_none(), key, land, into)
      .when(Boolean(this.drop) && this.held?.from === key, el => el.opacity(0.5))
      .when(Boolean(at), el => el.child(at.after === null
        ? div().absolute().top(2).left(0).right(0).h(30).rounded(7).bg(t.selected).border_1().border_color(t.accent)
        : this.dropLine(t, at.after)));
  }
  dropLine(t, after) {
    return div().absolute().left(0).right(0).h(2).rounded(1).bg(t.accent).child(div().absolute().top(-2).size(6).rounded(3).bg(t.accent)).when(after, line => line.bottom(0)).when(!after, line => line.top(0));
  }
  endDrag(cx, commit) {
    if (this.held?.active && this.held.origin) {
      this.suppressClick = true;
      cx.timer.after(60, () => { this.suppressClick = false; });
    }
    this.held = null; this.drop = null;
    commit?.();
    cx.notify();
  }
  orderSessions(list) {
    const c = config();
    c.sort = 'manual';
    c.order = { ...c.order, sessions: remembered(c.order?.sessions, list) };
    save(c);
  }
  sectionDrop(held, section, target, after, ctx) {
    if (held.kind === 'section' || held.list === 'archived') return undefined;
    const project = held.kind === 'project', key = project ? held.key : sessionSlot(held.id);
    if (key === target) return null;
    if (project && held.group === target) return undefined;
    return () => {
      const c = config();
      if (project) {
        if (held.space) c.membership[held.space] = section;
        else c.places = { ...c.places, [held.folder]: section };
      } else {
        const map = held.kind === 'tab' ? 'filedTabs' : 'filed';
        c[map] = { ...c[map], [held.id]: section };
      }
      c.folded[section] = false;
      // Only an explicit reorder within the same list overrides Priority.
      if (!ctx.priority || held.section === section || held.list === 'loose:' + section) {
        if (ctx.priority) c.sort = 'manual';
        const items = ctx.items.get(section), list = moved(items.map(i => i.key), key, target, after);
        c.order = { ...c.order, projects: remembered(c.order?.projects, list) };
        if (held.kind === 'history') {
          const page = 'loose:' + section, saved = new Set(items.filter(i => i.past && !i.past.live).map(i => i.key));
          const position = 1 + list.slice(0, list.indexOf(key)).filter(k => saved.has(k)).length;
          if (position > (ctx.shownHistory[page] ?? HISTORY_FIRST)) ctx.shownHistory[page] = position;
        }
        if (project && held.space) moveSpace(held, items, list);
      }
      save(c);
    };
  }
  landsInSection(el, section, ctx) {
    return this.lands(el, `head:${section}`, held => this.sectionDrop(held, section, null, false, ctx));
  }
}
