import { clockTime, describeSchedule, nextRun, scheduleError } from '../calendar.mjs';
import { describeRrule } from '../rrule.mjs';
import { takeoverDue, usesQueue } from '../tasks.mjs';
import { div, svg, image } from 'gpui-kit';
import { AGENTS, ICON, icon, line, label as text, orange, picker, smallButton, tabs } from './widgets.js';
import { v_flex, h_flex, Input, Textarea } from 'gpui-base';
import { theme, pickFolder } from 'herdr';

const PRESETS = [['Every 30 min', '30m'], ['Hourly', '1h'], ['Daily 09:00', '0 9 * * *'], ['Weekdays 09:00', '0 9 * * 1-5']];

const label = (t, text) => div().pt(13).pb(6).text_size(12.5).font_medium().text_color(t.muted).flex_none().child(text);

const field = (t, input) => Input.new(input).min_w(0).h(34).px(9).rounded(8).border_1().border_color(t.input).bg(t.background).text_size(13).text_color(t.foreground);

export function renderEdit(view) {
  const t = theme(), now = Date.now();
  const { row, mode } = view.editing;
  const takeover = mode === 'takeover', codex = mode === 'edit' && Boolean(row.codex);
  const when = view.editWhen.value().trim();
  const rule = codex && when ? view.editedRule(when) : null;
  const problem = when ? (codex ? (rule ? null : 'Use 5m, 2h, 1d, a daily or weekly cron line, or an RRULE') : scheduleError(when, now)) : null;
  const next = !when || problem || codex ? null : takeover ? takeoverDue(row.codex, when, now)
    : when === row.schedule ? row.next : nextRun(when, now);
  const hint = problem ?? (!when ? (takeover ? `Herdr’s clock can’t run “${describeRrule(row.codex.rrule)}” as written. Say when.` : '')
    : codex ? `${describeRrule(rule)}. The app works out the next run.`
    : row.state!=='active' ? `${describeSchedule(when)}. Starts on resume.`
    : `${describeSchedule(when)}, next at ${clockTime(next, now)}.`);
  return v_flex().size_full().max_w(820).mx_auto().min_h(0)
    .child(h_flex().h(46).pl(16).pr(10).gap(8).items_center().flex_none().border_b(1).border_color(t.border)
      .child(div().flex_1().min_w(0).truncate().text_size(14.5).font_semibold().child(takeover ? 'Run in Herdr' : `Edit: ${row.name}`)))
    .child(v_flex().id('schedules-edit').flex_1().min_h(0).px(16).pb(12).overflow_y_scrollbar()
      .when(takeover, el => el.child(div().pt(12).text_size(11.5).text_color(t.muted)
        .child('Herdr pauses the Codex App schedule and uses the same thread. Keep this layout open. This task has no seven-day limit. Choose Back to Codex to restore the original schedule.')))
      .child(label(t, 'Name'))
      .child(field(t, view.editName))
      .child(label(t, 'When'))
      .child(field(t, view.editWhen))
      .child(div().pt(6).text_size(11.5).text_color(problem ? t.blocked : t.dim).child(hint))
      .child(label(t, 'Instructions'))
      .child(Textarea.new(view.editBody).flex_none().p(9).rounded(8).border_1().border_color(t.input).bg(t.background).text_size(12.5).text_color(t.foreground))
      .when(!codex, el=>el.child(modelOptions(view)).child(guards(view)))
      .when(codex, el => el.child(h_flex().id('edit-quiet').h(30).mt(8).gap(8).items_center().flex_none().cursor_pointer().text_size(12)
        .on_click((_e, cx) => { view.quiet = !view.quiet; cx.notify(); })
        .child(h_flex().size(16).flex_none().items_center().justify_center().rounded(4).border_1().border_color(t.input).when(view.quiet, el => el.bg(t.solid))
          .when(view.quiet, el => el.child(svg('mods/workspace-chrome/check.svg').size(12).text_color(t.solid_foreground))))
        .child('Notify only when a run fails'))))
    .child(h_flex().h(52).px(16).gap(8).items_center().flex_none().border_t(1).border_color(t.border)
      .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(view.formError ? t.blocked : t.dim).child(view.formError ?? ''))
      .child(smallButton('edit-cancel', 'Cancel', (_e, cx) => view.closeEdit(cx)))
      .child(smallButton('edit-save', takeover ? 'Run in Herdr' : 'Save', (_e, cx) => { cx.spawn(cx => view.saveEdit(cx)); }, true)));
}

