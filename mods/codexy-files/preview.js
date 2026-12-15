// Adapted from Herdr Desktop v0.1.21 (defaults/mods/files/main.js) for Codexy Herdr.
import { div, image } from "gpui-kit";
import { v_flex, h_flex, EditorState } from "gpui-base";
import { appHome, exec, openOverlay, readTextFile, theme, window } from "herdr";
import { local, under } from "./directory.js";

const LANG = { ts: "js", tsx: "js", mts: "js", cts: "js", jsx: "js", mjs: "js", toml: "yaml", jsonc: "json", svelte: "html", vue: "html" };
export const cache = "data/codexy-files";
const visual = /\.(png|jpe?g|webp|gif|bmp|tiff?|heic|heif|avif|ico|svg|psd|pdf|docx?|xlsx?|pptx?|rtf|pages|numbers|key|odt|ods|odp|mp4|m4v|mov)$/i;
const table = /\.(csv|tsv)$/i;
export const hasSource = /\.(csv|tsv|svg|rtf)$/i;

export const canPreview = (path, on) =>
  local(on) && (table.test(path) || (window()?.platform === "macos" && visual.test(path)));

export function release({ preview, code }) {
  code?.release();
  if (/^thumb-[a-f0-9]{24}\.png$/.test(preview?.image)) {
    return exec("/bin/rm", ["-f", under(appHome(), cache + "/" + preview.image)]);
  }
}


export async function loadPreview(file, on, rich) {
  if (rich) {
    const script = under(appHome(), "mods/codexy-files/preview.py");
    const result = await exec("python3", ["-I", script, file, under(appHome(), cache)]).catch(() => null);
    if (result?.code === 0) return { preview: JSON.parse(result.stdout) };
    if (!hasSource.test(file)) return { fileError: "Preview unavailable. Open this file in its default app." };
  }
  const text = await readTextFile(file, { on });
  if (text === null) return { fileError: "This file is no longer available" };
  if (text.includes("\0")) return { fileError: "Binary file · no text preview" };
  const t = theme(), name = file.split("/").pop();
  const ext = name.includes(".") ? name.split(".").pop().toLowerCase() : "txt";
  const code = EditorState.new({
    language: LANG[ext] ?? ext,
    readonly: true,
    value: text.length > 400000 ? text.slice(0, 400000) + "\n… (file truncated)" : text,
    syntax: { keyword:t.ansi5, string:t.ansi2, comment:t.dim, function:t.ansi4, type:t.ansi3, number:t.ansi1, constant:t.ansi6 },
  });
  return { code, source:true };
}

export function renderPreview(preview, t, file) {
  if (preview.image) return div().id("enlarge-preview").flex_1().min_h(0).p(10).cursor_pointer()
    .tooltip("Enlarge preview").accessibility_label("Enlarge preview")
    .on_click(() => openOverlay({ mod: "codexy-files", kind: "dialog", width: .88, height: .9, props: { picture: preview.image, file } }))
    .child(image(cache + "/" + preview.image).size_full());
  const { rows, limited } = preview;
  const widths = Array.from({length: Math.max(0, ...rows.map(row => row.length))}, (_, i) =>
    Math.max(74, Math.min(214, Math.max(...rows.map(row => (row[i] || "").length)) * 9 + 26)));
  return v_flex().flex_1().min_h(0)
    .child(v_flex().id("table").flex_1().min_h(0).overflow_scrollbar().p(8)
      .children(rows.map((row, i) => h_flex().flex_none().h(30).items_center()
        .children(widths.map((w, j) => div().id("cell-" + i + "-" + j).w(w).flex_none().px(8).py(5)
          .border_b(1).border_r(1).border_color(t.border).truncate().tooltip(row[j] || "")
          .when(!i, el => el.bg(t.selected).font_semibold()).child((row[j] || "").replace(/[\r\n]+/g, " ")))))))
    .child(div().px(14).py(8).text_color(t.muted).text_size(12).child(rows.length + " rows × " + widths.length + " columns" + (limited ? " · clipped" : "")));
}
