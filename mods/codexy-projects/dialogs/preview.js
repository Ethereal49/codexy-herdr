import { div } from 'gpui-kit';
import { v_flex, h_flex, ScrollHandle } from 'gpui-base';
import { panes, agents, hc, theme, props, closeOverlay } from 'herdr';
import { icon, toolButton, statusBadge } from '../widgets.js';
import { readIndex } from '../sessions/local.js';
import { KIND } from '../sessions/titles.js';
import { onHome } from '../desk/pages.js';
import { focus } from '../desk/tabs.js';

export default class Preview {
  init(p, cx) {
    this.handle = cx.focus_handle();
    this.handle.focus();
    this.scroll = ScrollHandle.new();
    cx.spawn(async cx => {
      try {
        const s = p.session;
        let messages = s ? await readIndex('preview', s.kind, s.id).catch(() => []) : [];
        if (!messages.length && p.address) {
          const out = await hc(['read', p.address, '--lines', '30']);
          if (!out.code && out.stdout.trim()) messages = [{role:'terminal', text:out.stdout.trimEnd().slice(-12000)}];
        }
        this.messages = messages.slice(-6);
      } catch { this.messages = []; }
      this.scroll.scroll_to_item(Math.max(0,this.messages.length-1));
      cx.notify();
    });
  }
  render() {
    const t = theme(), p = props();
    const a = agents().find(a => a.address === p.address);
    const target = onHome() && p.address && panes().find(pane => pane.terminal === p.address);
    const close = () => closeOverlay(p.overlay);
    return v_flex().id('side-preview').h(p.height).w_full().p(16).gap(12).bg(t.popover).text_color(t.foreground)
      .track_focus(this.handle).on_key_down((e,cx) => {if(e.key==='escape'){cx.stop_propagation();close();}})
      .child(h_flex().items_center().gap(8).flex_none()
        .child(icon('panel-right',16).text_color(t.muted))
        .child(div().flex_1().truncate().text_size(14).font_semibold().child(p.title))
        .when(a,el=>el.child(statusBadge(t,a)))
        .child(toolButton('preview-close','x',close,'Close preview   Esc')))
      .child(v_flex().id('preview-turns').flex_1().min_h(0).pr(8).overflow_y_scrollbar().track_scroll(this.scroll)
        .when(!this.messages?.length,el=>el.child(div().text_size(13).text_color(t.muted)
          .child(this.messages?'No recent output available.':'Reading recent messages…')))
        .children((this.messages ?? []).map(m=>v_flex().flex_none().gap(7).py(12).border_t(1).border_color(t.border)
          .child(div().text_size(12).font_medium().text_color(t.accent).child(m.role==='user'?'You':m.role==='terminal'?'Terminal':KIND[p.session?.kind]?.name ?? 'Agent'))
          .child(div().text_size(13).child(m.text)))))
      .when(target,el=>el.child(h_flex().id('preview-open').flex_none().items_center().justify_center()
        .h(32).rounded(8).bg(t.solid).text_color(t.solid_foreground).text_size(13).font_medium()
        .cursor_pointer().hover(b=>b.opacity(.85)).on_click((_e,cx)=>{close();focus(target,cx);})
        .child('Open session')));
  }
}
