import { div, svg } from 'gpui-kit';
import { h_flex, v_flex, Input } from 'gpui-base';
import { layout, run, settings, theme, focused, shared, setShared } from 'herdr';
import { KEY, RANK, agentName, sessionName } from './model.mjs';

const desk = () => layout()?.children?.find(n => n.id === 'work')?.children?.find(n => n.id === 'desk');
export const deskPage = () => desk()?.active ?? 'work-body';
export const onHome = () => deskPage() === 'home';
export function openInbox() {
  run('layout.select', { stack:'desk', child:'pr-inbox' });
}
export function leaveHome() {
  if (deskPage() !== 'work-body') run('layout.select', { stack: 'desk', child: 'work-body' });
}
export function toggleHome() {
  run('layout.select', { stack: 'desk', child: onHome() ? 'work-body' : 'home' });
}
export function homeTab(view, cx) {
  const t = theme(), active = onHome(), tab = focused()?.tab;
  if (deskPage() !== 'work-body' && view.lastTab && tab && tab !== view.lastTab) cx.timer.after(0, leaveHome);
  view.lastTab = tab;
  return h_flex().size_full().items_center().justify_center().child(h_flex().id('show-home').items_center().justify_center().w(76).h(30).gap(6)
    .rounded(8).cursor_pointer().font_medium().text_size(13).text_color(active ? t.accent : t.muted)
    .when(active, el => el.bg(t.accent + '1f')).hover(el => el.bg(t.hover).text_color(t.foreground))
    .tooltip(active ? 'Return to session' : 'Agent activity').on_click(toggleHome)
    .child(svg('mods/codexy-projects/home.svg').size(15)).child('Home'));
}

const labels = { all: 'All', blocked: 'Needs you', done: 'Unread', working: 'Working', idle: 'Idle' };
const color = (t, status) => status === 'idle' ? t.muted : t[status];
const dot = (c, size) => div().size(size).rounded(size).flex_none().bg(c);
const clock = ms => new Date(ms).toTimeString().slice(0, 5);
const outcome = event => ({error:'Failed', returned:'Returned'}[event.status] ?? 'Called');
const toolName = e => ['Git','Test','Build','Lint'].includes(e.card) && e.card !== e.name ? e.card + ' · ' + e.name : e.name;
const hour = 3600000;

// The sidebar observes transitions even while the desk shows a terminal.
// Only agent kinds, timings and states are shared. Tool events stay in Home's memory.
const pulseKey = 'codexy-projects.pulse';
export function recordPulse(view, agents, terms, now, visible) {
  const byAddress = new Map(agents.map(a => [a.address, a]));
  const live = new Map(terms.filter(k => k.state === 'live').map(k => [k.address, k]));
  const prev = view.timeline ?? shared(pulseKey) ?? {}, next = {};
  let dirty = false;
  // A detached worker can have no parent. Only a project pane makes it a session.
  for (const id of visible) {
    if (!id) continue;
    const a = byAddress.get(id), k = live.get(id) ?? {}, saved = view.sessionOf[id];
    const attached = view.states[saved];
    if (k.parent || !(a || attached || (k.status && (k.reported || k.program?.agent)))) continue;
    const source = a?.status ?? (k.reported ? k.status : null) ?? attached ?? k.status;
    const status = source === 'error' ? 'blocked' : RANK[source] ? source : 'idle';
    const kind = saved && view.index?.sessions.find(s => s.id === saved)?.kind;
    const old = prev[id]?.created === k.created_ms ? prev[id] : undefined;
    let points = old?.points ?? [], worked = old?.worked;
    const last = points.at(-1), since = a?.since ?? (saved && !k.reported ? null : k.status_ms);
    const turns = k.turn != null && old?.turn != null ? k.turn - old.turn : 0;
    if (last?.status !== status || turns) {
      const reported = since > 0 && since <= now && since >= (k.created_ms ?? 0) && (!last || since > last.at);
      const at = reported ? since : now;
      // The core advances the turn when work stops, including approval pauses.
      if (last?.status === 'working' && status !== 'working' && (turns === 0 || turns === 1)) {
        worked = { ms:(worked?.ms ?? 0) + at - last.at, estimated:!!(worked?.estimated || last.observed || !reported) };
      } else if (turns || (status === 'working' && last?.status !== 'blocked')) {
        worked = undefined;
      }
      points = [...points, reported ? { at, status } : { at, status, observed:true }];
      while (points.length > 240 || points[1]?.at < now - hour) points.shift();
      dirty = true;
    }
    if (kind !== old?.kind || old?.turn !== k.turn) dirty = true;
    next[id] = { created: k.created_ms, kind, turn:k.turn, worked, points };
  }
  view.timeline = next;
  if (dirty || Object.keys(prev).length !== Object.keys(next).length) setShared(pulseKey, next);
}

