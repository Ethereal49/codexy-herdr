// Adapted from Herdr Desktop v0.1.21 (defaults/mods/files/main.js) for Codexy Herdr.
// A lazy file browser for the focused pane's folder, with bounded read-only previews.
import { View, div, svg, image } from "gpui-kit";
import { v_flex, h_flex, Editor, EditorState } from "gpui-base";
import { spaces, panes, focused, exec, readTextFile, watchFolder, theme, settings, window, props, appHome, openOverlay, closeOverlay, notify } from "herdr";

// The panels share data in one VM, but their host tasks belong to separate copies.
const scans = globalThis[Symbol.for("herdr.repoStatus.v2")] ??= new Map();

async function repoStatus(root, on, { after, visiting, urgent, allowInactive }, cx, current) {
  const repo = JSON.stringify([on, root]), now = Date.now();
  for (const [key, scan] of scans) {
    if (scan.pollAt <= now || (!scan.pollAt && scan.task.is_done())) scans.delete(key);
  }
  while (current()) {
    let scan = scans.get(repo);
    const pending = scan && !scan.pollAt && !scan.task.is_done();
    const reusable = scan?.status?.code === 0 && Date.now() < scan.pollAt
      && (scan.started >= after || (!urgent && Date.now() < scan.watchAt));
    if (!reusable && (!pending || (visiting && scan.started !== undefined && scan.started < after))) {
      if (!allowInactive && window()?.active === false) return null;
      const next = {};
      next.task = cx.spawn(async cx => {
        await cx.sleep(25); // Let both listeners for a watch batch join before starting Git.
        if (!allowInactive && window()?.active === false) return;
        next.started = Date.now();
        try {
          next.status = await exec("git", ["--no-optional-locks", "-c", "core.fsmonitor=false", "status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all"], { cwd: root, on });
        } catch (error) {
          next.error = error;
        } finally {
          const finished = Date.now(), duration = finished - next.started;
          const delay = duration < 500 ? 0 : Math.min(60000, 5 * duration);
          next.watchAt = finished + delay;
          next.pollAt = finished + Math.max(10000, delay);
          if (next.status?.code !== 0 && scans.get(repo) === next) scans.delete(repo);
        }
      });
      scans.set(repo, next);
      scan = next;
    }
    // Resume through our own host task, so another copy's close cannot cancel our follow-up work.
    while (current() && !scan.pollAt && !scan.task.is_done()) await cx.sleep(50);
    if (!current()) return null;
    if (!scan.pollAt) continue; // The scanning copy closed or reloaded.
    return scan;
  }
  return null;
}

function location() {
  const space = spaces().find(s => s.active), f = focused();
  const pane = f?.pane ? panes().find(p => p.pane === f.pane) : null;
  const on = f?.pane === null ? (f.terminal?.includes("/") ? f.terminal.split("/")[0] : null) : space?.machine ?? null;
  return { cwd: pane?.cwd || f?.cwd || space?.folder, on, space: space?.id };
}
const key = () => JSON.stringify(location());
const under = (root, path) => `${root.endsWith("/") ? root : root + "/"}${path}`;
const LANG = { ts: "js", tsx: "js", mts: "js", cts: "js", jsx: "js", mjs: "js", toml: "yaml", jsonc: "json", svelte: "html", vue: "html" };
const PER_FOLDER = 500, TOTAL = 5000;

