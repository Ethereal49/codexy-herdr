// Adapted from Herdr Desktop v0.1.21's tabs mod for Codexy Herdr.
import { div, svg, image } from 'gpui-kit';
import { v_flex, h_flex, ScrollHandle } from 'gpui-base';
import {
  spaces, panes, agents, theme, run, shared, setShared,
  props, openOverlay, closeOverlay, layout, settings, window,
} from 'herdr';
import { MOD, KEY } from '../profile.mjs';
import { sectionFor, sessionLead, sessionName, moved } from '../model.mjs';
import { config } from '../preferences.js';
import { icon } from '../widgets.js';
import { linkedPanes, AgentTitles } from '../sessions/titles.js';
import { deskPage, leaveHome } from './pages.js';

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

export const isProjectPage = (tab, ps) => tab.panes === 1 && ps.some(p => p.tab === tab.id && p.mod === MOD);

export function addProjectPage(space) {
  run('tab.new', { space, name:'Project', mod:MOD, props:{mode:'project-home',project:space}, focus:false });
}

export function closeTab(id, uncertain = false) {
  const space = spaces().find(w => w.tabs.some(t => t.id === id));
  if (!space) return;
  const ps = panes();
  const last = !space.machine && space.tabs.every(t => t.id === id || isProjectPage(t, ps));
  if (!uncertain && !last) return run('tab.close', { id });
  if (last && space.tabs.length === 1) addProjectPage(space.id);
  openOverlay({ mod:'confirm', kind:'dialog', width:420, height:175, props:{
    title:uncertain ? 'Close without a sidebar entry?' : 'Close session?',
    detail:uncertain ? 'Herdr could not match a session to its history. It may disappear from the sidebar. Cancel to keep the tab open.'
      : 'This ends the session’s terminals. The project stays open.',
    command:{name:'tab.close',args:{id}},
  } });
}

const stripKey = KEY + '.sessionTabs';
const stripState = () => shared(stripKey) ?? { open: [], closed: [] };
const PIN_WIDTH = 108, ROW_HEIGHT = 46, TAB_GAP = 3;

function setOpen(id, show) {
  const state = stripState();
  if (!id || state.open.includes(id) === show) return;
  const existing = new Set(spaces().flatMap(s => s.tabs.map(t => t.id)));
  const keep = key => key !== id && existing.has(key);
  const open = state.open.filter(keep), closed = state.closed.filter(keep);
  (show ? open : closed).push(id);
  setShared(stripKey, { open, closed, pinned: (state.pinned ?? []).filter(key => existing.has(key)) });
}

function pinTab(id, pin) {
  const state = stripState();
  if (!state.open.includes(id)) return;
  state.pinned = (state.pinned ?? []).filter(key => key !== id);
  if (pin) state.pinned.push(id);
  setShared(stripKey, state);
}

function locations(config, all) {
  const sections = new Map(config.sections.map(s => [s.id, s.name]));
  const overrides = shared(KEY + '.tabSections') ?? {};
  const rows = new Map();
  for (const space of all) {
    const parent = sections.get(sectionFor(config, space));
    for (const tab of space.tabs) {
      const section = sections.get(config.filedTabs?.[tab.id]) ?? sections.get(overrides[tab.id]) ?? parent;
      rows.set(tab.id, { tab, space, section });
    }
  }
  return rows;
}

function sessions(config, all, ps) {
  const { open, closed, pinned = [] } = stripState();
  const rows = locations(config, all);
  const resolve = id => {
    const row = rows.get(id);
    if (!row) return;
    const lead = sessionLead(row.tab, ps);
    if (lead) return { ...row, name: sessionName(row.tab, ps), program: lead.program };
  };
  const pins = pinned.filter(id => open.includes(id)).map(resolve).filter(Boolean);
  const regular = open.filter(id => !pinned.includes(id)).map(resolve).filter(Boolean);
  return { shown: pins.concat(regular), pinCount: pins.length, hidden: closed.map(resolve).filter(Boolean).reverse() };
}