function elapsed(ms) {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(seconds / 60);
  const pad = n => String(n % 60).padStart(2, '0');
  if (minutes >= 60) return Math.floor(minutes / 60) + 'h ' + pad(minutes) + 'm';
  return minutes ? minutes + 'm ' + pad(seconds) + 's' : seconds + 's';
}

function timing({status, at, observed, worked}, now) {
  const date = new Date(at);
  const stamp = (date.getMonth()+1) + '/' + date.getDate() + ' ' + clock(at);
  const since = observed ? 'First observed ' : 'Since ';
  if (status === 'blocked') return ['Wait ' + (observed ? '~' : '') + elapsed(now-at), since + stamp];
  if (status === 'working') return [
    (observed || worked?.estimated ? '~' : '') + elapsed((worked?.ms ?? 0) + now-at),
    'Active time excluding waits · ' + since + stamp
  ];
  if (worked) return ['Ran ' + (worked.estimated ? '~' : '') + elapsed(worked.ms), 'Last active time excluding waits · ' + elapsed(worked.ms)];
  return [observed ? '—' : stamp, 'Run start unavailable · ' + since + stamp];
}

function timeline(t, points, now, span) {
  const start = now - span;
  const row = div().flex_1().min_w(0).relative().h(24).mx(8)
    .children([0, 25, 50, 75, 100].map(x => div().absolute().top(0).left(x + '%').w(1).h_full().bg(x === 100 ? t.accent + '60' : t.border)))
    .child(div().absolute().top(11).left(0).right(0).h(2).bg(t.border));
  points.forEach(({ status, at }, i) => {
    const left = Math.max(start, at), right = points[i + 1]?.at ?? now;
    if (right <= left) return;
    const c = color(t, status), height = status === 'idle' ? 4 : 8;
    row.child(div().absolute().top(12 - height / 2).left((left - start) * 100 / span + '%').w((right - left) * 100 / span + '%').h(height)
      .rounded(3).bg(c + (status === 'idle' ? '65' : 'bf')).tooltip(labels[status] + '   ' + clock(left) + ' – ' + clock(right)));
  });
  const c = color(t, points.at(-1).status);
  return row.child(h_flex().absolute().top(4).right(-8).size(16).rounded(8).items_center().justify_center().bg(c + '26').child(dot(c, 7)));
}

