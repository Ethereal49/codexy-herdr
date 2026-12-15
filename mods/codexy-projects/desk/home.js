import { div } from 'gpui-kit';
import { v_flex, h_flex, InputState, Input, ScrollHandle } from 'gpui-base';
import { agents, terminals, exec, appHome, theme, run, shared, settings } from 'herdr';
import { MOD, KEY, SCHEDULES } from '../profile.mjs';
import { sessionName, agentName, RANK } from '../model.mjs';
import { resumeFlag, agentKind } from '../sessions/identity.mjs';
import { config } from '../preferences.js';
import { icon, programIcon, toolButton } from '../widgets.js';
import { newSession, openPreview } from '../dialogs/open.js';
import { terminalDetail } from '../sessions/local.js';
import { KIND, linkedPanes, AgentTitles } from '../sessions/titles.js';
import { onHome, openInbox, leaveHome } from './pages.js';
import { pulseKey } from './pulse.js';
import SectionTabs, { focus } from './tabs.js';

const labels = { all: 'All', blocked: 'Needs you', done: 'Unread', working: 'Working', idle: 'Idle' };
const color = (t, status) => status === 'idle' ? t.muted : t[status];
const dot = (c, size) => div().size(size).rounded(size).flex_none().bg(c);
const clock = ms => new Date(ms).toTimeString().slice(0, 5);
const outcome = event => ({error:'Failed', returned:'Returned'}[event.status] ?? 'Called');
const toolName = e => ['Git','Test','Build','Lint'].includes(e.card) && e.card !== e.name ? e.card + ' · ' + e.name : e.name;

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

export default class Home {
  init(_, cx) {
    this.handle = cx.focus_handle();
    this.titles = new AgentTitles();
    this.pulseScroll = ScrollHandle.new();
    this.search = InputState.new({placeholder:'Search agents or projects'});
    this.search.on('change', (_e,cx) => { this.pulseScroll.scroll_to_item(0); cx.notify(); });
    this.search.on('submit', (_e,cx) => this.openFirst?.(cx));
    this.minutes = 15;
    this.bodyWidth = 960;
    this.filter = 'all';
    this.toolCache = new Map();
    cx.timer.every(1000, cx => {
      if (!onHome()) return this.toolCache.clear();
      this.pollTools(cx);
      cx.notify();
    });
  }

  pollTools(cx) {
    if (this.polling || !this.toolSources) return;
    const now = Date.now(), due = [];
    for (const a of this.toolSources) {
      const cached = this.toolCache.get(a.address);
      const old = cached?.source === a.source ? cached : undefined;
      const refresh = !old || old.key !== a.key || now >= old.recheck;
      if (refresh || (a.working && old.sid)) due.push({ ...a, old, refresh });
    }
    if (!due.length) return;
    this.polling = true;
    cx.spawn(async () => {
      try {
        const jobs = {};
        await Promise.all(due.map(async a => {
          const job = jobs[a.address] = { kind:a.kind, stamp:a.old?.stamp };
          if (!a.refresh) { job.sid = a.old.sid; return; }
          const d = await terminalDetail(a.address).catch(() => null);
          if (!d || d.created_ms !== a.created) return;
          const fg = d.foreground ?? d, argv = fg.argv ?? [];
          const flag = resumeFlag[a.kind];
          const at = argv.indexOf(flag);
          const args = at < 0 ? [] : argv.slice(at+1);
          const id = args.find(s => /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(s))
            ?? (a.kind === 'pi' && args[0]?.match(/_([a-f0-9-]{36})\.jsonl$/)?.[1]);
          job.sid = a.sid || id || (a.kind === 'codex' && d.labels?.['codex.thread']) || undefined;
          job.pid = fg.pid;
        }));
        const r = await exec('python3', ['-I', `${appHome()}/mods/${MOD}/desk/tool_feed.py`, JSON.stringify(jobs)], { timeout:5000 });
        if (r.code !== 0) throw new Error('Tool feed unavailable');
        const result = JSON.parse(r.stdout);
        for (const a of due) {
          const entry = result[a.address] ?? a.old;
          const recheck = a.refresh ? now + (a.working ? 15000 : 60000) : a.old.recheck;
          this.toolCache.set(a.address, { ...entry, source:a.source, key:a.key, recheck });
        }
      } catch {
        this.toolCache.clear();
      } finally {
        this.polling = false;
      }
    });
  }

