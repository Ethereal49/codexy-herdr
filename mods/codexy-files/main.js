// Adapted from Herdr Desktop v0.1.21 (defaults/mods/files/main.js) for Codexy Herdr.
// A lazy file browser for the focused pane's folder, with bounded read-only previews.
import { View, div, svg, image } from "gpui-kit";
import { v_flex, h_flex, Editor } from "gpui-base";
import { exec, watchFolder, theme, settings, window, props, closeOverlay } from "herdr";
import { location, key, under, PER_FOLDER, TOTAL, local, directory } from "./directory.js";
import { repoStatus, gitMarks } from "./status.js";
import { external, openLabel, fileMenu, launch, menu } from "./actions.js";
import { cache, hasSource, canPreview, release, loadPreview, renderPreview } from "./preview.js";

export default class Files extends View {
  init(_props, cx) {
    if (props()?.picture) return;
    if (props()?.menu) {
      this.at = 0;
      this.handle = cx.focus_handle();
      this.handle.focus();
      return;
    }
    this.saved = new Map();
    this.entries = new Map(); this.folders = new Set(); this.pending = new Set(); this.marks = {};
    this.refresh(cx);
    cx.timer.every(500, cx => this.refreshIfDue(cx));
  }

  refreshIfDue(cx) {
    const active = window()?.active !== false, context = this.context;
    const refocused = active && this.windowActive === false;
    this.windowActive = active;
    if (!context) return;
    if (refocused && (context.dirtyAt || !context.watch)) context.catchUp = true;
    if (!active || this.loading) return;
    const now = Date.now();
    if (context.catchUp || (context.dirtyAt && now >= context.watchAt) || now >= context.pollAt) this.refresh(cx);
  }

  watch(root, context, cx) {
    if (context.on || context.watch?.root === root) return;
    context.watch?.pending?.cancel();
    const watch = { root };
    context.watch = watch;
    cx.spawn(async cx => {
      try {
        while (this.context === context && context.watch === watch) {
          watch.pending = watchFolder(root);
          const paths = await watch.pending;
          if (paths.length && context.watch === watch && this.current(context)) {
            context.dirtyAt = Date.now() + 1;
            this.refreshIfDue(cx);
          }
        }
      } catch {
        if (context.watch === watch) context.watch = null;
      }
    });
  }

  current(context) {
    return this.context === context && key() === context.key;
  }