export default class SectionTabs {
  static locations(config) { return locations(config, spaces()); }

  static open(id) { setOpen(id, true); }

  static select(id) {
    SectionTabs.open(id);
    leaveHome();
    run('tab.select', { id });
  }

  // run() queues the launch but returns no tab ID. Only match a new foreground tab for this request.
  static launch(command, args) {
    const all = spaces(), creating = command === 'space.new';
    setShared(stripKey + '.launch', {
      space: creating ? null : args.space ?? all.find(s => s.active)?.id,
      before: creating ? all.map(s => s.id) : all.flatMap(s => s.tabs.map(t => t.id)),
      until: Date.now() + 5000,
    });
    leaveHome();
    run(command, args);
  }

  static restoreLast(config, ps) {
    const row = sessions(config, spaces(), ps).hidden[0];
    if (row) SectionTabs.open(row.tab.id);
    return row?.name;
  }

  static visibility(id) {
    const hidden = !stripState().open.includes(id);
    return { hidden, toggle: () => setOpen(id, hidden) };
  }

  static openMenu(id, space, address) {
    openOverlay({ mod: MOD, kind: 'popup', width: 226,
      props: { mode: 'tab-menu', target: { id, space, ...(address ? { address } : {}) } } });
  }

  static close(id) {
    const saved = shared(KEY + '.sessions') ?? {};
    const local = agents().some(a => a.tab === id && !a.address.includes('/')) ||
      panes().some(p => p.tab === id && (p.program?.agent || saved[p.terminal]) && p.terminal && !p.terminal.includes('/'));
    if (local) run(MOD + '.close-session-' + id);
    else closeTab(id);
  }

  static sessionMenu({ id, space }, { root, item, line, done }) {
    const { hidden, toggle } = SectionTabs.visibility(id);
    const pinned = stripState().pinned?.includes(id);
    const count = panes().filter(p => p.tab === id).length;
    const close = count > 1 ? `Close session (${count} panes)` : 'Close session';
    if (!hidden) root.child(item('pin-tab', pinned ? 'Unpin tab' : 'Pin tab',
      done(() => pinTab(id, !pinned)), pinned ? 'pin-off' : 'pin'));
    return root.child(item('rename-tab', 'Rename', done(() => run('tab.rename', { id })), 'square-pen'))
      .child(item('new-tab', 'New tab', done(() => SectionTabs.launch('tab.new', { space })), 'plus'))
      .child(item(hidden ? 'show-tab' : 'hide-tab', hidden ? 'Show in tab bar' : 'Hide from tab bar',
        done(toggle), hidden ? 'plus' : 'minus'))
      .child(line())
      .child(item('close-session', close, done(() => SectionTabs.close(id)), 'x'));
  }

  constructor() {
    this.titles = new AgentTitles();
    this.pressed = null;
    this.scroll = ScrollHandle.new();
    try { this.panels = JSON.parse(localStorage.getItem("panels") ?? "{}"); } catch { this.panels = {}; }
    if (!this.panels || typeof this.panels !== "object" || Array.isArray(this.panels)) this.panels = {};
    this.swipe = { acc: 0, steps: 0, at: 0, last: 0 };
  }

  dragOver(id, index, pinned, e, cx) {
    const from = this.pressed;
    if (!from) return;
    if (e.pressed_button !== 'left') return this.endDrag(cx);
    if (!from.dragging && Math.hypot(e.position.x - from.origin.x, e.position.y - from.origin.y) < 5) return;
    const after = e.local_position.x > e.bounds.width / 2;
    const slot = index + (after ? 1 : 0);
    const target = from.pinned === pinned && slot !== from.index && slot !== from.index + 1 ? id : null;
    if (from.dragging && from.target === target && from.after === after) return;
    Object.assign(from, { dragging:true, target, after, slot });
    cx.notify();
  }