  render(cx) {
    const liveAgents = agents();
    this.titles.refresh(liveAgents, Date.now(), cx);
    const ps = linkedPanes().map(p => this.titles.apply(p));
    const listAgents = liveAgents.map(a => this.titles.apply(a));
    const terms = terminals(), tabs = SectionTabs.locations(config());
    const t = theme();
    const now = Date.now(), span = this.minutes * 60000;
    const active = onHome();
    const opening = active && !this.wasHome;
    if (opening) {
      this.pulseScroll.scroll_to_item(0);
      cx.timer.after(0, () => { if (onHome()) this.handle.focus(); });
    }
    this.wasHome = active;
    const history = shared(pulseKey) ?? {}, sessions = shared(KEY + '.sessions') ?? {};
    const panes = new Map(ps.map(p => [p.terminal, p]));
    const live = new Map(listAgents.map(a => [a.address, a])), liveTerminals = new Map(terms.filter(k => k.state === 'live').map(k => [k.address, k]));
    this.toolSources = [];
    const list = Object.entries(history).flatMap(([address, { points, kind, created, worked }]) => {
      const k = liveTerminals.get(address), a = live.get(address), pane = panes.get(address);
      if (!pane || !tabs.has(pane.tab) || k?.parent || (!a && (!k || k.created_ms !== created))) return [];
      const program = a?.program ?? KIND[kind] ?? k?.program;
      const { tab, space, section } = tabs.get(pane.tab);
      const title = ps.filter(p => p.tab === tab.id).length === 1 ? sessionName(tab, ps)
        : a ? agentName(a) : k.name || pane.title || program?.name || address;
      const report = typeof k?.report?.msg === 'string' ? k.report.msg.trim().split('\n')[0] : '';
      const provider = agentKind(a?.app ?? program?.key) ?? kind;
      let events = [];
      if (k && provider && !address.includes('/')) {
        const status = points.at(-1).status, working = status === 'working';
        const source = [created, provider, sessions[address] ?? k.labels?.['codex.thread']].join(':');
        const key = [source, k.turn, status].join(':');
        this.toolSources.push({ address, created, source, key, kind:provider, working, sid:sessions[address] });
        const cached = this.toolCache.get(address);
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
    for (const id of this.toolCache.keys()) if (!liveTerminals.has(id)) this.toolCache.delete(id);
    if (opening && this.toolSources.length) this.pollTools(cx);

    const width = this.bodyWidth, compact = width < 660, tiny = width < 460;
    const lanes = width >= 900, laneWidth = Math.min(320, Math.round(width * .23));
    const detailWidth = Math.min(280, Math.round(width * .23));
    const query = this.search.value().trim().toLowerCase();
    const matches = list.filter(a => !query || [a.title, a.info, a.address, a.events[0]?.name]
      .some(value => value?.toLowerCase().includes(query)));
    const visible = matches.filter(a => this.filter === 'all' || a.status === this.filter)
      .sort((a,b) => RANK[b.status] - RANK[a.status] || b.at - a.at);
    this.openFirst = visible.length ? cx => focus(visible[0], cx) : null;
    const filter = (status, cx) => {
      this.filter = status;
      this.pulseScroll.scroll_to_item(0);
      cx.notify();
    };
    const reset = (_e,cx) => { this.search.set_value(''); filter('all',cx); };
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
      .child(action('schedules','clock','Schedules',()=>run('mod.open',{name:SCHEDULES}))
        .when(shared(SCHEDULES + '.summary')?.attention,el=>el.child(dot(t.blocked,6))))
      .child(action('new','square-pen','New session',() => newSession(),true,width>=400).ml(4));
    const search = row().id('home-search').h(32).min_w(0).gap(8).px(10).rounded(9).bg(t.input)
      .child(icon('search',15).text_color(t.muted))
      .child(Input.new(this.search).min_w(0).flex_1().text_size(13).text_color(t.foreground))
      .when(query,el=>el.child(toolButton('clear-search','x',()=>this.search.set_value(''),'Clear search')));
    const filters = row().flex_none().gap(3).flex_wrap().children(Object.entries(labels).map(([key,label])=>{
      const count = key==='all' ? matches.length : matches.filter(a=>a.status===key).length;
      const selected = this.filter===key;
      return row().id('filter-'+key).flex_none().gap(6).h(30).px(tiny?6:10).rounded(8)
        .cursor_pointer().text_size(tiny?12:13).text_color(selected?t.foreground:t.muted)
        .when(selected,el=>el.bg(t.selected).font_medium()).hover(el=>el.bg(t.hover).text_color(t.foreground))
        .on_click((_e,cx)=>filter(selected?'all':key,cx))
        .when(key!=='all',el=>el.child(dot(color(t,key),6)))
        .child(label).child(text(String(count),selected?t.foreground:t.muted));
    }));
    const root = v_flex().id('agent-pulse').size_full().min_h(0).px(compact?12:28).pt(compact?14:23)
      .bg(t.canvas).text_color(t.foreground).text_size(13).track_focus(this.handle)
      .on_key_down((e,cx)=>{
        if (e.key!=='escape') return;
        if (query) this.search.set_value('');
        else if (this.filter!=='all') filter('all',cx);
        else leaveHome();
        cx.stop_propagation();
      })
      .on_size_change((size,cx)=>{ this.bodyWidth=size.width/settings().zoom; cx.notify(); })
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
          .text_color(this.minutes===m?t.foreground:t.muted).when(this.minutes===m,b=>b.bg(t.selected))
          .hover(b=>b.bg(t.hover)).on_click((_e,cx)=>{this.minutes=m;cx.notify();}).child(m===60?'1h':'15m')))))
      .child(div().w(36).flex_none());
    const rows = visible.map(a=>{
      const c = color(t,a.status), last = a.events[0];
      const result = last && [outcome(last), last.at && clock(last.at)].filter(Boolean).join('  ·  ');
      const call = last && toolName(last) + '  ·  ' + result;
      const tip = [a.title, a.info, a.report, ...a.events.map(e=>[e.at && clock(e.at),toolName(e),outcome(e)].filter(Boolean).join('  ·  '))].filter(Boolean).join('\n');
      const preview = () => openPreview(a);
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
        .on_click((e,cx)=>e.modifiers?.alt ? preview() : focus(a,cx))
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
      return item.child(toolButton('preview-'+a.address,'panel-right',preview,'Preview   ⌥ click').ml(12).accessibility_label('Preview '+a.title));
    });
    return root.child(head).child(v_flex().id('pulse-scroll').flex_1().min_h(0)
      .overflow_y_scrollbar().track_scroll(this.pulseScroll).children(rows));
  }
}