export function renderHome(view, cx, { agents, terms, ps, tabs, programIcon, kinds, icon, newSession }) {
  const t = theme();
  const now = Date.now(), span = view.minutes * 60000;
  const active = onHome();
  const opening = active && !view.wasHome;
  if (opening) {
    view.pulseScroll.scroll_to_item(0);
    cx.timer.after(0, () => { if (onHome()) view.handle.focus(); });
  }
  view.wasHome = active;
  const history = shared(pulseKey) ?? {}, sessions = shared(KEY + '.sessions') ?? {};
  const panes = new Map(ps.map(p => [p.terminal, p]));
  const live = new Map(agents.map(a => [a.address, a])), terminals = new Map(terms.filter(k => k.state === 'live').map(k => [k.address, k]));
  view.toolSources = [];
  const list = Object.entries(history).flatMap(([address, { points, kind, created, worked }]) => {
    const k = terminals.get(address), a = live.get(address), pane = panes.get(address);
    if (!pane || !tabs.has(pane.tab) || k?.parent || (!a && (!k || k.created_ms !== created))) return [];
    const program = a?.program ?? kinds[kind] ?? k?.program;
    const { tab, space, section } = tabs.get(pane.tab);
    const title = ps.filter(p => p.tab === tab.id).length === 1 ? sessionName(tab, ps)
      : a ? agentName(a) : k.name || pane.title || program?.name || address;
    const report = typeof k?.report?.msg === 'string' ? k.report.msg.trim().split('\n')[0] : '';
    const provider = { 'claude-code':'claude', claude:'claude', codex:'codex', antigravity:'agy', agy:'agy', pi:'pi' }[a?.app ?? program?.key] ?? kind;
    let events = [];
    if (k && provider && !address.includes('/')) {
      const status = points.at(-1).status, working = status === 'working';
      const source = [created, provider, sessions[address] ?? k.labels?.['codex.thread']].join(':');
      const key = [source, k.turn, status].join(':');
      view.toolSources.push({ address, created, source, key, kind:provider, working, sid:sessions[address] });
      const cached = view.toolCache.get(address);
      // Herdr advances the turn on completion. Keep its last call visible until the final read returns.
      if (cached?.source === source && (!working || cached.key === key)) {
        events = cached.events ?? [];
      }
    }
    const name = program?.key === 'antigravity' ? 'AGY' : program?.name ?? a?.app ?? 'Agent';
    const project = [section, space?.name ?? a?.space_name].filter(Boolean).join(' / ');
    const info = [name, project].filter(Boolean).join('  ·  ');
    const past = kind && sessions[address] && !address.includes('/') ? {kind, id:sessions[address]} : undefined;
    return [{ address, title, program, info, past, report, events, worked, points, ...points.at(-1),
      pane:pane.pane, tab:pane.tab }];
  });
  for (const id of view.toolCache.keys()) if (!terminals.has(id)) view.toolCache.delete(id);
  if (opening && view.toolSources.length) view.pollTools(cx);

  const width = view.bodyWidth, compact = width < 660, tiny = width < 460;
  const lanes = width >= 900, laneWidth = Math.min(320, Math.round(width * .23));
  const detailWidth = Math.min(280, Math.round(width * .23));
  const query = view.search.value().trim().toLowerCase();
  const matches = list.filter(a => !query || [a.title, a.info, a.address, a.events[0]?.name]
    .some(value => value?.toLowerCase().includes(query)));
  const visible = matches.filter(a => view.filter === 'all' || a.status === view.filter)
    .sort((a,b) => RANK[b.status] - RANK[a.status] || b.at - a.at);
  view.openFirst = visible.length ? cx => view.focus(visible[0], cx) : null;
  const filter = (status, cx) => {
    view.filter = status;
    view.pulseScroll.scroll_to_item(0);
    cx.notify();
  };
  const reset = (_e,cx) => { view.search.set_value(''); filter('all',cx); };
  const row = () => h_flex().items_center();
  const text = (s, c=t.muted, size=12) => div().min_w(0).truncate().text_color(c).text_size(size).child(s);
  const action = (id, glyph, title, fn, primary=false, show=!compact) => row().id('home-'+id).flex_none()
    .h(31).px(show ? 11 : 8).gap(7).rounded(8).font_medium().cursor_pointer().tooltip(title)
    .text_color(primary ? t.solid_foreground : t.muted).when(primary,el=>el.bg(t.solid))
    .hover(el=>primary ? el.opacity(.84) : el.bg(t.hover).text_color(t.foreground))
    .on_click(fn).child(icon(glyph,15)).when(show,el=>el.child(title));
  const header = row().flex_none().gap(5).mb(compact ? 12 : 18)
    .child(text('Agents',t.foreground,compact ? 19 : 22).font_semibold())
    .child(div().flex_1())
    .child(action('inbox','inbox','PR Inbox',openInbox))
    .child(action('schedules','clock','Schedules',()=>run('mod.open',{name:'codexy-schedules'}))
      .when(shared('codexy-schedules.summary')?.attention,el=>el.child(dot(t.blocked,6))))
    .child(action('new','square-pen','New session',newSession,true,width>=400).ml(4));
  const search = row().id('home-search').h(32).min_w(0).gap(8).px(10).rounded(9).bg(t.input)
    .child(icon('search',15).text_color(t.muted))
    .child(Input.new(view.search).min_w(0).flex_1().text_size(13).text_color(t.foreground))
    .when(query,el=>el.child(view.tools('clear-search','x',()=>view.search.set_value(''),'Clear search')));
  const filters = row().flex_none().gap(3).flex_wrap().children(Object.entries(labels).map(([key,label])=>{
    const count = key==='all' ? matches.length : matches.filter(a=>a.status===key).length;
    const selected = view.filter===key;
    return row().id('filter-'+key).flex_none().gap(6).h(30).px(tiny?6:10).rounded(8)
      .cursor_pointer().text_size(tiny?12:13).text_color(selected?t.foreground:t.muted)
      .when(selected,el=>el.bg(t.selected).font_medium()).hover(el=>el.bg(t.hover).text_color(t.foreground))
      .on_click((_e,cx)=>filter(selected?'all':key,cx))
      .when(key!=='all',el=>el.child(dot(color(t,key),6)))
      .child(label).child(text(String(count),selected?t.foreground:t.muted));
  }));
  const root = v_flex().id('agent-pulse').size_full().min_h(0).px(compact?12:28).pt(compact?14:23)
    .bg(t.canvas).text_color(t.foreground).text_size(13).track_focus(view.handle)
    .on_key_down((e,cx)=>{
      if (e.key!=='escape') return;
      if (query) view.search.set_value('');
      else if (view.filter!=='all') filter('all',cx);
      else leaveHome();
      cx.stop_propagation();
    })
    .on_size_change((size,cx)=>{ view.bodyWidth=size.width/settings().zoom; cx.notify(); })
    .child(header);
  if (!list.length) return root.child(v_flex().flex_1().items_center().justify_center().gap(14)
    .child(icon('terminal',25).text_color(t.muted)).child(text('No live agents',t.foreground,17).font_medium())
    .child(action('start','search','Find a session',()=>run('mod.open',{name:'picker'}),false,true).bg(t.hover)));
  if (width<840) root.child(search.flex_none().mb(8));
  root.child(filters.when(width>=840,el=>el.child(div().flex_1()).child(search.w(234).flex_none())));
  if (!visible.length) return root.child(v_flex().items_center().gap(12).py(42)
    .child(text(query?'No matching agents':'No agents in this state',t.muted,14))
    .child(action('reset','layers','Show all agents',reset,false,true).bg(t.hover)));

  const pad = compact?6:10, stateWidth = tiny?86:128;
  const head = row().flex_none().px(pad).mt(10).h(40).border_b(1).border_color(t.border)
    .child(text('Session').flex_1()).child(text('Status').w(stateWidth).flex_none())
    .when(!compact,el=>el.child(text('Latest activity').w(detailWidth).flex_none()))
    .when(lanes,el=>el.child(row().w(laneWidth).flex_none().gap(2).px(4)
      .child(text('Timeline').flex_1())
      .children([15,60].map(m=>row().id('range-'+m).px(8).h(23).rounded(6).cursor_pointer().text_size(12)
        .text_color(view.minutes===m?t.foreground:t.muted).when(view.minutes===m,b=>b.bg(t.selected))
        .hover(b=>b.bg(t.hover)).on_click((_e,cx)=>{view.minutes=m;cx.notify();}).child(m===60?'1h':'15m')))))
    .child(div().w(36).flex_none());
  const rows = visible.map(a=>{
    const c = color(t,a.status), last = a.events[0];
    const result = last && [outcome(last), last.at && clock(last.at)].filter(Boolean).join('  ·  ');
    const call = last && toolName(last) + '  ·  ' + result;
    const tip = [a.title, a.info, a.report, ...a.events.map(e=>[e.at && clock(e.at),toolName(e),outcome(e)].filter(Boolean).join('  ·  '))].filter(Boolean).join('\n');
    const preview = () => view.preview(a);
    const desc = row().flex_1().min_w(0).pr(10).gap(tiny?8:12)
      .child(programIcon(a.program,22,t.foreground) ?? icon('terminal',22))
      .child(v_flex().flex_1().min_w(0).gap(4)
        .child(text(a.title,t.foreground,14).font_medium())
        .child(text(a.info))
        .when(compact && a.report,el=>el.child(text(a.report)))
        .when(compact && last,el=>el.child(text(call,last.status==='error'?t.blocked:t.muted))));
    const [time, timeTip] = timing(a, now);
    const status = v_flex().w(stateWidth).flex_none().gap(4)
      .child(row().gap(6).child(dot(c,6)).child(text(labels[a.status],c,tiny?12:13).font_medium()))
      .child(text(time).pl(12).tooltip(timeTip));
    const item = row().id('pulse-'+a.address).flex_none().px(pad).py(10).rounded(8)
      .when(a.status==='blocked',el=>el.bg(c+'0e'))
      .cursor_pointer().hover(el=>el.bg(t.hover)).tooltip(tip)
      .on_click((e,cx)=>e.modifiers?.alt ? preview() : view.focus(a,cx))
      .child(desc).child(status);
    if (!compact) {
      const detail = v_flex().w(detailWidth).flex_none().gap(4).pr(12);
      if (a.report || last) {
        detail.child(text(a.report || toolName(last),t.foreground,13).font_medium());
        if (last) detail.child(text(a.report ? call : result,last.status==='error'?t.blocked:t.muted));
      } else detail.child(text('—').tooltip('No reported activity or matched tool calls'));
      item.child(detail);
    }
    if (lanes) item.child(row().w(laneWidth).flex_none().child(timeline(t,a.points,now,span)));
    return item.child(view.tools('preview-'+a.address,'panel-right',preview,'Preview   ⌥ click').ml(12).accessibility_label('Preview '+a.title));
  });
  return root.child(head).child(v_flex().id('pulse-scroll').flex_1().min_h(0)
    .overflow_y_scrollbar().track_scroll(view.pulseScroll).children(rows));
}