  endDrag(cx, drop = false) {
    const from = this.pressed;
    this.pressed = null;
    if (!from?.dragging) return;
    cx.notify();
    if (!drop || !from.target) return;
    const state = stripState(), group = from.pinned ? 'pinned' : 'open';
    const valid = id => state.open.includes(id) && Boolean(state.pinned?.includes(id)) === from.pinned;
    if (!valid(from.id) || !valid(from.target)) return;
    state[group] = moved(state[group], from.id, from.target, from.after);
    setShared(stripKey, state);
  }

  // One tab per wheel notch. A touchpad or smooth-scrolling mouse sends many
  // small events per gesture: a short swipe or one smoothed notch (about
  // 25 px) switches one tab, a longer swipe keeps going a tab per 60 px, at
  // most one every 100 ms so each shows.
  wheel(e, tabs, index) {
    const step = delta => {
      if (!delta || !tabs.length) return;
      const start = index < 0 && delta > 0 ? 0 : index;
      const next = (start - Math.sign(delta) + tabs.length) % tabs.length;
      if (next !== index) SectionTabs.select(tabs[next].tab.id);
    };
    if (e.delta_lines) {
      step(e.delta_lines.y);
      return;
    }
    const s = this.swipe, now = Date.now();
    // Phases often arrive only as moves (a macOS touchpad included): a pause
    // or a turn starts a new gesture.
    if (e.touch_phase === "started" || now - s.at > 250 || e.delta.y * s.acc < 0) Object.assign(s, { acc: 0, steps: 0 });
    s.at = now;
    s.acc += e.delta.y;
    const need = s.steps ? 60 : 20;
    if (Math.abs(s.acc) < need || now - s.last < 100) return;
    s.acc -= Math.sign(s.acc) * need;
    s.steps++;
    s.last = now;
    step(e.delta.y);
  }

  // The side panel is remembered per space: switching shows that space's choice
  // (closed if it never had one), and opening or closing it records it.
  syncPanel(space, panel, body, enabled) {
    if (!space || !panel) return;
    const now = panel.hidden ? null : body?.active ?? null;
    if (space.id !== this.space) {
      const first = this.space === undefined;
      this.space = space.id; this.pending = null;
      if (!(first && !(space.id in this.panels))) {
        const stored = this.panels[space.id] ?? null, want = enabled.includes(stored) ? stored : null;
        if (want !== now) {
          this.pending = { want, until: Date.now() + 1000 };
          if (want) { run("layout.select", { stack: "panel-body", child: want }); run("layout.show", { id: "panel" }); }
          else run("layout.hide", { id: "panel" });
          return;
        }
      }
    }
    // Until the restore lands (or something else won), the old state isn't a choice.
    if (this.pending) {
      if (this.pending.want !== now && Date.now() < this.pending.until) return;
      this.pending = null;
    }
    if (this.panels[space.id] === now) return;
    this.panels[space.id] = now;
    localStorage.setItem("panels", JSON.stringify(this.panels));
  }

  render(cx) {
    this.titles.refresh(agents(), Date.now(), cx);
    const ps = linkedPanes().map(p => this.titles.apply(p));
    const c = config(), overlay = props().overlay;
    return this.strip(c, ps, overlay);
  }

