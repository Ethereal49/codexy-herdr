import { div, image } from 'gpui-kit';
import { v_flex, h_flex, Input } from 'gpui-base';
import { theme, run, props, closeOverlay } from 'herdr';
import { buildRows, nextLabel } from '../rows.mjs';
import { liveAgents } from '../live.js';
import { AGENTS, ICON, label, line, icon, orange, picker, smallButton, tabs } from './widgets.js';
import { details, resultLabel, stamp } from './details.js';

const states = {all:'All',active:'Active',attention:'Needs attention',paused:'Paused'};
const sources = {all:'All sources',herdr:'Herdr',codex:'Codex app','claude-app':'Claude app','claude-session':'Claude session'};
const matches = {
  all:()=>true, active:r=>r.state==='active', attention:r=>r.attention, paused:r=>r.state!=='active',
};

function toolbar(view, rows) {
  const t=theme();
  const search = line().h(32).min_w(110).flex_1().gap(8).px(10).rounded(8).bg(t.input)
    .child(icon('search',15).text_color(t.muted))
    .child(Input.new(view.search).min_w(0).flex_1().text_size(13).text_color(t.foreground))
    .when(view.search.value(),el=>el.child(line().id('clear-search').cursor_pointer()
      .on_click((_e,cx)=>{view.search.set_value('');cx.notify();}).child(icon('x'))));
  const filters = line().gap(7).flex_wrap()
    .child(picker(view,'filter',{all:'All agents',...AGENTS},view.filter,k=>{view.filter=k;view.select(null);}))
    .child(picker(view,'source',sources,view.source,k=>{view.source=k;view.select(null);}));
  const counts = Object.entries(states).map(([key,title])=>[key,title,rows.filter(matches[key]).length]);
  const status=tabs('status',counts,view.status,key=>{view.status=key;view.select(null);});
  const narrow=view.width<520, wide=view.width>=940;
  const close=()=>props()?.overlay!==undefined ? closeOverlay(props().overlay) : run('layout.select',{stack:'desk',child:'work-body'});
  return v_flex().gap(11).flex_none().pb(12)
    .child(line().gap(8)
      .child(label('Schedules',t.foreground,narrow?19:22).font_semibold())
      .child(div().flex_1())
      .child(view.draft ? smallButton('resume-draft','Resume draft',(_e,cx)=>{
        view.mode=view.draft;
        view.draft=null;
        view.reset();
        view.select(view.editing?.row.key ?? null);
        cx.notify();
      },true) : smallButton('new',narrow?'New':'+  New schedule',(_e,cx)=>cx.spawn(cx=>view.openForm(cx)),true))
      .child(line().id('close-page').size(28).justify_center().rounded(7).hover(s=>s.bg(t.hover))
        .tooltip('Return to session   Esc').cursor_pointer().on_click(close).child(icon('x',16).text_color(t.muted))))
    .when(narrow,el=>el.child(search.flex_none().w_full()))
    .when(!wide,el=>el.child(line().gap(8).when(!narrow,l=>l.child(search)).child(filters)))
    .child(line().gap(12).child(status).when(wide,el=>el.child(search).child(filters)));
}

