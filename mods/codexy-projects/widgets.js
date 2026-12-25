import { div, svg, image } from 'gpui-kit';
import { h_flex } from 'gpui-base';
import { theme } from 'herdr';
import { MOD } from './profile.mjs';

export const icon = (name, size = 14) => svg(['activity', 'copy', 'external', 'inbox', 'link', 'more', 'sort', 'unarchive'].includes(name) ? `mods/${MOD}/assets/${name}.svg` : `mods/workspace-chrome/${name}.svg`).size(size).flex_none();
export const programIcon = (p, size, color) => !p?.icon ? null : p.tint ? svg(p.icon).size(size).flex_none().text_color(color) : image(p.icon).size(size).flex_none();
export const STATUS_WORD = { blocked: 'need you', done: 'done', working: 'working', idle: 'idle' };
export const HERE = 'Open in Herdr';
export const ELSEWHERE = 'Open in another app';
export function sessionIcon(t, pic, presence) {
  if (!presence) return pic;
  return h_flex().relative().flex_none().tooltip(presence).accessibility_label(presence).child(pic)
    .child(h_flex().absolute().right(-3).bottom(-3).size(9).rounded(5).border_1().border_color(t.chrome)
      .bg(t.ansi2).items_center().justify_center()
      .when(presence === ELSEWHERE, dot => dot.child(div().size(4).rounded(2).bg(t.chrome))));
}
export const stop = (_e, cx) => cx.stop_propagation();
export function hoverable(view, el, key) {
  return el.on_hover((on, cx) => {
    if (view.held?.active) return;
    if (on) view.hovered = key;
    else if (view.hovered === key) view.hovered = null;
    cx.notify();
  });
}
export function toolButton(id, glyph, action, label) {
  const t = theme();
  return div().id(id).size(24).flex_none().flex().items_center().justify_center().rounded(5).cursor_pointer()
    .text_color(t.muted).hover(s => s.bg(t.selected).text_color(t.foreground)).on_mouse_down('left', stop)
    .when(Boolean(label), el => el.tooltip(label))
    .on_click((e, cx) => { cx.stop_propagation(); action(e, cx); }).child(icon(glyph));
}
// compact: a ! for blocked where a row has no room for the words.
export function statusBadge(t, a, compact = false) {
  if (a.status === 'working') return icon('spinner', 12).mx(1).text_color(t.working).spin(900);
  if (a.status === 'blocked' && compact) return div().size(14).flex_none().rounded(4).bg(t.blocked + '26').text_size(10.5).font_bold().text_color(t.blocked).flex().items_center().justify_center().child('!');
  if (a.status === 'blocked') return div().flex_none().px(6).h(18).rounded(5).bg(t.blocked + '26').text_size(10.5).font_semibold().text_color(t.blocked).flex().items_center().child('Needs you');
  if (a.status !== 'done') return div().w(0);
  return div().size(7).mx(3).flex_none().rounded(4).bg(t[a.status] ?? t.dim);
}
// A folded row says how many agents it hides and, when it isn't calm, the most urgent state.
export function rollup(t, count, top) {
  return h_flex().flex_none().gap(5).items_center()
    .when(count > 0, el => el.child(div().text_size(11).text_color(t.dim).child(String(count))))
    .when(Boolean(top) && top !== 'idle', el => el.child(statusBadge(t, { status: top }, true)));
}
export function dialogButton(t, id, text, primary, enabled, action) {
  return h_flex().id(id).h(32).px(14).flex_none().items_center().rounded(8)
    .border_1().border_color(primary ? t.solid : t.input).bg(primary ? t.solid : t.raised).text_color(primary ? t.solid_foreground : t.foreground)
    .text_size(12.5).font_medium().when(enabled, el => el.cursor_pointer().hover(s => s.opacity(0.88)).on_click(action)).when(!enabled, el => el.opacity(0.5)).child(text);
}
