import { clockTime } from '../calendar.mjs';
import { buildRows, isLate, nextLabel } from '../rows.mjs';
import { agentFor, heldBy } from '../targets.mjs';
import { pause, resume } from '../tasks.mjs';
import { div, svg, image } from 'gpui-kit';
import { ICON, smallButton } from './widgets.js';
import { liveCodex } from '../live.js';
import { v_flex, h_flex } from 'gpui-base';
import { theme, closeOverlay, props, run, notify } from 'herdr';
import { change, update, codexOp } from '../store.js';
import { deliver } from '../delivery.js';

const FILTERS = [['all', 'All'], ['codex', 'Codex'], ['claude', 'Claude Code']];

export function renderList(view) {
  const t = theme(), now = Date.now();
  const rows = buildRows(view.tasks, view.scan, now);
  const count = key => rows.filter(r => r.state === 'active' && (key === 'all' || r.agent === key)).length;
  const shown = rows.filter(r => view.filter === 'all' || r.agent === view.filter);
  const active = shown.filter(r => r.state === 'active'), resting = shown.filter(r => r.state !== 'active');
  const errors = [...(view.scan?.errors ?? []), ...(view.loadError ? [view.loadError] : [])];
  return v_flex().size_full().min_h(0)
    .child(h_flex().h(46).pl(16).pr(10).gap(8).items_center().flex_none()
      .child(div().flex_1().text_size(14.5).font_semibold().child('Schedules'))
      .child(smallButton('new', 'New', (_e, cx) => { cx.spawn(cx => view.openForm(cx)); }, true)))
    .child(h_flex().px(12).pb(8).gap(4).flex_none().border_b(1).border_color(t.border).children(FILTERS.map(([key, label]) =>
      h_flex().id(`filter-${key}`).h(26).px(9).gap(6).items_center().rounded(7).cursor_pointer().text_size(12)
        .text_color(view.filter === key ? t.foreground : t.muted).when(view.filter === key, el => el.bg(t.selected))
        .hover(s => s.bg(t.hover)).on_click((_e, cx) => { view.filter = key; cx.notify(); })
        .child(label).child(div().text_size(11).text_color(t.dim).child(String(count(key)))))))
    .child(v_flex().id('schedules-list').flex_1().min_h(0).p(6).overflow_y_scrollbar()
      .when(!view.loaded, el => el.child(div().p(10).text_color(t.dim).child('Reading schedules…')))
      .when(view.loaded && shown.length === 0, el => el.child(div().p(10).text_color(t.dim).child('Nothing scheduled here.')))
      .children(active.map(r => renderRow(view, r, now)))
      .when(resting.length > 0, el => el
        .child(h_flex().id('paused-toggle').h(30).mt(4).px(10).gap(6).items_center().flex_none().rounded(7).cursor_pointer().text_size(11.5).text_color(t.dim)
          .hover(s => s.bg(t.hover)).on_click((_e, cx) => { view.showPaused = !view.showPaused; cx.notify(); })
          .child(svg(`mods/workspace-chrome/chevron-${view.showPaused ? 'down' : 'right'}.svg`).size(12).flex_none())
          .child(`Paused or expired (${resting.length})`))
        .when(view.showPaused, el => el.children(resting.map(r => renderRow(view, r, now))))))
    .when(errors.length > 0, el => el.child(div().px(14).py(6).flex_none().text_size(11).text_color(t.blocked).child(errors.join('; '))))
    .when(view.filter !== 'codex', el => el.child(div().px(14).py(8).flex_none().border_t(1).border_color(t.border).text_size(11).text_color(t.dim)
      .child('Claude cloud routines (/schedule) aren’t stored on this machine, so they aren’t listed.')));
}

function renderRow(view, r, now) {
  const t = theme(), open = view.open === r.key;
  const lateColor = r.failed || isLate(r, now) ? t.blocked : r.state === 'active' ? t.muted : t.dim;
  return v_flex().flex_none().rounded(8).when(open, el => el.bg(t.raised))
    .child(h_flex().id(`row-${r.key}`).h(44).px(10).gap(10).items_center().flex_none().rounded(8).cursor_pointer()
      .hover(s => s.bg(t.hover)).on_click((_e, cx) => { view.open = open ? null : r.key; view.confirming = null; cx.notify(); })
      .child(image(ICON[r.agent]).size(16).flex_none().opacity(r.state === 'active' ? 1 : 0.5))
      .child(v_flex().flex_1().min_w(0).gap(1)
        .child(div().truncate().text_color(r.state === 'active' ? t.foreground : t.muted).child(r.name))
        .child(div().truncate().text_size(11).text_color(t.dim).child(`${r.when} · ${r.source}`)))
      .when(r.failed, el => el.child(div().size(6).rounded_full().flex_none().bg(t.blocked)))
      .child(div().flex_none().text_size(11.5).text_color(lateColor).child(nextLabel(r, now))))
    .when(open, el => el.child(renderDetails(view, r, now)));
}