  strip(config, ps, overlay) {
    const t = theme(), all = spaces(), space = all.find(p => p.active);
    const request = !overlay && shared(stripKey + '.launch');
    if (request) {
      const tab = space?.tabs.find(t => t.active);
      const matches = tab && (request.space ? space.id === request.space && !request.before.includes(tab.id)
        : !request.before.includes(space.id));
      if (Date.now() > request.until) setShared(stripKey + '.launch', null);
      else if (matches) {
        setShared(stripKey + '.launch', null);
        SectionTabs.open(tab.id);
      }
    }
    const { shown, hidden, pinCount } = sessions(config, all, ps);
    const active = shown.findIndex(x => x.space.active && x.tab.active);
    const selected = shown[active]?.tab.id;
    const home = deskPage() !== 'work-body';
    // Keep whole tabs in view when zooming or resizing the sidebar.
    const available = this.available ?? 242;
    // Reserve one full session slot even when pins overflow.
    const fixed = Math.min(pinCount, Math.max(0, Math.floor((available + TAB_GAP - 189) / (PIN_WIDTH + TAB_GAP))));
    const remaining = available + TAB_GAP - fixed * (PIN_WIDTH + TAB_GAP);
    const scrollSlots = Math.max(1, Math.floor(remaining / 189));
    const count = Math.max(1, Math.min(scrollSlots, shown.length - fixed));
    const width = Math.floor(remaining / count) - TAB_GAP;
    const tabWidth = shown.length - fixed > scrollSlots ? width : Math.min(242, width);
    const drag = this.pressed;
    // Both halves bordering a gap point to the same line, outside the tab borders.
    const dropLine = () => {
      const pins = Math.min(drag.slot, pinCount);
      const x = pins * (PIN_WIDTH + TAB_GAP) + (drag.slot - pins) * (tabWidth + TAB_GAP);
      const targetIndex = drag.after ? drag.slot - 1 : drag.slot;
      const offset = targetIndex < fixed ? 0 : this.scroll.offset().x;
      return div().id('drop-edge').absolute().top(11).bottom(11).w(2).rounded(1).bg(t.accent)
        .left(Math.max(0, Math.min(available - 2, x - offset - TAB_GAP / 2 - 1)));
    };
    const scrollIndex = active - fixed;
    const resized = tabWidth !== this.tabWidth || scrollSlots !== this.scrollSlots;
    if (!overlay && scrollIndex >= 0 && (selected !== this.selected || scrollIndex !== this.selectedIndex || resized)) {
      const first = Math.max(0, scrollIndex - scrollSlots + 1);
      const alignLeft = fixed === pinCount && resized && this.tabWidth && this.scroll.offset().x > first * (tabWidth + TAB_GAP);
      this.scroll.scroll_to_item(alignLeft ? first : scrollIndex);
    }
    this.selected = selected;
    this.selectedIndex = scrollIndex;
    this.scrollSlots = scrollSlots;
    this.tabWidth = tabWidth;
    const stop = (_e, cx) => cx.stop_propagation();
    const button = (id, label, action) => div().id(id).size(26).flex_none().flex().items_center().justify_center().rounded(6).text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground))
      .on_mouse_down("left", stop).on_click(action).child(label);
    const item = ({ tab, space: owner, program, name, section }, i) => {
      const current = i === active && !home;
      const pinned = i < pinCount;
      const short = pinned && !overlay;
      const label = [pinned && 'Pinned', section, owner.name, program?.name, name].filter(Boolean).join('  /  ');
      const row = h_flex().id('tab-' + tab.id).relative().h(ROW_HEIGHT).px(short ? 5 : 8).gap(6).rounded(8).items_center()
        .flex_none().when(!overlay, el => el.w(short ? Math.min(PIN_WIDTH, available) : tabWidth))
        .cursor_pointer().when(!this.pressed?.dragging, el => el.tooltip(label)).accessibility_label(label)
        .on_mouse_down('right', (e, cx) => {
          stop(e, cx);
          if (overlay) closeOverlay(overlay);
          SectionTabs.openMenu(tab.id, owner.id);
        })
        .border(1).border_color(current ? t.border : t.chrome).bg(current ? t.raised : t.chrome)
        .text_color(current ? t.foreground : t.muted).hover(el => el.bg(t.hover).text_color(t.foreground))
        .child((!program?.icon ? svg('icons/shell.svg') : program.tint ? svg(program.icon) : image(program.icon)).size(16).flex_none())
        .when(short, el => el.child(icon('pin', 10).absolute().left(16).top(5).text_color(t.accent)))
        .child(v_flex().flex_1().min_w(0).gap(1)
          .when(!short, col => col.child(h_flex().items_center().gap(4).text_size(11).text_color(t.muted)
            .when(pinned, el => el.child(icon('pin', 11).text_color(t.accent)))
            .child(div().max_w(overlay ? 112 : 66).min_w(0).truncate().child(section))
            .child(div().flex_none().text_color(t.dim).child('/'))
            .child(div().flex_1().min_w(0).truncate().child(owner.name))))
          .child(h_flex().items_center().gap(5)
            .child(div().min_w(0).truncate().text_size(13).font_medium().child(tab.zoomed ? name + ' Z' : name))
            .when(tab.status === 'working', el => el.child(svg('mods/workspace-chrome/spinner.svg').size(12).flex_none().text_color(t.working).spin(900)))
            .when(tab.status === 'blocked' || tab.status === 'done', el => el.child(div().size(6).flex_none().rounded(3).bg(t[tab.status])))));
      const activate = preview => {
        if (preview) run(MOD + '.preview-' + tab.id);
        else SectionTabs.select(tab.id);
      };
      if (overlay) return row.on_click(e => { closeOverlay(overlay); activate(e?.modifiers?.alt); });
      if (drag?.dragging && drag.id === tab.id) row.opacity(0.5);
      row.on_mouse_down('left', (e, cx) => {
        stop(e, cx);
        this.pressed = { id: tab.id, index:i, pinned, origin:e.position, preview: e.modifiers?.alt };
        if (e.click_count === 2) run('tab.rename', { id: tab.id });
      }).on_mouse_move((e,cx) => this.dragOver(tab.id, i, pinned, e, cx))
      .on_mouse_up('left', (_e,cx) => {
        const from = this.pressed;
        this.endDrag(cx, from?.target === tab.id);
        if (from?.id === tab.id && !from.dragging) activate(from.preview);
      });
      if (short) return row;
      return row.child(h_flex().id('close-' + tab.id).size(20).items_center().justify_center().rounded(5).flex_none()
        .text_color(t.dim).hover(s => s.bg(t.selected).text_color(t.foreground))
        .tooltip('Hide from tab bar').accessibility_label('Hide ' + name + ' from tab bar')
        .on_mouse_down('left', stop).on_click((e, cx) => { stop(e, cx); setOpen(tab.id, false); })
        .child(svg('mods/pane/close.svg').size(12)));
    };
    if (overlay) {
      const list = v_flex().id('open-tabs').flex_1().min_h(0).pr(10).overflow_y_scrollbar().mode('always').track_scroll(this.scroll)
      .children(shown.map(item))
      .when(hidden.length, el => el.child(div().h(30).flex_none().px(8).py(6).text_color(t.dim).text_size(12).child('Hidden from tab bar'))
        .children(hidden.map(({ tab, name, space, section }) => h_flex().id('restore-tab-' + tab.id).flex_none().h(30).px(8).gap(8)
          .items_center().rounded(6).text_size(13).text_color(t.foreground).cursor_pointer().hover(r => r.bg(t.hover))
          .accessibility_label('Show ' + name + ' in tab bar').tooltip([section, space.name, name].join(' / '))
          .on_click(() => { SectionTabs.open(tab.id); closeOverlay(overlay); })
          .child(div().flex_1().min_w(0).truncate().child(name + ' · ' + space.name)).child(div().text_color(t.accent).child('Show')))));
      return v_flex().size_full().min_h(0).p(6).bg(t.chrome).child(list);
    }
    const root = layout(), sidebar = find(root, "sidebar"), w = window();
    // Old saved rails and a dragged-narrow sidebar can be smaller than the window buttons.
    const lightsPadding = w?.platform === "macos" && w.titlebar === "none" && !w.fullscreen && root?.traffic_lights
      ? Math.max(10, (root.traffic_lights[0] + 64) / settings().zoom - (sidebar?.hidden ? 0 : sidebar?.size?.px ?? 0))
      : 10;
    const panel = find(root, "panel"), body = find(root, "panel-body");
    const enabled = shared("workspace.panels") ?? ["files", "changes"];
    this.syncPanel(space, panel, body, enabled);
    const compact = this.width < 610 || (shown.length >= 3 && this.width < 800);
    const panelButton = (id, label, icon) => {
      const on = panel && !panel.hidden && body?.active === id;
      return h_flex().id(`panel-${id}`).h(26).px(8).gap(5).flex_none().items_center().rounded(6)
        .text_size(12).bg(on ? t.selected : t.chrome).text_color(on ? t.foreground : t.muted)
        .hover(s => s.bg(t.hover)).on_mouse_down("left", stop)
        .on_click(() => {
          if (on) run("layout.hide", { id: "panel" });
          else { run("layout.select", { stack: "panel-body", child: id }); run("layout.show", { id: "panel" }); }
        }).tooltip(label).accessibility_label(label).child(svg(icon).size(14)).when(!compact, el => el.child(label));
    };
    return h_flex().size_full().min_w(0).px(10).pl(lightsPadding).gap(3).items_center().bg(t.chrome).border_b(1).border_color(t.border)
      .on_size_change((size, cx) => { this.width = size.width / settings().zoom; cx.notify(); })
      .on_scroll_wheel(e => this.wheel(e, shown, active))
      .child(h_flex().id('session-strip').relative().flex_1().min_w(0).h_full().items_center().gap(TAB_GAP)
        .on_hover((on,cx) => { if (!on) this.endDrag(cx); })
        .when(this.pressed?.dragging, el => el.on_window_mouse_up('left', ({local_position:p, bounds:b},cx) => {
          this.endDrag(cx, p && b && p.x >= 0 && p.x < b.width && p.y >= 0 && p.y < b.height);
        }))
        .on_size_change((size, cx) => {
          this.available = size.width / settings().zoom;
          cx.notify();
        })
        .children(shown.slice(0, fixed).map(item))
        .child(h_flex().id("tab-scroll").flex_1().min_w(0).h_full().items_center().gap(TAB_GAP).overflow_x_scroll().track_scroll(this.scroll)
          .children(shown.slice(fixed).map((row, i) => item(row, i + fixed))))
        .when(drag?.target, el => el.child(dropLine())))
      .when(shown.length > 1 || hidden.length > 0, el => el.child(button('tab-list', svg('mods/workspace-chrome/chevron-down.svg').size(14), () => {
        const rows = shown.length * ROW_HEIGHT + (hidden.length ? (1 + hidden.length) * 30 : 0);
        const maxRows = Math.max(1, Math.min(9, Math.floor((globalThis.window.viewport_size().height / settings().zoom - 94) / ROW_HEIGHT)));
        const height = Math.min(rows, maxRows * ROW_HEIGHT) + 14; // 6 px padding and 1 px frame on each side.
        openOverlay({ mod: MOD, kind: 'popup', width: 336, height, props: { mode: 'tab-list' } });
      }).tooltip('Open and hidden tabs')))
      .child(button("tab-new", "+", () => openOverlay({ mod: MOD, kind: 'popup', width: 250,
        props: { mode: 'new-session', project: space?.id, strip: true } })))
      .when(enabled.includes("files"), el => el.child(panelButton("files", "Files", "mods/files/file.svg")))
      .when(enabled.includes("changes"), el => el.child(panelButton("changes", "Changes", "mods/changes/changes.svg")))
      .when(w?.buttons, el => el.child(button("minimize", w.platform === "windows" ? svg("mods/tabs/win-min.svg").size(16) : "−", () => run("window.minimize")))
        .child(button("maximize", w.platform === "windows" ? svg(`mods/tabs/${w.maximized ? "win-restore" : "win-max"}.svg`).size(16) : "□", () => run("window.maximize")))
        .child(button("close-window", w.platform === "windows" ? svg("mods/tabs/win-close.svg").size(16) : svg("mods/pane/close.svg").size(13), () => run("window.close"))));
  }
}

export function focus(a, cx) {
  SectionTabs.open(a.tab ?? panes().find(p => p.pane === a.pane)?.tab);
  leaveHome();
  run('pane.focus', { pane: a.pane });
  cx.notify();
}
export function peek(address) {
  leaveHome();
  run('terminal.peek', { terminal: address });
}