const levels={
  codex:['none','minimal','low','medium','high','xhigh'],
  claude:['low','medium','high','xhigh','max'],
  agy:['none','low','medium','high','xhigh','max'],
  pi:['off','minimal','low','medium','high','xhigh','max'],
};
const grace={latest:'Latest missed turn',0:'Skip missed turns',30:'Within 30 min',60:'Within 1 hour',180:'Within 3 hours',720:'Within 12 hours',1440:'Within 1 day',2880:'Within 2 days'};
const hint=(message,color=theme().muted)=>div().pt(6).text_size(12).text_color(color).flex_none().child(message);

function modelOptions(view) {
  const t=theme();
  if (usesQueue(view)) return hint('Uses the session’s model and reasoning effort. Delivery goes through the Codex queue.');
  const options=Object.fromEntries(levels[view.agent].map(v=>[v,v]));
  return h_flex().gap(12).flex_none()
    .child(v_flex().flex_1().min_w(0).child(label(t,'Model')).child(field(t,view.model)))
    .child(v_flex().child(label(t,'Effort'))
      .child(picker(view,'effort',{'':'CLI default',...options},view.effort,k=>{view.effort=k;})));
}

function guards(view) {
  const t=theme();
  return v_flex().flex_none()
    .child(label(t,'When a run is missed'))
    .child(line().child(picker(view,'grace',grace,view.grace,k=>{view.grace=k;})))
    .child(label(t,'Precheck'))
    .child(field(t,view.precheck))
    .child(hint('Runs locally in the working folder without a shell. Exit 0 continues. Other exits or a 15 s timeout skip this run.'));
}

function sessionPicker(view) {
  const t=theme();
  const {options,unnamed}=view.sessions();
  const query=view.lookup.value().trim().toLowerCase();
  const matches=options.filter(o=>[o.thread,o.cwd,o.name].some(s=>s?.toLowerCase().includes(query)));
  const selected=options.find(o=>o.key===view.selected?.key);
  return v_flex().flex_none().gap(4)
    .child(label(t,'Session'))
    .child(field(t,view.lookup))
    .when(selected && !matches.slice(0,view.limit).includes(selected),el=>el.child(hint('Selected: '+selected.name+' · '+selected.thread.slice(-8),t.accent)))
    .children(matches.slice(0,view.limit).map(o=>{
      const on=o.key===selected?.key;
      const info=o.updated?'updated '+o.updated.slice(0,10):o.terminal ?? (o.busy?'Open':'Saved');
      return line().id('session-'+o.key).h(43).px(9).gap(8).flex_none().rounded(8).cursor_pointer()
        .tooltip(o.thread+'  ·  '+(o.cwd ?? '')).when(on,el=>el.bg(t.selected)).hover(s=>s.bg(t.hover))
        .on_click((_e,cx)=>{view.selected=o;view.formError=null;cx.notify();})
        .child(image(ICON[view.agent]).size(16).flex_none())
        .child(v_flex().flex_1().min_w(0).gap(2)
          .child(text(o.name,t.foreground,13))
          .child(text(info+'  ·  '+o.thread.slice(-8)+'  ·  '+(o.cwd ?? ''),t.muted,11.5)))
        .when(on,el=>el.child(icon('check').text_color(t.accent)));
    }))
    .when(matches.length>view.limit,el=>el.child(line().child(smallButton('more-sessions','Show more',(_e,cx)=>{view.limit+=20;cx.notify();}))))
    .when(!matches.length && view.history,el=>el.child(hint('No matching saved sessions. Choose New each run to start one.')))
    .when(!view.history,el=>el.child(hint(view.historyError ?? 'Reading saved sessions…',view.historyError?orange:t.dim)))
    .when(!query,el=>el.children(unnamed.map(c=>hint(`${c.address}: can’t tell which thread is open. Choose its saved ID instead.`))))
    .when(view.agent!=='codex',el=>el.child(hint('Close the original session before it runs. Herdr never types into an open terminal.',selected?.busy?orange:t.muted)));
}

