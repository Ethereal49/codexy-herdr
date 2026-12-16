import { div, image } from 'gpui-kit';
import { v_flex } from 'gpui-base';
import { theme } from 'herdr';
import { pad } from '../calendar.mjs';
import { actions } from './actions.js';
import { AGENTS, ICON, icon, label, line, orange, tabs } from './widgets.js';

export function stamp(at, long=true) {
  if (at==null) return 'Unknown';
  const d=new Date(at);
  return (long ? d.getFullYear()+'-' : '')+pad(d.getMonth()+1)+'-'+pad(d.getDate())+'  '+pad(d.getHours())+':'+pad(d.getMinutes())+(long?':'+pad(d.getSeconds()):'');
}

const results={completed:'Completed',failed:'Failed',skipped:'Skipped',pending:'In progress',running:'Running',queued:'Queued',unknown:'Unknown'};
export function resultLabel(run) {
  const t=theme(), key=run?.result;
  return label(key ? results[key] ?? key : '—', {failed:orange,completed:'#40b989',running:t.working,pending:t.working}[key] ?? t.muted,12);
}

const fact = (key,value) => line().items_start().gap(8).flex_none()
  .child(label(key,theme().dim).w(92).flex_none())
  .child(div().min_w(0).flex_1().text_size(12.5).child(String(value)));

function overview(r) {
  const t=theme(), last=r.runs[0];
  return v_flex().gap(10).flex_none()
    .when(r.note,el=>el.child(div().text_color(r.attention?orange:t.muted).child(r.note)))
    .when(r.held,el=>el.child(div().text_color(orange).child(`This thread is open in ${r.held.address}. Close it for the Codex app to run, or choose Run in Herdr.`)))
    .when(r.deferred,el=>el.child(fact('Waiting',r.deferred)))
    .child(fact('Schedule',r.when))
    .child(fact('Next run',r.state==='active'?stamp(r.next):r.state==='paused'?'Paused':'Expired'))
    .when(last,el=>el.child(fact('Last run',stamp(last.at)+'  ·  '+results[last.result]))
      .when(last.detail,s=>s.child(fact('Details',last.detail))))
    .when(r.own && r.state==='active' && r.expiresAt,el=>el.child(fact('Stops',stamp(r.expiresAt))))
    .when(r.target,el=>el.child(fact('Target',r.target)))
    .when(r.thread && r.thread!==r.target,el=>el.child(fact('Session ID',r.thread)))
    .when(r.cwd && r.cwd!==r.target,el=>el.child(fact('Folder',r.cwd)))
    .when(r.own,el=>el.child(fact('Model',r.model || (r.agent==='codex' && r.sessionMode==='same'?'From session':'CLI default')))
      .when(r.effort,s=>s.child(fact('Effort',r.effort)))
      .child(fact('Catch-up',r.graceMinutes==null?'Latest missed turn':r.graceMinutes===0?'Skip missed turns':'Within '+r.graceMinutes+' min'))
      .when(r.precheck,s=>s.child(fact('Precheck',r.precheck))))
    .when(r.prompt,el=>el.child(label('Instructions',t.muted).pt(6).font_medium())
      .child(div().id('prompt-'+r.key).flex_none().text_size(13).child(r.prompt)));
}

function runHistory(view,r) {
  const t=theme();
  if (!r.runs.length) return div().text_color(t.muted).child(r.own?'No runs yet.':'Run history unavailable from this source. Result unknown.');
  const runs=r.runs;
  const chosen=runs.findIndex((run,i)=>(run.id ?? i)===view.attempt);
  const selected=chosen<0?0:chosen;
  const item=runs[selected];
  const output=item.output ?? (view.output?.id===item.id ? view.output?.text : null);
  return v_flex().gap(8).flex_none().children(runs.map((run,i)=>
    v_flex().gap(8).flex_none()
      .child(line().id('attempt-'+i).h(34).px(8).rounded(7).cursor_pointer().gap(8)
        .when(i===selected,el=>el.bg(t.selected)).hover(s=>s.bg(t.hover))
        .on_click((_e,cx)=>{view.showRun(r,i,cx);cx.notify();})
        .child(icon(i===selected?'chevron-down':'chevron-right',12).text_color(t.dim))
        .child(label(stamp(run.at),t.foreground).flex_1()).child(resultLabel(run)))
      .when(i===selected,el=>el.child(v_flex().gap(9).px(8).py(6).flex_none()
        .child(fact('Scheduled',item.scheduledAt===null?'Manual':stamp(item.scheduledAt)))
        .child(fact('Recorded',stamp(item.at)))
        .child(fact('Started',item.result==='skipped'?'Not started':stamp(item.startedAt)))
        .when(item.endedAt,s=>s.child(fact('Finished',stamp(item.endedAt))))
        .child(fact('Target',item.sessionId || r.thread || r.cwd || r.target || 'Unknown'))
        .when(item.detail,s=>s.child(fact('Details',item.detail)))
        .child(label(!r.own && output?'Source summary':'Output').font_medium())
        .child(div().flex_none().text_color(output?t.foreground:t.muted).child(output ||
          (item.result==='queued'?'Queued. Completion not confirmed.':item.result==='skipped'?'No agent ran.':'Output unavailable.')))))));
}

export function details(view,r,compact) {
  const t=theme(), buttons=actions(view,r);
  return v_flex().min_h(0).min_w(0).pt(14).gap(12)
    .when(compact,el=>el.flex_1()).when(!compact,el=>el.w(Math.min(570,Math.round(view.width*.51))).pl(18).border_l(1).border_color(t.border))
    .child(line().gap(10).flex_none().child(image(ICON[r.agent]).size(21).flex_none())
      .child(v_flex().gap(4).flex_1().min_w(0)
        .child(label(r.name,t.foreground,15).font_semibold().tooltip(r.name))
        .child(label(AGENTS[r.agent]+'  ·  '+r.source)))
      .child(line().id('close-detail').size(28).rounded(7).justify_center().cursor_pointer().tooltip('Back to schedules')
        .hover(s=>s.bg(t.hover)).on_click((_e,cx)=>{view.select(null);cx.notify();}).child(icon('x',16))))
    .child(tabs('tab',[['overview','Overview'],['runs','Runs',r.runs.length]],view.tab,(tab,cx)=>{
      view.tab=tab;
      if (tab==='runs') view.showRun(r,0,cx);
    }).flex_none())
    .child(v_flex().id('detail-'+r.key+'-'+view.tab).gap(16).flex_1().min_h(0).pb(20).pr(6).overflow_y_scrollbar()
      .when(buttons && view.tab==='overview',el=>el.child(buttons))
      .child(view.tab==='runs'?runHistory(view,r):overview(r)));
}
