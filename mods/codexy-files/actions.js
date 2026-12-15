// Adapted from Herdr Desktop v0.1.21 (defaults/mods/files/main.js) for Codexy Herdr.
import { svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { window, props, exec, openOverlay, closeOverlay, notify } from "herdr";

export const external = () => svg("mods/codexy-files/external.svg").size(15).flex_none();
export const openLabel = "Open in Default App";

export function fileMenu(file, cx) {
  cx.stop_propagation();
  openOverlay({ mod: "codexy-files", kind: "popup", width: 224, props: { menu: file } });
}

export function launch(file, action, cx) {
  const mac = window()?.platform === "macos";
  const cmd = mac ? "/usr/bin/open" : window()?.platform === "windows" ? "explorer.exe" : "xdg-open";
  const args = mac ? (action === "reveal" ? ["-R", "--", file] : ["--", file]) : [file];
  const overlay = props()?.overlay;
  cx.spawn(async () => {
    try {
      const result = await exec(cmd, args);
      if (result.code !== 0) throw new Error();
    } catch {
      notify({ level: "error", title: "Could not open file", body: file });
    } finally {
      if (overlay && props()?.menu) closeOverlay(overlay);
    }
  });
}

export function menu(view, t) {
  const options = [["open-default", openLabel, external()]];
  if (window()?.platform === "macos") options.push(["reveal", "Reveal in Finder", svg("mods/files/folder.svg").size(15)]);
  const select = (i, cx) => launch(props().menu, options[i][0], cx);
  return v_flex().id("file-menu").track_focus(view.handle).w_full().p(5).bg(t.popover).text_size(13).text_color(t.foreground)
    .on_key_down((e, cx) => {
      if (e.key === "escape") closeOverlay(props().overlay);
      else if (e.key === "enter") select(view.at, cx);
      else if (e.key === "up" || e.key === "down") { view.at = (view.at + 1) % options.length; cx.notify(); }
    })
    .children(options.map(([id, title, glyph], i) => h_flex().id(id).items_center().gap(9).h(31).px(9).rounded(6)
      .cursor_pointer().when(i === view.at, el => el.bg(t.selected)).hover(el => el.bg(t.hover))
      .child(glyph.text_color(t.muted)).child(title).on_click((_e, cx) => select(i, cx))));
}
