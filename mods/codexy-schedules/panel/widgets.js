import { theme } from 'herdr';
import { div, svg } from 'gpui-kit';
import { h_flex, v_flex, Popover } from 'gpui-base';

export const ICON = { codex:'icons/codex.svg', claude:'icons/claude.svg', agy:'icons/antigravity.svg', pi:'icons/pi.svg' };
export const AGENTS = { codex:'Codex', claude:'Claude Code', agy:'Antigravity', pi:'Pi' };
export const orange = '#ed9a46';
export const icon = (name, size=14) => svg(`mods/workspace-chrome/${name}.svg`).size(size).flex_none();
export const line = () => h_flex().items_center();
export const label = (text, color=theme().muted, size=12) => div().min_w(0).truncate().text_size(size).text_color(color).child(text);

export function smallButton(id, text, action, primary) {
  const t = theme();
  return line().id(id).h(29).px(10).gap(6).flex_none().rounded(7).border_1().text_size(12.5).font_medium().cursor_pointer()
    .border_color(primary ? t.solid : t.input).bg(primary ? t.solid : t.raised).text_color(primary ? t.solid_foreground : t.foreground)
    .hover(s => s.opacity(0.85)).on_click(action).child(text);
}

export function picker(view, id, options, value, choose) {
  const t = theme();
  return Popover.new('picker-'+id).open(view.menu === id)
    .on_open_change((open,cx)=>{ view.menu=open?id:null; cx.notify(); })
    .trigger(line().h(31).gap(6).px(9).flex_none().rounded(8).border_1().border_color(t.input).cursor_pointer()
      .hover(s=>s.bg(t.hover)).child(label(options[value],t.foreground,12.5)).child(icon('chevron-down',12).text_color(t.muted)))
    .content(v_flex().w(188).p(5).rounded(10).bg(t.popover).border_1().border_color(t.border).shadow_md()
      .children(Object.entries(options).map(([key,title])=>line().id(id+'-'+key).h(29).px(8).rounded(6).gap(6)
        .cursor_pointer().hover(s=>s.bg(t.hover)).on_click((_e,cx)=>{ view.menu=null; choose(key); cx.notify(); })
        .child(label(title,t.foreground,12.5).flex_1()).when(key===value,el=>el.child(icon('check',13).text_color(t.accent))))));
}

export function tabs(id, options, value, choose) {
  const t=theme();
  return line().flex_wrap().gap(3).children(options.map(([key,title,count])=>{
    const on=key===value;
    return line().id(id+'-'+key).h(29).gap(6).px(9).rounded(7).flex_none().cursor_pointer()
      .text_color(on?t.foreground:t.muted).when(on,el=>el.bg(t.selected)).hover(s=>s.bg(t.hover))
      .on_click((_e,cx)=>{choose(key,cx);cx.notify();}).child(div().text_size(12.5).font_medium().child(title))
      .when(count!=null,el=>el.child(label(String(count),key==='attention' && count ? orange : t.muted,11.5)));
  }));
}