async function directory(path, on) {
  const windowsDirectory = async () => {
    // Windows PowerShell otherwise uses the console code page; exec decodes UTF-8.
    // Links keep directory attributes even when dangling; check their target.
    // Other reparse points (OneDrive's folders) have no LinkType and are folders.
    // PowerShell reads curly single quotes as quotes too, so they're doubled like '.
    const r = await exec("powershell", ["-NoProfile", "-Command", "[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); & { param($p) @(Get-ChildItem -LiteralPath $p -Force -ErrorAction Stop | Where-Object Name -ne '.git' | Select-Object -First 501 | ForEach-Object { @{ name=$_.Name; dir=($_.PSIsContainer -and (-not ($_.Attributes -band [IO.FileAttributes]::ReparsePoint) -or -not $_.LinkType -or ($_.Target -and [IO.Directory]::Exists(([IO.Path]::Combine([IO.Path]::GetDirectoryName($_.FullName), $_.Target[0])))))) } }) | ConvertTo-Json -Compress } '" + path.replace(/['‘’‚‛]/g, "$&$&") + "'"], { on });
    if (r.code !== 0) throw new Error(r.stderr || "Cannot list this folder");
    const result = JSON.parse(r.stdout || "[]");
    return Array.isArray(result) ? result : [result];
  };
  if (!on && window()?.platform === "windows" && !settings()?.wsl) return windowsDirectory();
  const script = 'n=0; for p in "$1"/* "$1"/.[!.]* "$1"/..?*; do [ -e "$p" ] || [ -L "$p" ] || continue; name=${p##*/}; [ "$name" = .git ] && continue; if [ -d "$p" ]; then kind=d; else kind=f; fi; printf "%s\\0%s\\0" "$kind" "$name"; n=$((n+1)); [ "$n" -gt 500 ] && break; done; test -d "$1"';
  let r;
  try { r = await exec("sh", ["-c", script, "files", path], { on }); }
  catch (e) {
    if (on && String(e).includes("cannot start sh: program not found")) return windowsDirectory();
    throw e;
  }
  if (r.code !== 0) throw new Error(r.stderr || "Cannot list this folder");
  const fields = r.stdout.split("\0"), out = [];
  for (let i = 0; i + 1 < fields.length; i += 2) out.push({ name: fields[i + 1], dir: fields[i] === "d" });
  return out;
}

const cache = "data/codexy-files";
const visual = /\.(png|jpe?g|webp|gif|bmp|tiff?|heic|heif|avif|ico|svg|psd|pdf|docx?|xlsx?|pptx?|rtf|pages|numbers|key|odt|ods|odp|mp4|m4v|mov)$/i;
const table = /\.(csv|tsv)$/i;
const hasSource = /\.(csv|tsv|svg|rtf)$/i;
const local = on => !on && !(window()?.platform === "windows" && settings()?.wsl);
const external = () => svg("mods/codexy-files/external.svg").size(15).flex_none();
const openLabel = "Open in Default App";
function release(preview) {
  if (/^thumb-[a-f0-9]{24}\.png$/.test(preview?.image)) {
    return exec("/bin/rm", ["-f", under(appHome(), cache + "/" + preview.image)]);
  }
}

function fileMenu(file, cx) {
  cx.stop_propagation();
  openOverlay({ mod: "codexy-files", kind: "popup", width: 224, props: { menu: file } });
}

function launch(file, action, cx) {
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

function menu(view, t) {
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

function renderPreview(preview, t, file) {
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
        for (const path of ["", ...this.folders]) {
          if (!this.current(context)) return;
          await this.loadFolder(path, context);
        }
        const top = await exec("git", ["rev-parse", "--show-toplevel"], { cwd, on }).catch(() => null);
        if (!this.current(context)) return;
        const marks = {};
        let covered = dirtyAtListing;
        if (top?.code === 0) {
          const root = top.stdout.trim();
          const scan = await repoStatus(root, on, request, cx, () => this.context === context);
          if (!scan || !this.current(context)) return;
          const { status, started, pollAt, watchAt } = scan;
          context.lastStatus = started;
          context.pollAt = pollAt;
          context.watchAt = watchAt;
          covered = Math.min(dirtyAtListing, started);
          if (request.urgent && request.after > started) context.catchUp = true;
          if (status?.code === 0) for (const entry of status.stdout.split("\0").filter(Boolean).slice(0, TOTAL)) {
            const xy = entry.slice(0, 2);
            marks[under(root, entry.slice(3))] = xy === "??" || xy.includes("A") ? "A" : xy.includes("U") ? "U" : xy.includes("D") ? "D" : "M";
          }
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

  toggle(path, cx) {
    if (this.folders.has(path)) {
      for (const folder of [...this.folders]) if (folder === path || folder.startsWith(path + "/")) {
        this.folders.delete(folder);
        this.entries.delete(folder);
      }
    } else {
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
    this.code?.release();
    return release(this.preview);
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
    this.rich = local(on) && (table.test(path) || (window()?.platform === "macos" && visual.test(path)));
    const file = under(root, path);
    cx.spawn(async cx => {
      try {
        if (this.rich && !source) {
          const result = await exec("python3", ["-I", under(appHome(), "mods/codexy-files/preview.py"), file, under(appHome(), cache)]).catch(() => null);
          if (result?.code === 0) {
            const preview = JSON.parse(result.stdout);
            if (!current()) { await release(preview); return; }
            this.preview = preview;
            return;
          }
          if (!current()) return;
          if (!hasSource.test(path)) {
            this.fileError = "Preview unavailable. Open this file in its default app.";
            return;
          }
          this.source = true;
        }
        const text = await readTextFile(file, { on });
        if (!current()) return;
        if (text === null) { this.fileError = "This file is no longer available"; return; }
        if (text.includes("\0")) { this.fileError = "Binary file · no text preview"; return; }
        const t = theme(), ext = path.includes(".") ? path.split(".").pop().toLowerCase() : "txt";
        this.code = EditorState.new({ language: LANG[ext] ?? ext, readonly: true,
          value: text.length > 400000 ? text.slice(0, 400000) + "\n… (file truncated)" : text,
          syntax: { keyword: t.ansi5, string: t.ansi2, comment: t.dim, function: t.ansi4, type: t.ansi3, number: t.ansi1, constant: t.ansi6 } });
      } catch { if (current()) this.fileError = "Cannot preview this file (binary, too large, or unreadable)"; }
      finally { if (current()) cx.notify(); }
    });
  }

  rows(prefix, depth, out, t) {
    if (out.length >= TOTAL || depth > 40) return out;
    for (const entry of this.entries.get(prefix) ?? []) {
      if (out.length >= TOTAL) break;
      const path = prefix ? `${prefix}/${entry.name}` : entry.name, open = this.folders.has(path), mark = this.marks[under(this.root, path)];
      out.push(h_flex().id(`file-${path}`).h(28).flex_none().pl(8 + depth * 18).pr(8).gap(7).items_center().rounded(7).cursor_pointer().hover(s => s.bg(t.hover))
        .when(path === this.selected, el => el.bg(t.selected))
        .when(!entry.dir && local(this.on), el => el.on_mouse_down("right", (_e, cx) => this.contextMenu(path, cx)))
        .on_click((_e, cx) => entry.dir ? this.toggle(path, cx) : this.show(path, cx))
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
    const bare = props()?.bare === true;
    return v_flex().id("files").size_full().min_h(0).overflow_hidden().text_color(t.foreground).text_size(13)
      .when(this.file && local(this.on), el => el.on_mouse_down("right", (_e, cx) => this.contextMenu(this.file, cx)))
      .when(!bare, el => el.rounded(10).bg(t.background).border_1().border_color(t.border))
      .child(h_flex().h(bare ? 32 : 42).flex_none().px(14).gap(8).items_center()
        .when(bare, el => el.text_size(12.5))
        .when(!bare, el => el.border_b(1).border_color(t.border))
        .when(Boolean(this.file), el => el.child(div().id("files-back").w(20).cursor_pointer().text_color(t.muted).on_click((_e, cx) => { this.show(null); cx.notify(); }).child("←")))
        .when(!this.file, el => el.child(div().font_semibold().child("Files")))
        .child(div().flex_1().min_w(0).truncate().when(!this.file, el => el.text_right().text_color(t.dim))
          .text_size(bare ? 12.5 : 12).child((this.file ?? this.root)?.split(/[\\/]/).pop() ?? ""))
        .when(this.file && this.rich && hasSource.test(this.file), el =>
          el.child(div().id("toggle-source").text_color(t.accent).cursor_pointer().text_size(12).child(this.source ? "Preview" : "Source")
            .on_click((_e, cx) => { this.show(this.file, cx, !this.source); cx.notify(); })))
        .when(this.file && local(this.on), el => el.child(h_flex().id("open-file").size(26).items_center().justify_center()
          .tooltip(openLabel).accessibility_label(openLabel).rounded(6).cursor_pointer().hover(s => s.bg(t.hover))
          .on_click((_e, cx) => launch(under(this.root, this.file), "open-default", cx)).child(external()))))
      .when(!this.file, el => el.child(v_flex().id("files-tree").flex_1().min_h(0).overflow_y_scrollbar().p(6).children(this.rows("", 0, [], t))
        .when(Boolean(this.error) || !this.entries.get("")?.length, el => el.child(div().p(8).text_size(12).text_color(t.dim).child(this.error || (this.loading ? "Loading files…" : this.root ? "No files" : "No folder"))))
        .when(this.limited, el => el.child(div().p(8).text_size(11).text_color(t.dim).child("File list limited to 500 entries per folder and 5,000 total")))))
      .when(Boolean(this.file), el => el.child(this.preview ? renderPreview(this.preview, t, under(this.root, this.file)) : this.code
        ? Editor.new(this.code).font_family(font.font_family).text_size(font.font_size).flex_1().min_h(0)
        : div().p(12).text_color(t.dim).child(this.fileError || "Loading file…")));
  }
}