  async loadFolder(path, context) {
    const { on, cwd: root } = context;
    const entries = await directory(path ? under(root, path) : root, on);
    if (!this.current(context) || (path && !this.folders.has(path))) return;
    const used = [...this.entries.entries()].filter(([p]) => p !== path).reduce((n, [, e]) => n + e.length, 0);
    this.entries.set(path, entries.slice(0, Math.max(0, Math.min(PER_FOLDER, TOTAL - used))).sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name)));
    if (entries.length > PER_FOLDER || used + entries.length > TOTAL) this.limited = true;
  }

  refresh(cx) {
    const { cwd, on } = location(), next = key();
    const visiting = next !== this.context?.key;
    if (visiting) {
      if (this.context) {
        this.saved.set(this.context.key, { folders: this.folders, file: this.file });
        this.context.watch?.pending?.cancel();
      }
      const saved = this.saved.get(next);
      this.context = { key: next, cwd, on, dirtyAt: 0 }; this.root = cwd; this.on = on; this.entries = new Map(); this.folders = new Set(saved?.folders);
      this.pending = new Set(); this.marks = {}; this.show(null); this.error = null; this.limited = false;
      this.loading = false;
      if (saved?.file) this.show(saved.file, cx);
    }
    const context = this.context;
    const now = Date.now();
    if (!cwd) {
      context.catchUp = false;
      context.dirtyAt = 0;
      context.pollAt = now + 10000;
      return;
    }
    if (this.loading) return;
    if (context.catchUp && !context.dirtyAt) context.dirtyAt = now + 1;
    const request = {
      after: visiting ? now + 1 : context.dirtyAt || (context.lastStatus ?? -1) + 1,
      visiting,
      urgent: visiting || context.catchUp,
      allowInactive: visiting,
    };
    context.catchUp = false;
    context.pollAt = context.watchAt = now + 10000;
    this.loading = true;
    this.limited = false;
    cx.spawn(async cx => {
      try {
        this.watch(cwd, context, cx);
        const dirtyAtListing = context.dirtyAt;
        await this.loadFolder("", context);
        for (const path of this.folders) {
          if (!this.current(context)) return;
          const parts = path.split("/"), name = parts.pop();
          const parent = this.entries.get(parts.join("/"));
          if (parent?.some(e => e.dir && e.name === name)) await this.loadFolder(path, context);
          else this.collapse(path);
        }
        const top = await exec("git", ["rev-parse", "--show-toplevel"], { cwd, on }).catch(() => null);
        if (!this.current(context)) return;
        let marks = {};
        let covered = dirtyAtListing;
        if (top?.code === 0) {
          const root = top.stdout.replace(/\r?\n$/, "");
          const scan = await repoStatus(root, on, request, cx, () => this.context === context);
          if (!scan || !this.current(context)) return;
          const { status, started, pollAt, watchAt } = scan;
          context.lastStatus = started;
          context.pollAt = pollAt;
          context.watchAt = watchAt;
          covered = Math.min(dirtyAtListing, started);
          if (request.urgent && request.after > started) context.catchUp = true;
          marks = gitMarks(root, status);
        } else {
          context.watchAt = Date.now();
        }
        if (!this.current(context)) return;
        if (context.dirtyAt <= covered) context.dirtyAt = 0;
        this.marks = marks; this.error = null;
      } catch (e) { if (this.current(context)) this.error = String(e); }
      finally {
        if (this.context === context) this.loading = false;
        cx.notify();
      }
    });
  }

  collapse(path) {
    for (const folder of this.folders) {
      if (folder === path || folder.startsWith(path + "/")) {
        this.folders.delete(folder);
        this.entries.delete(folder);
      }
    }
  }

  toggle(path, cx) {
    if (this.folders.has(path)) this.collapse(path);
    else {
      this.folders.add(path);
      if (!this.entries.has(path) && !this.pending.has(path)) {
        const context = this.context;
        this.pending.add(path);
        cx.spawn(async cx => {
          try { await this.loadFolder(path, context); }
          catch (e) { if (this.current(context)) this.error = String(e); }
          finally { if (this.context === context) this.pending.delete(path); cx.notify(); }
        });
      }
    }
    cx.notify();
  }

  contextMenu(path, cx) {
    if (!local(this.on) || !this.current(this.context)) return;
    this.selected = path;
    fileMenu(under(this.root, path), cx);
    cx.notify();
  }

  close() {
    this.request = null;
    return release(this);
  }

  show(path, cx, source = false) {
    this.close();
    this.preview = this.code = this.selected = this.fileError = null;
    this.file = path;
    this.source = source;
    if (!path || !cx) return;
    const context = this.context, root = this.root, on = this.on;
    const request = this.request = {};
    const current = () => this.request === request && this.current(context);
    this.rich = canPreview(path, on);
    cx.spawn(async cx => {
      try {
        const result = await loadPreview(under(root, path), on, this.rich && !source);
        if (!current()) return release(result);
        Object.assign(this, result);
      } catch { if (current()) this.fileError = "Cannot preview this file (binary, too large, or unreadable)"; }
      finally { if (current()) cx.notify(); }
    });
  }

  rows(prefix, depth, out, t) {
    if (out.length >= TOTAL || depth > 40) return out;
    const context = this.context;
    for (const entry of this.entries.get(prefix) ?? []) {
      if (out.length >= TOTAL) break;
      const path = prefix ? `${prefix}/${entry.name}` : entry.name, open = this.folders.has(path), mark = this.marks[under(this.root, path)];
      out.push(h_flex().id(`file-${path}`).h(28).flex_none().pl(8 + depth * 18).pr(8).gap(7).items_center().rounded(7).cursor_pointer().hover(s => s.bg(t.hover))
        .when(path === this.selected, el => el.bg(t.selected))
        .when(!entry.dir && local(this.on), el => el.on_mouse_down("right", (_e, cx) => this.context === context && this.contextMenu(path, cx)))
        .on_click((_e, cx) => this.current(context) && (entry.dir ? this.toggle(path, cx) : this.show(path, cx)))
        .child(entry.dir ? svg(`mods/files/chevron-${open ? "down" : "right"}.svg`).size(12).flex_none().text_color(t.dim) : div().w(12).flex_none())
        .child(svg(`mods/files/${entry.dir ? "folder" : "file"}.svg`).size(14).flex_none().text_color(t.muted))
        .child(div().flex_1().min_w(0).truncate().child(entry.name))
        .when(Boolean(mark), el => el.child(div().text_size(11).text_color(mark === "A" ? t.ansi2 : mark === "D" || mark === "U" ? t.ansi1 : t.blocked).child(mark))));
      if (entry.dir && open) this.rows(path, depth + 1, out, t);
    }
    return out;
  }

  render(cx) {
    if (props()?.menu) return menu(this, theme());
    if (props()?.picture) {
      const { picture, overlay, file } = props();
      return div().id("full-preview").size_full().p(12).cursor_pointer().tooltip("Close preview")
        .on_mouse_down("right", (_e, cx) => fileMenu(file, cx))
        .on_click(() => closeOverlay(overlay)).child(image(cache + "/" + picture).size_full());
    }
    if (key() !== this.context?.key) this.refresh(cx);
    else this.refreshIfDue(cx);
    const t = theme();
    const font = this.code ? settings() : null;
    const { file, context } = this;
    const activeFile = () => file === this.file && this.current(context);
    const bare = props()?.bare === true;
    return v_flex().id("files").size_full().min_h(0).overflow_hidden().text_color(t.foreground).text_size(13)
      .when(this.file && local(this.on), el => el.on_mouse_down("right", (_e, cx) => activeFile() && this.contextMenu(file, cx)))
      .when(!bare, el => el.rounded(10).bg(t.background).border_1().border_color(t.border))
      .child(h_flex().h(bare ? 32 : 42).flex_none().px(14).gap(8).items_center()
        .when(bare, el => el.text_size(12.5))
        .when(!bare, el => el.border_b(1).border_color(t.border))
        .when(Boolean(this.file), el => el.child(div().id("files-back").w(20).cursor_pointer().text_color(t.muted).on_click((_e, cx) => { if (activeFile()) this.show(null); cx.notify(); }).child("←")))
        .when(!this.file, el => el.child(div().font_semibold().child("Files")))
        .child(div().flex_1().min_w(0).truncate().when(!this.file, el => el.text_right().text_color(t.dim))
          .text_size(bare ? 12.5 : 12).child((this.file ?? this.root)?.split(/[\\/]/).pop() ?? ""))
        .when(this.file && this.rich && hasSource.test(this.file), el =>
          el.child(div().id("toggle-source").text_color(t.accent).cursor_pointer().text_size(12).child(this.source ? "Preview" : "Source")
            .on_click((_e, cx) => { if (activeFile()) this.show(file, cx, !this.source); cx.notify(); })))
        .when(this.file && local(this.on), el => el.child(h_flex().id("open-file").size(26).items_center().justify_center()
          .tooltip(openLabel).accessibility_label(openLabel).rounded(6).cursor_pointer().hover(s => s.bg(t.hover))
          .on_click((_e, cx) => activeFile() && launch(under(this.root, file), "open-default", cx)).child(external()))))
      .when(!this.file, el => el.child(v_flex().id("files-tree").flex_1().min_h(0).overflow_y_scrollbar().p(6).children(this.rows("", 0, [], t))
        .when(Boolean(this.error) || !this.entries.get("")?.length, el => el.child(div().p(8).text_size(12).text_color(t.dim).child(this.error || (this.loading ? "Loading files…" : this.root ? "No files" : "No folder"))))
        .when(this.limited, el => el.child(div().p(8).text_size(11).text_color(t.dim).child("File list limited to 500 entries per folder and 5,000 total")))))
      .when(Boolean(this.file), el => el.child(this.preview ? renderPreview(this.preview, t, under(this.root, this.file)) : this.code
        ? Editor.new(this.code).font_family(font.font_family).text_size(font.font_size).flex_1().min_h(0)
        : div().p(12).text_color(t.dim).child(this.fileError || "Loading file…")));
  }
}
