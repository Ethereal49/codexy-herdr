import { theme } from 'herdr';
import { h_flex } from 'gpui-base';

export const ICON = { codex: 'icons/codex.svg', claude: 'icons/claude.svg' };

export function smallButton(id, text, action, primary) {
  const t = theme();
  return h_flex().id(id).h(26).px(10).items_center().flex_none().rounded(7).border_1().text_size(12).font_medium().cursor_pointer()
    .border_color(primary ? t.solid : t.input).bg(primary ? t.solid : t.raised).text_color(primary ? t.solid_foreground : t.foreground)
    .hover(s => s.opacity(0.88)).on_click(action).child(text);
}