export function renderList(view) {
  const t=theme(), now=Date.now(), compact=view.width<740, pad=view.width<560?14:26;
  const query=view.search.value().trim().toLowerCase();
  const rows=buildRows(view.tasks,view.scan,now,liveAgents()).filter(r=>
    (view.filter==='all' || r.agent===view.filter) && (view.source==='all' || r.key.startsWith(view.source+':')) &&
    (!query || [r.name,r.target,r.thread,r.cwd,r.when,r.prompt,r.source,AGENTS[r.agent]].some(s=>s?.toLowerCase().includes(query))));
  const shown=rows.filter(matches[view.status]);
  const selected=shown.find(r=>r.key===view.open);
  const fold=view.status==='all' && !query;
  const resting=fold ? shown.filter(matches.paused) : [];
  const main=fold ? shown.filter(matches.active) : shown;
  const errors=[...(view.scan?.errors ?? []), ...(view.loadError ? [view.loadError] : [])];
  const full=!selected && !compact;
  const list=v_flex().flex_1().min_h(0).min_w(0)
    .when(full && shown.length,el=>el.child(line().h(32).gap(14).px(10).flex_none()
      .child(label('Schedule',t.dim).flex_1()).child(label('Target',t.dim).w(176))
      .child(label('Last run',t.dim).w(120)).child(label('Next run',t.dim).w(110))))
    .child(v_flex().id('schedules-list').flex_1().min_h(0).track_scroll(view.scroll).overflow_y_scrollbar()
      .when(!view.loaded,el=>el.child(label('Reading schedules…').p(16)))
      .when(view.loaded && !shown.length,el=>el.child(v_flex().items_center().py(50).gap(12)
        .child(icon('clock',22).text_color(t.dim))
        .child(label(errors.length?'Some schedules could not be read.':view.status==='attention'?'No schedules need attention':query?'No matching schedules':'Nothing scheduled here.',t.muted,14))
        .when(query || [view.source,view.filter,view.status].some(k=>k!=='all'),s=>s.child(smallButton('reset','Clear filters',(_e,cx)=>{view.reset();cx.notify();})))))
      .children(main.map(r=>renderRow(view,r,now,full)))
      .when(resting.length,el=>el.child(line().id('paused-toggle').h(34).gap(6).px(8).mt(4).flex_none().rounded(7)
        .text_color(t.muted).text_size(12).cursor_pointer().hover(s=>s.bg(t.hover))
        .on_click((_e,cx)=>{view.showPaused=!view.showPaused;cx.notify();})
        .child(icon(view.showPaused?'chevron-down':'chevron-right',12)).child(`Paused or expired (${resting.length})`))
        .when(view.showPaused,s=>s.children(resting.map(r=>renderRow(view,r,now,full))))));
  return v_flex().size_full().min_h(0).px(pad).pt(pad-2)
    .when(!compact || !selected,el=>el.child(toolbar(view,rows)))
    .when(errors.length,el=>el.child(div().py(6).text_size(12).text_color(orange).child(errors.join('; '))))
    .child(h_flex().items_stretch().flex_1().min_h(0).gap(16).border_t(1).border_color(t.border)
      .when(!selected || !compact,el=>el.child(list))
      .when(selected,el=>el.child(details(view,selected,compact))))
    .when(!compact,el=>el.child(line().h(32).border_t(1).border_color(t.border).flex_none()
      .child(label('Herdr schedules run while this layout is open. Claude cloud routines are not listed.',t.dim,11.5))));
}

function renderRow(view,r,now,full) {
  const t=theme(), on=view.open===r.key, last=r.runs[0], time=nextLabel(r,now);
  return line().id('row-'+r.key).h(62).px(10).gap(full?14:10).flex_none().rounded(8).cursor_pointer()
    .when(on,el=>el.bg(t.selected)).hover(s=>s.bg(t.hover))
    .on_click((_e,cx)=>{ view.select(on?null:r.key); view.handle.focus(); cx.notify(); })
    .child(image(ICON[r.agent]).size(19).flex_none().opacity(r.state==='active'?1:.58))
    .child(v_flex().flex_1().min_w(0).gap(4)
      .child(line().gap(6).when(r.attention,el=>el.child(div().size(6).rounded(3).bg(orange).flex_none()))
        .child(label(r.name,r.state==='active'?t.foreground:t.muted,13.5).font_medium().tooltip(r.name)))
      .child(label(r.when+'  ·  '+r.source,t.muted)))
    .when(full,el=>el.child(label(r.target ?? r.cwd ?? '—').w(176).tooltip(r.target ?? r.cwd ?? ''))
      .child(v_flex().w(120).gap(3).child(resultLabel(last)).when(r.last,s=>s.child(label(stamp(r.last,false),t.dim,11.5)))))
    .child(v_flex().flex_none().gap(3).when(full,el=>el.w(110))
      .child(label(time,r.attention?orange:t.muted)).when(!full && last,el=>el.child(resultLabel(last))));
}