function renderDetails(view, r, now) {
  const t = theme();
  const fact = (label, value) => h_flex().gap(8).items_start()
    .child(div().w(64).flex_none().text_color(t.dim).child(label)).child(div().flex_1().min_w(0).text_color(t.muted).child(String(value)));
  const facts = [];
  if (r.target) facts.push(fact(r.source === 'Claude app' ? 'Runs in' : 'Session', r.target));
  if (r.cwd && r.cwd !== r.target) facts.push(fact('Folder', r.cwd));
  if (r.next) facts.push(fact('Next', clockTime(r.next, now)));
  if (r.last) facts.push(fact('Last', clockTime(r.last, now)));
  if (r.own && r.state === 'active' && r.expiresAt) facts.push(fact('Stops', clockTime(r.expiresAt, now)));
  if (r.deferred) facts.push(fact('Waiting', r.deferred));
  if (r.note) facts.push(fact('Note', r.note));
  const held = r.codex ? heldBy(r.codex, liveCodex()) : null;
  if (held && r.state === 'active') facts.push(fact('Note', `This thread is open in ${held.address}, and a thread has one writer, so the Codex app can’t run it until that closes. Run now still reaches it, or use Run in Herdr.`));
  const run0 = r.runs?.[0];
  if (run0) facts.push(fact('Result', `${run0.result}${run0.detail ? `: ${run0.detail}` : ''}`));
  return v_flex().px(12).pt(2).pb(12).gap(8).text_size(11.5)
    .child(v_flex().gap(3).children(facts))
    .when(r.own, el => el.child(renderActions(view, r)))
    .when(Boolean(r.codex) && !r.codex.hosted, el => el.child(renderCodexActions(view, r)))
    .when(Boolean(r.prompt), el => el.child(div().id(`prompt-${r.key}`).p(8).rounded(7).bg(t.background).border_1().border_color(t.border).text_color(t.muted).child(r.prompt)));
}

function renderActions(view, r) {
  const live = agentFor(r, liveCodex());
  const deleting = view.confirming === r.key;
  return h_flex().gap(6).pt(2)
    .child(smallButton(`run-${r.id}`, 'Run now', (_e, cx) => { cx.spawn(cx => view.act(cx, () => deliver(r.id, true))); }))
    .child(r.state === 'active'
      ? smallButton(`pause-${r.id}`, 'Pause', (_e, cx) => { cx.spawn(cx => view.act(cx, () => update(r.id, pause))); })
      : smallButton(`resume-${r.id}`, 'Resume', (_e, cx) => { cx.spawn(cx => view.act(cx, () => update(r.id, x => resume(x, Date.now())))); }))
    .child(smallButton(`edit-${r.id}`, 'Edit', (_e, cx) => view.openEdit(cx, r, 'edit')))
    .when(Boolean(live), el => el.child(smallButton(`go-${r.id}`, 'Go to session', () => {
      const current = agentFor(r, liveCodex());
      if (!current) return;
      closeOverlay(props().overlay);
      run('agent.focus', { terminal: current.address });
    })))
    .when(Boolean(r.original), el => el.child(smallButton(`back-${r.id}`, 'Back to Codex', (_e, cx) => { cx.spawn(cx => view.act(cx, () => view.handBack(r))); })))
    .child(div().flex_1())
    .child(smallButton(`delete-${r.id}`, deleting ? (r.from ? 'Really delete here' : 'Really delete') : 'Delete', (_e, cx) => {
      if (!deleting) { view.confirming = r.key; cx.notify(); return; }
      view.confirming = null;
      cx.spawn(cx => view.act(cx, () => change(tasks => tasks.filter(x => x.id !== r.id))));
    }));
}

// The same choices as the Codex app's own, plus handing the task to Herdr's clock. A file the app
// can't read can only be fixed or removed.
function renderCodexActions(view, r) {
  const a = r.codex, deleting = view.confirming === r.key;
  const op = (id, text, work) => smallButton(`${id}-${r.id}`, text, (_e, cx) => { cx.spawn(cx => view.act(cx, work)); });
  return h_flex().gap(6).pt(2).flex_wrap()
    .when(a.broken, el => el.child(op('repair', 'Fix file', () => codexOp('repair', r.id, a.sha))))
    .when(!a.broken, el => el
      .child(op('run', 'Run now', () => view.runCodex(r)))
      .child(r.state === 'active' ? op('pause', 'Pause', () => codexOp('pause', r.id, a.sha)) : op('resume', 'Resume', () => codexOp('resume', r.id, a.sha)))
      .child(smallButton(`edit-${r.id}`, 'Edit', (_e, cx) => view.openEdit(cx, r, 'edit')))
      .when(a.kind === 'heartbeat' && Boolean(a.target_thread_id), el => el.child(smallButton(`takeover-${r.id}`, 'Run in Herdr', (_e, cx) => view.openEdit(cx, r, 'takeover')))))
    .child(div().flex_1())
    .child(smallButton(`delete-${r.id}`, deleting ? 'Really delete' : 'Delete', (_e, cx) => {
      if (!deleting) { view.confirming = r.key; cx.notify(); return; }
      view.confirming = null;
      cx.spawn(cx => view.act(cx, async () => {
        const { copy } = await codexOp('delete', r.id, a.sha);
        notify({ title: `Deleted: ${r.name}`, body: `A copy, with its memory, is in ${copy}`, level: 'info' });
      }));
    }));
}
