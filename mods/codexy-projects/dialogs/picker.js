import { div } from 'gpui-kit';
import { v_flex, h_flex, InputState, Input } from 'gpui-base';
import { spaces, exec, home, theme, run, props, closeOverlay } from 'herdr';
import { MOD } from '../profile.mjs';
import { duration } from '../model.mjs';
import {
  pickerGroups, filterPicker, pickerIds, pickerLevels, allPicked, setPicked, currentPicks,
  applyPicks, clearImport, leftOut, folderChoices,
} from './selection.mjs';
import { config, save, projectFolders, homeName } from '../preferences.js';
import { icon, programIcon, stop, hoverable, dialogButton } from '../widgets.js';
import { addFolder } from './open.js';
import { readIndex } from '../sessions/local.js';
import { KIND } from '../sessions/titles.js';

export default class Picker {
  init(p, cx) {
    this.handle = cx.focus_handle();
    if (p.mode === 'import') {
      this.filterInput('Search by title, project, Codex, Claude, AGY or Pi', cx);
      this.picks = currentPicks(config());
      this.openRows = new Set();
      cx.spawn(async cx => {
        try { this.source = await readIndex(); this.picker = pickerGroups(this.source); this.input.focus(); }
        catch (e) { this.pickerError = `Could not read Codex, Claude, AGY and Pi: ${e}`; }
        cx.notify();
      });
    }
    if (p.mode === 'add-project') {
      this.filterInput('Filter folders', cx);
      this.input.on('submit', () => this.chooseFirst?.());
      // Popups open at once and fill in: a USB disk can take seconds to list its first folder.
      this.beside = [];
      const parents = [...new Set(p.open.map(f => f.slice(0, f.lastIndexOf('/'))))].filter(f => f && f !== home());
      this.reading = parents.length;
      for (const parent of parents) cx.spawn(async cx => {
        try {
          const r = await exec('ls', ['-1p', parent]);
          if (r.code === 0) this.beside.push(...r.stdout.split('\n').filter(l => l.endsWith('/')).map(l => `${parent}/${l.slice(0, -1)}`));
        } catch {}
        this.reading--;
        cx.notify();
      });
    }
  }

  render() {
    const p = props(), t = theme();
    return p.mode === 'import' ? this.renderPicker(t, p) : this.renderAddProject(t, p);
  }

