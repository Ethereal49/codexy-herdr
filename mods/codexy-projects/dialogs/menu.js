import { div } from 'gpui-kit';
import { v_flex, h_flex, InputState, Input } from 'gpui-base';
import { spaces, panes, agents, knownAgents, exec, theme, run, shared, props, openOverlay, closeOverlay, notify } from 'herdr';
import { MOD, KEY } from '../profile.mjs';
import { sectionFor, removeSection, projectFolder, sessionLead, placeOf } from '../model.mjs';
import { openProject } from '../sessions/launch.mjs';
import { linksForPast, linksForTab } from '../sessions/links.mjs';
import { config, save, SORTS, mark, pinSaved, homeName } from '../preferences.js';
import { icon, programIcon, stop, dialogButton } from '../widgets.js';
import { popup, nameDialog, importDialog, worktreeDialog, start } from './open.js';
import { deskPage, onHome, openInbox, toggleHome } from '../desk/pages.js';
import SectionTabs from '../desk/tabs.js';

// A space's checkout: "main" (a repo's own), "linked" (a worktree), or null.
async function checkout(folder, on) {
  const top = await exec('git', ['rev-parse', '--show-toplevel'], { cwd: folder, on });
  const common = await exec('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd: folder, on });
  if (top.code !== 0 || common.code !== 0) return null;
  return common.stdout.trim() === `${top.stdout.trim()}/.git` ? 'main' : 'linked';
}


export default class Menu {
  init(p, cx) {
    const { mode } = p;
    this.handle = cx.focus_handle();
    this.menuAt = 0;
    if (mode !== 'section') this.handle.focus();
    if (mode === 'project-menu') {
      const s = spaces().find(s => s.id === p.project);
      if (s) cx.spawn(async cx => { this.checkout = await checkout(projectFolder(s, panes()), s.machine).catch(() => null); cx.notify(); });
    }
    if (mode === 'new-session') {
      const s = p.project ? spaces().find(s => s.id === p.project) : null;
      this.agents = null;
      cx.spawn(async cx => {
        try { this.agents = (await knownAgents({ on: s?.machine ?? undefined })) ?? []; }
        catch { this.agents = []; }
        cx.notify();
      });
    }
    if (mode === 'section') {
      this.input = InputState.new({ value: p.name ?? '' });
      this.input.on('change', (_e, cx) => cx.notify());
      this.input.on('submit', () => this.submitSection());
      if (p.name) this.input.set_selected_range({ start: 0, end: p.name.length });
      this.input.focus();
      cx.timer.after(600, () => this.input.focus());
    }
  }
  submitSection() {
    const name = this.input.value().trim();
    if (!name) return;
    const c = config(), p = props();
    if (p.section) c.sections = c.sections.map(s => s.id === p.section ? { ...s, name } : s);
    else c.sections.push({ id: `section-${Date.now()}`, name });
    save(c); closeOverlay(p.overlay);
  }
  render() {
    const p = props(), t = theme(), c = config();
    this.menuItems = [];
    const done = fn => (e, cx) => { closeOverlay(p.overlay); fn(e, cx); };
    const copyAction = (text, title) => done((_e, cx) => { cx.write_to_clipboard(text); notify({ title }); });
    const line = () => div().mx(7).my(4).h(1).bg(t.border);
    const heading = text => div().px(8).pt(4).pb(6).text_size(11).text_color(t.dim).child(text);
    const item = (id, text, action, glyph, checked = false) => {
      const index = this.menuItems.push(action) - 1;
      return h_flex().id(id).h(31).flex_none().px(8).gap(9).items_center().rounded(7).cursor_pointer().text_color(t.foreground)
        .when(index === this.menuAt, el => el.bg(t.selected)).hover(s => s.bg(t.hover))
        .on_mouse_down('left', stop).on_click(action)
        .child(typeof glyph === 'string' ? icon(glyph).text_color(t.muted) : glyph).child(div().flex_1().min_w(0).truncate().child(text))
        .when(checked, el => el.child(icon('check')));
    };
    const root = v_flex().id('projects-popup').track_focus(this.handle).on_key_down((e, cx) => {
      const n = this.menuItems.length;
      if (e.key === 'escape') closeOverlay(p.overlay);
      else if (p.mode === 'section') return;
      else if (p.mode === 'new-session' && /^[1-9]$/.test(e.key) && !e.modifiers?.platform && !e.modifiers?.control && !e.modifiers?.alt) {
        const n = Number(e.key);
        if (n <= (this.agents?.filter(a => a.installed).length ?? 0)) this.menuItems[n](e, cx);
      }
      else if (n && e.key === 'down') this.menuAt = (this.menuAt + 1) % n;
      else if (n && e.key === 'up') this.menuAt = (this.menuAt + n - 1) % n;
      else if (n && e.key === 'enter') this.menuItems[this.menuAt](e, cx);
      else return;
      cx.stop_propagation(); cx.notify();
    }).w_full().min_h(0).p(5).bg(t.popover).text_color(t.foreground).text_size(12.8);
    if (p.mode === 'workspace-menu') {
      return root.child(item('open-home','Home',done(toggleHome),'monitor',onHome()))
        .child(item('workspace-activity',c.activity ? 'Projects view' : 'Activity view',done(()=>run(MOD + '.activity')),'activity'))
        .child(item('workspace-inbox','PR Inbox',done(openInbox),'inbox',deskPage()==='pr-inbox'))
        .child(item('restore-last','Restore hidden tab   ⇧⌘T',done(()=>run(MOD + '.restore')),'unarchive'))
        .child(line())
        .child(item('new-section','New section',done(()=>nameDialog({})),'layers'))
        .child(item('global-add-project','Add project',done(()=>run(MOD + '.add-project')),'folder-plus'))
        .child(item('workspace-machines','Machines & worktrees',done(()=>openOverlay({mod:MOD,props:{mode:'navigator'},kind:'popup',width:420,height:480})),'server'))
        .child(item('import-sessions','Import sessions',done(importDialog),'files'))
        .child(item('workspace-settings','Settings',done(()=>run('app.settings')),'settings'));
    }
    if (p.mode === 'past-menu' || p.mode === 'tab-menu') {
      const past = p.mode === 'past-menu', target = p.target, ps = panes();
      const tab = !past && spaces().flatMap(s=>s.tabs).find(x=>x.id===target.id);
      const address = target?.address ?? (tab && sessionLead(tab,ps)?.terminal);
      const sessionOf = shared(KEY+'.sessions') ?? {}, sessionKinds = shared(KEY+'.sessionKinds') ?? {};
      const markAddress = target?.address ?? (tab && (ps.find(p => p.tab === tab.id && p.terminal && sessionOf[p.terminal])?.terminal ?? sessionLead(tab, ps)?.terminal));
      const key = past ? p.id : sessionOf[markAddress] ?? markAddress;
      const links = past
        ? linksForPast({ kind: p.kind, id: p.id })
        : linksForTab({ tab, target, panes: ps, sessionOf, sessionKinds });
      const appendCopyItems = () => {
        if (!links.herdr && !links.sessionId && !links.native) return;
        root.child(line());
        if (links.herdr) root.child(item('copy-link', 'Copy link', copyAction(links.herdr, 'Session link copied'), 'link'));
        if (links.sessionId) root.child(item('copy-session-id', 'Copy session ID', copyAction(links.sessionId, 'Session ID copied'), 'copy'));
        if (links.native) root.child(item('copy-native-link', links.native.label, copyAction(links.native.url, links.native.title), 'external'));
      };
      root.child(item('preview-session','Preview   ⌥ click',done(()=>run(MOD + '.preview-'+(past?'past-'+p.id:target.address && agents().some(a=>a.address===address)?'address-'+address:target.id))),'panel-right'));
      if (key) root.child(item('mark-session',c.unread?.[key]?'Mark as read':'Mark as unread',done(()=>mark(key,!c.unread?.[key])),'circle-check'));
      if (past) {
        root.child(item('pin-session',p.pinned?'Unpin':'Pin to the top',done(()=>pinSaved(p)),p.pinned?'pin-off':'pin'));
        appendCopyItems();
        return root;
      }
      appendCopyItems();
      return SectionTabs.sessionMenu(target,{root:root.child(line()),item,line,done});
    }
    if (p.mode === 'new-session') {
      const s = p.project ? spaces().find(s => s.id === p.project) : null;
      const start = (argv, name) => SectionTabs.launch('tab.new', { ...(s ? { space: s.id } : {}), folder: p.folder, ...(argv ? { argv, name } : {}) });
      root.child(item('new-terminal', 'Terminal', done(() => start()), 'terminal'));
      if (this.agents === null) root.child(div().px(8).py(6).text_size(11.5).text_color(t.dim).child('Checking installed agents…'));
      else {
        const installed = this.agents.filter(a => a.installed);
        if (installed.length) {
          root.child(line()).child(heading('Start an agent'));
          for (const a of installed) root.child(item(`new-agent-${a.key}`, a.name, done(() => start(a.run, a.name)), programIcon(a, 15, t.muted) ?? icon('terminal')));
        } else root.child(div().px(8).py(6).text_size(11.5).text_color(t.dim).child('No agents installed.'));
      }
      if (p.strip) {
        root.child(line()).child(item('new-space', 'New space', done(() => run('space.new')), 'plus'));
        if (s) for (const action of ['new','open']) {
          const label = action === 'new' ? 'New worktree…' : 'Open worktree…';
          root.child(item(action+'-worktree', label, done(() => worktreeDialog({ action, space:s.id, folder:panes().find(p=>p.focused)?.cwd })), 'branch'));
        }
      }
      return root;
    }
    if (p.mode === 'section') {
      const empty = !this.input.value().trim();
      const button = (id, text, primary, action) => dialogButton(t, id, text, primary, !(primary && empty), action);
      return root.p(18)
        .child(h_flex().items_center().child(div().flex_1().text_size(15).font_semibold().child(p.section ? 'Rename section' : 'New section')).child(div().text_size(11).text_color(t.dim).child('Esc')))
        .child(div().pt(16).pb(7).text_size(11.5).text_color(t.dim).child('Name'))
        .child(Input.new(this.input).h(36).px(10).rounded(9).border_1().border_color(t.accent).bg(t.background).text_color(t.foreground))
        .child(h_flex().pt(20).gap(8).justify_end()
          .child(button('section-cancel', 'Cancel', false, () => closeOverlay(p.overlay)))
          .child(button('section-save', 'Save', true, () => this.submitSection())));
    }
    if (p.mode === 'sort') {
      const on = c.sort === 'priority' ? 'priority' : 'manual';
      return root.child(heading('Sort sessions')).children(SORTS.map(s => item(`sort-${s.id}`, s.label, done(() => { const fresh = config(); fresh.sort = s.id; save(fresh); }), s.icon, s.id === on)))
        .child(line()).child(heading('Codex, Claude, AGY and Pi'))
        .child(item('import-choose', 'Choose what to import…', done(() => run(MOD + '.import')), 'files'))
        .when(Boolean(c.imports), el => el.child(item('clear-import', 'Remove imported', done(() => run(MOD + '.clear-import')), 'x')));
    }
    if (p.mode === 'closed-menu') {
      const { folder, name } = p.project;
      root.child(item('open-project', 'Open project', done(() => start(openProject(p.project, config()))), 'folder-plus'));
      if (c.sections.length > 1) {
        root.child(line()).child(heading('Move to section'));
        for (const section of c.sections) root.child(item(`move-${section.id}`, section.name, done(() => {
          const fresh = config(); fresh.places = { ...fresh.places, [folder]: section.id }; fresh.folded[section.id] = false; save(fresh);
        }), 'layers', placeOf(c, folder) === section.id));
      }
      return root.child(line()).child(item('archive-project', `Archive ${name}`, done(() => {
        const fresh = config(); fresh.archived = { ...fresh.archived, projects: { ...fresh.archived?.projects, [folder]: true } }; save(fresh);
      }), 'archive'));
    }
    if (p.mode === 'open-elsewhere') {
      return root.child(div().px(8).pt(4).text_size(12.8).font_medium().child('Open in another app'))
        .child(div().px(8).pt(3).pb(7).text_size(11.5).text_color(t.muted).child('Two apps on one session can split its history. Close it there first if you can.'))
        .child(item('resume-anyway', 'Resume here anyway', done(() => { if (p.source) closeOverlay(p.source); start(p.spec); }), 'square-pen'))
        .child(item('resume-cancel', 'Cancel', done(() => {}), 'x'));
    }
    if (p.mode === 'section-menu') {
      root.child(item('rename-section', 'Rename section', done(() => nameDialog({ section: p.section, name: p.name })), 'square-pen'));
      const note = text => div().px(8).pt(2).pb(4).text_size(11).text_color(t.dim).child(text);
      if (c.sections.length < 2) return root.child(note('The last section stays: projects need one.'));
      return root.child(item('remove-section', 'Remove section', done(() => save(removeSection(config(), p.section))), 'x'))
        .child(note(`Its projects go to ${homeName(removeSection(c, p.section))}.`));
    }
    if (p.mode === 'project-menu') {
      const s = spaces().find(s => s.id === p.project);
      if (!s) return root.child(div().px(8).py(6).text_color(t.muted).child('Project is no longer open.'));
      root.child(item('new-session', 'New session', done(() => popup({ mode: 'new-session', project: s.id, folder: c.folders[s.id] || s.folder })), 'plus'))
        .child(item('rename-project', 'Rename project', done(() => run('space.rename', { id: s.id })), 'square-pen'));
      if (this.checkout) root.child(line())
        .child(item('new-worktree', 'New worktree', done(() => worktreeDialog({ space: s.id, action: 'new' })), 'git-branch'))
        .child(item('open-worktree', 'Open worktree', done(() => worktreeDialog({ space: s.id, action: 'open' })), 'git-branch'));
      if (this.checkout === 'linked') root.child(item('remove-worktree', 'Remove worktree', done(() => worktreeDialog({ space: s.id, action: 'remove' })), 'x'));
      if (c.sections.length > 1) {
        root.child(line()).child(heading('Move to section'));
        for (const section of c.sections) root.child(item(`move-${section.id}`, section.name, done(() => {
          const fresh = config(); fresh.membership[s.id] = section.id; fresh.folded[section.id] = false; save(fresh);
        }), 'layers', sectionFor(c, s) === section.id));
      }
      return root.child(line()).child(item('close-project', 'Close project', done(() => run('space.close', { id: s.id })), 'x'));
    }
    return root;
  }
}