function target(view) {
  const t=theme();
  return v_flex().min_w(0)
    .child(label(t,'Agent'))
    .child(tabs('agent',Object.entries(AGENTS),view.agent,k=>view.chooseTarget(k,view.sessionMode)))
    .child(label(t,'Destination'))
    .child(tabs('mode',[['same','Continue session'],['new','New each run']],view.sessionMode,k=>view.chooseTarget(view.agent,k)))
    .when(view.sessionMode==='same',el=>el.child(sessionPicker(view)))
    .when(view.sessionMode==='new',el=>el.child(label(t,'Working folder')).child(line().gap(6)
      .child(field(t,view.folder).flex_1())
      .child(smallButton('pick-folder','Choose…',(_e,cx)=>cx.spawn(async cx=>{
        const folder=await pickFolder({prompt:'Choose working folder'});
        if (folder) view.folder.set_value(folder);
        cx.notify();
      })))))
    .child(modelOptions(view));
}

export function renderForm(view) {
  const t=theme(), now=Date.now(), wide=view.width>=840;
  const schedule=view.when.value().trim(), problem=schedule?scheduleError(schedule,now):null;
  const next=schedule && !problem ? nextRun(schedule,now,now) : null;
  const message=v_flex().min_w(0)
    .child(label(t,'Name')).child(field(t,view.name))
    .child(label(t,'When')).child(field(t,view.when))
    .child(line().pt(6).gap(4).flex_wrap().children(PRESETS.map(([title,value])=>
      line().id('preset-'+value).h(24).px(7).flex_none().rounded(6).cursor_pointer().text_size(11.5).bg(t.raised).text_color(t.muted)
        .hover(s=>s.bg(t.hover)).on_click((_e,cx)=>{view.when.set_value(value);view.formError=null;cx.notify();}).child(title))))
    .child(hint(problem ?? (next?`${describeSchedule(schedule)}, next at ${clockTime(next,now)}. Stops after 7 days.`:''),problem?orange:t.muted))
    .child(label(t,'Instructions'))
    .child(Textarea.new(view.message).flex_none().p(9).rounded(8).border_1().border_color(t.input).bg(t.background).text_size(13).text_color(t.foreground))
    .child(guards(view));
  return v_flex().size_full().min_h(0).max_w(1080).mx_auto().px(wide?28:16)
    .child(line().h(59).flex_none().border_b(1).border_color(t.border)
      .child(text('New schedule',t.foreground,20).font_semibold()))
    .child(v_flex().id('schedules-form').flex_1().min_h(0).pb(18).pr(6).overflow_y_scrollbar()
      .child(wide?h_flex().gap(32).flex_none().items_start().child(target(view).flex_1()).child(message.flex_1())
        :v_flex().flex_none().child(target(view)).child(message)))
    .child(line().py(12).gap(8).flex_none().border_t(1).border_color(t.border)
      .child(div().flex_1().min_w(0).text_size(12).text_color(view.formError?orange:t.muted)
        .child(view.formError ?? (usesQueue(view)?'Runs unattended with this session’s permissions.':'Uses the CLI’s normal permissions.')))
      .child(smallButton('cancel','Cancel',(_e,cx)=>{view.mode='list';cx.notify();}))
      .child(smallButton('create','Create',(_e,cx)=>cx.spawn(cx=>view.create(cx)),true)));
}
