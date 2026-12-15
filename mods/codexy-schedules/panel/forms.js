import { clockTime, describeSchedule, nextRun, scheduleError } from '../calendar.mjs';
import { describeRrule } from '../rrule.mjs';
import { takeoverDue } from '../tasks.mjs';
import { div, svg, image } from 'gpui-kit';
import { ICON, smallButton } from './widgets.js';
import { v_flex, h_flex, Input, Textarea } from 'gpui-base';
import { theme } from 'herdr';

const PRESETS = [['Every 30 min', '30m'], ['Hourly', '1h'], ['Daily 09:00', '0 9 * * *'], ['Weekdays 09:00', '0 9 * * 1-5']];

const label = (t, text) => div().pt(12).pb(5).text_size(11.5).text_color(t.dim).child(text);

const field = (t, input) => Input.new(input).h(32).px(9).rounded(8).border_1().border_color(t.input).bg(t.background).text_size(12.5).text_color(t.foreground);

export function renderEdit(view) {
  const t = theme(), now = Date.now();
  const { row, mode } = view.editing;
  const takeover = mode === 'takeover', codex = mode === 'edit' && Boolean(row.codex);
  const when = view.editWhen.value().trim();
  const rule = codex && when ? view.editedRule(when) : null;
  const problem = when ? (codex ? (rule ? null : 'Use 5m, 2h, 1d, a daily or weekly cron line, or an RRULE') : scheduleError(when, now)) : null;
  const hint = problem ?? (!when ? (takeover ? `Herdr’s clock can’t run “${describeRrule(row.codex.rrule)}” as written. Say when.` : '')
    : codex ? `${describeRrule(rule)}. The app works out the next run.`
    : `${describeSchedule(when)}, next at ${clockTime(takeover ? takeoverDue(row.codex, when, now) : nextRun(when, now), now)}.`);
  return v_flex().size_full().min_h(0)
    .child(h_flex().h(46).pl(16).pr(10).gap(8).items_center().flex_none().border_b(1).border_color(t.border)
      .child(div().flex_1().min_w(0).truncate().text_size(14.5).font_semibold().child(takeover ? 'Run in Herdr' : `Edit: ${row.name}`)))
    .child(v_flex().id('schedules-edit').flex_1().min_h(0).px(16).pb(12).overflow_y_scrollbar()
      .when(takeover, el => el.child(div().pt(12).text_size(11.5).text_color(t.muted)
        .child('Herdr sends this into the same thread on its own clock, and the Codex app’s copy is paused so it can’t run twice. It only runs while Herdr is open, and won’t stop after 7 days. Back to Codex undoes view.')))
      .child(label(t, 'Name'))
      .child(field(t, view.editName))
      .child(label(t, 'When'))
      .child(field(t, view.editWhen))
      .child(div().pt(6).text_size(11.5).text_color(problem ? t.blocked : t.dim).child(hint))
      .child(label(t, 'Instructions'))
      .child(Textarea.new(view.editBody).p(9).rounded(8).border_1().border_color(t.input).bg(t.background).text_size(12.5).text_color(t.foreground))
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

export function renderForm(view) {
  const t = theme(), now = Date.now();
  const { options, unnamed } = view.sessions();
  const schedule = view.when.value().trim();
  const scheduleProblem = schedule ? scheduleError(schedule, now) : null;
  const nextAt = schedule && !scheduleProblem ? nextRun(schedule, now, now) : null;
  return v_flex().size_full().min_h(0)
    .child(h_flex().h(46).pl(16).pr(10).gap(8).items_center().flex_none().border_b(1).border_color(t.border)
      .child(div().flex_1().text_size(14.5).font_semibold().child('New schedule')))
    .child(v_flex().id('schedules-form').flex_1().min_h(0).px(16).pb(12).overflow_y_scrollbar()
      .child(label(t, 'Session'))
      .when(options.length === 0 && unnamed.length === 0, el => el.child(div().py(4).text_color(t.dim).child('No Codex is running in Herdr. Start one, or ask it to use the schedule skill.')))
      .children(options.map(o => {
        const on = view.selected?.key === o.key;
        const detail = o.updated ? `updated ${o.updated.slice(0, 10)}` : o.terminal;
        return h_flex().id(`session-${o.key}`).tooltip(o.thread).h(34).px(9).gap(8).items_center().flex_none().rounded(7).cursor_pointer()
          .when(on, el => el.bg(t.selected)).hover(s => s.bg(t.hover)).on_click((_e, cx) => { view.selected = o; view.formError = null; cx.notify(); })
          .child(image(ICON.codex).size(14).flex_none())
          .child(div().flex_1().min_w(0).truncate().child(o.name))
          .child(div().flex_none().text_size(11).text_color(t.dim).child(o.ambiguous ? `${detail} · ${o.thread.slice(-6)}` : o.terminal))
          .when(on, el => el.child(svg('mods/workspace-chrome/check.svg').size(13).flex_none().text_color(t.accent)));
      }))
      .children(unnamed.map(c => h_flex().h(30).px(9).gap(8).items_center().flex_none().text_color(t.dim).text_size(11.5)
        .child(image(ICON.codex).size(14).flex_none().opacity(0.5))
        .child(div().flex_1().min_w(0).truncate().child(`${c.address}: can’t tell which thread from “${c.title}”. Name the thread, or use the schedule skill in it.`))))
      .child(label(t, 'When'))
      .child(field(t, view.when))
      .child(h_flex().pt(6).gap(4).flex_wrap().children(PRESETS.map(([text, value]) =>
        h_flex().id(`preset-${value}`).h(22).px(8).items_center().flex_none().rounded(6).cursor_pointer().text_size(11).bg(t.raised).text_color(t.muted)
          .hover(s => s.bg(t.hover)).on_click((_e, cx) => { view.when.set_value(value); view.formError = null; cx.notify(); }).child(text))))
      .child(div().pt(6).text_size(11.5).text_color(scheduleProblem ? t.blocked : t.dim)
        .child(scheduleProblem ?? (nextAt ? `${describeSchedule(schedule)}, next at ${clockTime(nextAt, now)}. Stops after 7 days.` : '')))
      .child(label(t, 'Message'))
      .child(Textarea.new(view.message).p(9).rounded(8).border_1().border_color(t.input).bg(t.background).text_size(12.5).text_color(t.foreground))
      .child(label(t, 'Name'))
      .child(field(t, view.name)))
    .child(h_flex().h(52).px(16).gap(8).items_center().flex_none().border_t(1).border_color(t.border)
      .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(view.formError ? t.blocked : t.dim).child(view.formError ?? 'Runs unattended with that session’s permissions.'))
      .child(smallButton('cancel', 'Cancel', (_e, cx) => { view.mode = 'list'; cx.notify(); }))
      .child(smallButton('create', 'Create', (_e, cx) => { cx.spawn(cx => view.create(cx)); }, true)));
}
