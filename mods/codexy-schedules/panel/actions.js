import { div } from 'gpui-kit';
import { h_flex } from 'gpui-base';
import { closeOverlay, props, run, notify } from 'herdr';
import { agentFor } from '../targets.mjs';
import { inFlight, pause, resume } from '../tasks.mjs';
import { liveAgents } from '../live.js';
import { removeTask, update, codexOp } from '../store.js';
import { deliver } from '../delivery.js';
import { smallButton } from './widgets.js';

export function actions(view,r) {
  if (r.own) return renderActions(view,r);
  if (r.codex && !r.codex.hosted && !r.codex.unreadable) return renderCodexActions(view,r);
}

function renderActions(view, r) {
  const live = agentFor(r, liveAgents());
  const deleting = view.confirming === r.key;
  return h_flex().gap(6).flex_wrap().flex_none()
    .when(!inFlight(r),el=>el.child(smallButton(`run-${r.id}`, r.precheck ? 'Run now · skip check' : 'Run now', (_e, cx) => {
      cx.spawn(cx => view.act(cx, () => deliver(r.id, cx, {manual:true, onClaim:cx=>view.reload(cx)})));
    })))
    .child(r.state === 'active'
      ? smallButton(`pause-${r.id}`, 'Pause', (_e, cx) => { cx.spawn(cx => view.act(cx, () => update(r.id, pause))); })
      : smallButton(`resume-${r.id}`, 'Resume', (_e, cx) => { cx.spawn(cx => view.act(cx, () => update(r.id, x => resume(x, Date.now())))); }))
    .when(!inFlight(r) && !view.draft,el=>el.child(smallButton(`edit-${r.id}`, 'Edit', (_e, cx) => view.openEdit(cx, r, 'edit'))))
    .when(Boolean(live), el => el.child(smallButton(`go-${r.id}`, 'Go to session', () => {
      const current = agentFor(r, liveAgents());
      if (!current) return;
      if (props()?.overlay!==undefined) closeOverlay(props().overlay);
      else run('layout.select',{stack:'desk',child:'work-body'});
      run('agent.focus', { terminal: current.address });
    })))
    .when(Boolean(r.original) && !inFlight(r), el => el.child(smallButton(`back-${r.id}`, 'Back to Codex', (_e, cx) => { cx.spawn(cx => view.act(cx, () => view.handBack(r))); })))
    .child(div().flex_1())
    .when(!inFlight(r),el=>el.child(smallButton(`delete-${r.id}`, deleting ? (r.from ? 'Really delete here' : 'Really delete') : 'Delete', (_e, cx) => {
      if (!deleting) { view.confirming = r.key; cx.notify(); return; }
      view.confirming = null;
      cx.spawn(cx => view.act(cx, () => removeTask(r.id)));
    })));
}

// The same choices as the Codex app's own, plus handing the task to Herdr's clock. A file the app
// can't read can only be fixed or removed.
function renderCodexActions(view, r) {
  const a = r.codex, deleting = view.confirming === r.key;
  const op = (id, text, work) => smallButton(`${id}-${r.id}`, text, (_e, cx) => { cx.spawn(cx => view.act(cx, work)); });
  return h_flex().gap(6).flex_wrap().flex_none()
    .when(a.broken, el => el.child(op('repair', 'Fix file', () => codexOp('repair', r.id, a.sha))))
    .when(!a.broken, el => el
      .child(op('run', 'Run now', () => view.runCodex(r)))
      .child(r.state === 'active' ? op('pause', 'Pause', () => codexOp('pause', r.id, a.sha)) : op('resume', 'Resume', () => codexOp('resume', r.id, a.sha)))
      .when(!view.draft,el=>el.child(smallButton(`edit-${r.id}`, 'Edit', (_e, cx) => view.openEdit(cx, r, 'edit'))))
      .when(!view.draft && a.kind === 'heartbeat' && Boolean(a.target_thread_id), el => el.child(smallButton(`takeover-${r.id}`, 'Run in Herdr', (_e, cx) => view.openEdit(cx, r, 'takeover')))))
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