  filterInput(placeholder, cx) {
    this.input = InputState.new({ placeholder, value: '' });
    this.input.on('change', (_e, cx) => cx.notify());
    this.inputFocused = true;
    this.input.on('focus', (_e, cx) => { this.inputFocused = true; cx.notify(); });
    this.input.on('blur', (_e, cx) => { this.inputFocused = false; cx.notify(); });
    this.input.focus();
    cx.timer.after(600, () => this.input.focus());
  }
  dialogKey(e, cx, p) {
    if (e.key === 'escape') { closeOverlay(p.overlay); cx.stop_propagation(); }
  }
  filterBox(t) {
    return Input.new(this.input).h(34).mt(14).px(10).flex_none().rounded(9).border_1().border_color(this.inputFocused ? t.accent : t.input).bg(t.background).text_color(t.foreground);
  }
  applyPicker(p) {
    const folderOf = projectFolders(), live = spaces().filter(s => !s.machine).map(s => ({ id: s.id, folder: folderOf(s) }));
    const any = Object.values(this.picks).some(level => Object.keys(level).length);
    save(any ? applyPicks(config(), this.source, this.picks, live) : clearImport(config()));
    run(MOD + '.refresh');
    closeOverlay(p.overlay);
  }
  // Each tick stands alone; All takes a row and everything under it.
  renderPicker(t, p) {
    const query = this.input.value().trim();
    const root = v_flex().id('import-picker').track_focus(this.handle).on_key_down((e, cx) => this.dialogKey(e, cx, p))
      .h(660).w_full().min_h(0).p(18).bg(t.popover).text_color(t.foreground).text_size(12.8)
      .child(h_flex().flex_none().items_center().child(div().flex_1().text_size(15).font_semibold().child('Import from Codex, Claude, AGY and Pi')).child(div().text_size(11).text_color(t.dim).child('Esc')))
      // There from the first frame: focus given to an input that isn't drawn yet is lost.
      .child(this.filterBox(t));
    if (!this.picker) return root.child(div().pt(16).text_size(12).text_color(this.pickerError ? t.blocked : t.dim).child(this.pickerError ?? 'Reading Codex, Claude, AGY and Pi…'));
    const shown = filterPicker(this.picker, query), levels = pickerLevels(shown);
    const isOpen = key => Boolean(query) || this.openRows.has(key);
    const flip = (ids, on) => (_e, cx) => { cx.stop_propagation(); this.picks = setPicked(this.picks, ids, on); cx.notify(); };
    const tick = (id, ids) => {
      const on = allPicked(this.picks, ids);
      return div().id(`tick-${id}`).size(15).flex_none().rounded(4).flex().items_center().justify_center().cursor_pointer()
        .when(on, el => el.bg(t.solid).text_color(t.solid_foreground).child(icon('check', 11))).when(!on, el => el.border_1().border_color(t.input))
        .on_mouse_down('left', stop).on_click(flip(ids, !on));
    };
    const fold = (key, level) => {
      const open = isOpen(key);
      return { open, row: hoverable(this, h_flex().id(`row-${key}`).h(30).flex_none().pl(level * 22).pr(8).gap(7).rounded(7).items_center().cursor_pointer(), key)
        .hover(el => el.bg(t.hover))
        .on_click((_e, cx) => { if (this.openRows.has(key)) this.openRows.delete(key); else this.openRows.add(key); cx.notify(); })
        .child(icon(open ? 'chevron-down' : 'chevron-right', 11).text_color(t.dim)) };
    };
    const every = (key, ids) => {
      const on = allPicked(this.picks, ids);
      return div().id(`all-${key}`).flex_none().px(6).h(20).rounded(5).flex().items_center().text_size(11).text_color(t.muted).cursor_pointer()
        .hover(el => el.bg(t.selected).text_color(t.foreground)).on_mouse_down('left', stop).on_click(flip(ids, !on)).child(on ? 'None' : 'All');
    };
    const tally = ids => {
      const list = ids.sessions, on = list.filter(id => this.picks.sessions[id]).length;
      return div().flex_none().text_size(11).text_color(on ? t.foreground : t.dim).child(!list.length ? '' : on ? `${on}/${list.length}` : String(list.length));
    };
    const sessionRow = (s, level, note) => {
      const on = Boolean(this.picks.sessions[s.id]), ids = { sessions: [s.id] };
      return h_flex().id(`pick-${s.id}`).h(28).flex_none().pl(level * 22).pr(8).gap(7).rounded(7).items_center().cursor_pointer().hover(el => el.bg(t.hover))
        .tooltip(`${s.title} · ${s.cwd}`).on_click(flip(ids, !on))
        .child(tick(s.id, ids)).child(div().flex_none().opacity(0.7).child(programIcon(KIND[s.kind], 14, t.foreground)))
        .child(div().flex_1().min_w(0).truncate().text_color(on ? t.foreground : t.muted).child(s.title))
        .when(Boolean(note), el => el.child(div().flex_none().max_w(150).truncate().text_size(11).text_color(t.dim).child(note)))
        .child(div().flex_none().text_size(11).text_color(t.dim).child(duration(Date.now() - s.at)));
    };
    const projectRows = (p, level) => {
      const key = `project:${p.folder}`, ids = pickerIds(p), own = { projects: [p.folder] }, { open, row } = fold(key, level);
      const head = row.tooltip(p.folder).child(tick(key, own)).child(icon('folder', 15).text_color(t.dim)).child(div().flex_1().min_w(0).truncate().child(p.name))
        .when(this.hovered === key && ids.sessions.length > 0, el => el.child(every(key, ids))).child(tally(ids));
      return open ? [head, ...p.sessions.map(s => sessionRow(s, level + 1))] : [head];
    };
    const rows = shown.groups.flatMap(g => {
      const key = `section:${g.section?.id ?? 'none'}`, ids = pickerIds(g), own = { sections: g.section ? [g.section.id] : [] }, { open, row } = fold(key, 0);
      // Closed, this is all that shows what's ticked inside.
      const foldersOn = ids.projects.filter(id => this.picks.projects[id]).length;
      const head = row.mt(4).when(Boolean(g.section), el => el.child(tick(key, own)))
        .child(div().flex_1().min_w(0).truncate().font_medium().text_color(g.section ? t.foreground : t.muted).child(g.section?.name ?? 'No section'))
        .when(this.hovered === key, el => el.child(every(key, ids)))
        .when(foldersOn > 0, el => el.child(div().flex_none().text_size(11).text_color(t.foreground).child(foldersOn === 1 ? '1 project' : `${foldersOn} projects`)))
        .child(tally(ids));
      return open ? [head, ...g.projects.flatMap(p => projectRows(p, 1)), ...g.loose.map(s => sessionRow(s, 1))] : [head];
    });
    const shelfKey = 'section:archived', shelf = { sessions: levels.archived }, archivedFold = fold(shelfKey, 0);
    const archivedHead = archivedFold.row.mt(4).child(icon('archive', 14).text_color(t.dim))
      .child(div().flex_1().min_w(0).truncate().font_medium().text_color(t.muted).child('Archived in Codex'))
      .when(this.hovered === shelfKey, el => el.child(every(shelfKey, shelf))).child(tally(shelf));
    const chip = (name, label, ids) => {
      const list = Object.values(ids)[0], level = Object.keys(ids)[0], on = list.filter(id => this.picks[level][id]).length, all = list.length > 0 && on === list.length;
      return h_flex().id(`chip-${name}`).h(26).px(9).gap(6).flex_none().rounded(7).border_1().border_color(all ? t.accent : t.input).items_center().cursor_pointer()
        .text_size(11.5).text_color(all ? t.foreground : t.muted).hover(el => el.bg(t.hover)).tooltip(all ? 'Untick all listed' : 'Tick all listed')
        .on_click(flip(ids, !all)).child(label).child(div().text_color(t.dim).child(`${on}/${list.length}`));
    };
    const empty = !Object.values(this.picks).some(level => Object.keys(level).length) && !config().imports;
    const note = leftOut(this.source);
    return root
      .child(h_flex().flex_none().pt(10).gap(6).items_center()
        .child(chip('sections', 'Sections', { sections: levels.sections }))
        .child(chip('projects', 'Projects', { projects: levels.projects }))
        .child(chip('sessions', 'Sessions', { sessions: levels.sessions }))
        .child(chip('archived', 'Archived', { sessions: levels.archived })))
      .child(div().flex_none().pt(9).pb(6).text_size(11).text_color(t.dim).child(`A project without its section goes to ${homeName(config())}. A session without its project stays in its section, or ${homeName(config())}.`))
      .child(v_flex().id('picker-list').flex_1().min_h(0).pr(10).overflow_y_scrollbar().mode('always')
        .children(rows).when(levels.archived.length > 0, el => el.child(archivedHead).children(archivedFold.open ? shown.archived.map(s => sessionRow(s, 1, (s.project ?? s.cwd).split('/').pop())) : []))
        .when(!rows.length && !levels.archived.length, el => el.child(div().px(8).py(10).text_size(12).text_color(t.dim).child('Nothing matches.'))))
      .child(h_flex().flex_none().pt(12).gap(8).items_center()
        .child(div().id('picker-left-out').flex_1().min_w(0).truncate().text_size(11).text_color(t.dim).tooltip(note).child(note))
        .child(dialogButton(t, 'picker-cancel', 'Cancel', false, true, () => closeOverlay(p.overlay)))
        .child(dialogButton(t, 'picker-apply', config().imports ? 'Apply' : 'Import', true, !empty, () => this.applyPicker(p))));
  }
  renderAddProject(t, p) {
    const choices = folderChoices({ known: p.known, open: p.open, beside: this.beside, query: this.input.value() });
    const choose = folder => { closeOverlay(p.overlay); addFolder(folder, p.section, p.links); };
    this.chooseFirst = choices.length ? () => choose(choices[0].folder) : null;
    return v_flex().id('add-project').track_focus(this.handle).on_key_down((e, cx) => this.dialogKey(e, cx, p))
      .h(460).w_full().min_h(0).p(18).bg(t.popover).text_color(t.foreground).text_size(12.8)
      .child(h_flex().flex_none().items_center().child(div().flex_1().text_size(15).font_semibold().child('Add project')).child(div().text_size(11).text_color(t.dim).child('Esc')))
      .child(this.filterBox(t))
      .child(h_flex().id('add-browse').h(32).mt(8).flex_none().px(8).gap(9).rounded(7).items_center().cursor_pointer().text_color(t.foreground).hover(el => el.bg(t.hover))
        .tooltip('Opens the system folder panel')
        .on_click(() => { closeOverlay(p.overlay); const c = config(); c.browsing = p.section; save(c); run(MOD + '.browse'); })
        .child(icon('folder-plus').text_color(t.muted)).child(div().child('Choose another folder…')))
      .child(div().flex_none().mx(7).my(5).h(1).bg(t.border))
      .child(v_flex().id('add-list').flex_1().min_h(0).pr(10).overflow_y_scrollbar().mode('always')
        .children(choices.map((c, i) => h_flex().id(`add-${c.folder}`).h(32).flex_none().px(8).gap(9).rounded(7).items_center().cursor_pointer().when(i === 0, el => el.bg(t.selected)).hover(el => el.bg(t.hover))
          .tooltip(c.folder).on_click(() => choose(c.folder))
          .child(icon('folder', 15).text_color(c.open ? t.dim : t.muted))
          .child(div().flex_none().max_w(200).truncate().text_color(c.open ? t.muted : t.foreground).child(c.name))
          .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.dim).child(c.parent))
          .when(c.open, el => el.child(div().flex_none().text_size(11).text_color(t.dim).child('Open')))))
        .when(this.reading > 0, el => el.child(div().px(8).py(8).text_size(11.5).text_color(t.dim).child('Reading nearby folders…')))
        .when(!choices.length && !this.reading, el => el.child(div().px(8).py(8).text_size(12).text_color(t.dim).child('No matching folder. Choose another folder above.'))));
  }
}
