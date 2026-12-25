import { div } from 'gpui-kit';
import { v_flex, h_flex, TextareaState, Textarea, ScrollHandle } from 'gpui-base';
import { spaces, panes, terminals, hc, theme, run, shared, setShared, props, closeOverlay } from 'herdr';
import { MOD, KEY } from '../profile.mjs';
import { resolveSessions } from '../sessions/identity.mjs';
import { conversationSlot, managedId, conversationArgs, reporting } from '../sessions/launch.mjs';
import { config, save } from '../preferences.js';
import { programIcon, toolButton, dialogButton } from '../widgets.js';
import { popup } from './open.js';
import { readIndex, localDetails, sessionOptions, currentTarget } from '../sessions/local.js';
import { KIND } from '../sessions/titles.js';
import { leaveHome } from '../desk/pages.js';
import SectionTabs from '../desk/tabs.js';

export default class Conversation {
  init(p, cx) {
    const s = p.session;
    this.resumeToken = p.resumeToken;
    this.sessionKey = s ? `${s.kind}:${s.id}` : null;
    this.scroll = ScrollHandle.new();
    this.input = TextareaState.new({ placeholder: 'Message ' + KIND[s.kind].name + '…', rows: 2 });
    this.input.set_auto_grow(2, 5);
    this.input.on('change', (_e, cx) => { this.queued = false; this.syncResuming(); cx.notify(); });
    this.input.on('submit', (e, cx) => { if (!e.shift) this.submitTurn(p, cx); });
    this.input.focus();
    cx.spawn(async cx => {
      try { this.messages = await readIndex('preview', s.kind, s.id); }
      catch { this.messages = []; }
      this.scroll.scroll_to_item(this.messages.length);
      cx.notify();
    });
    this.connect(p, cx);
  }
  syncResuming() {
    if (!this.resumeToken || !this.sessionKey) return;
    const map = shared(KEY + '.resuming') ?? {};
    const entry = map[this.sessionKey];
    if (!entry || entry.token !== this.resumeToken) return;
    map[this.sessionKey] = {
      ...entry,
      connecting: Boolean(this.connecting),
      busy: Boolean(this.input.value() || this.sending || this.queued),
    };
    setShared(KEY + '.resuming', map);
  }
  clearResuming() {
    if (!this.resumeToken || !this.sessionKey) return;
    const map = shared(KEY + '.resuming') ?? {};
    if (map[this.sessionKey]?.token !== this.resumeToken) return;
    delete map[this.sessionKey];
    setShared(KEY + '.resuming', map);
  }
  close() {
    this.clearResuming();
  }
  connect(p, cx) {
    if (this.connecting) return;
    const s = p.session;
    this.connecting = true;
    this.syncResuming();
    this.warning = null;
    this.outside = false;
    this.target = null;
    this.owner = null;
    cx.spawn(async cx => {
      try {
        const [index, { details, missing }] = await Promise.all([readIndex('resolve'), localDetails()]);
        const matches = resolveSessions(index.running, details, index.sessions, sessionOptions(index));
        const here = matches.here[s.id];
        if (here) {
          this.target = here;
          run(MOD + '.refresh');
          if (!this.input.value()) this.showTerminal(p);
          else this.warning = 'Already open. Continue in the terminal.';
        } else if (matches.ambiguous.has(s.id)) {
          this.warning = 'Multiple terminals match this conversation. Select it in the sidebar.';
        } else if (missing.size) {
          this.warning = 'Some terminals could not be checked. Retry before starting a new session.';
        } else if (!index.sessions.some(row => row.id === s.id && row.kind === s.kind)) {
          this.warning = 'Session not found. Refresh the session list.';
        } else if (index.running[s.id]) {
          this.outside = true;
          this.warning = 'Open in another app. Close it there before continuing.';
        } else {
          const dest = p.spec.commands.at(-1)[1];
          const { space, tab, slot } = conversationSlot(s.id, dest.space, terminals(), spaces());
          // A background tab is adopted by Herdr. No shell, no prompt in the launch arguments.
          cx.notify();
          const result = await hc(conversationArgs(s, space, tab, slot));
          if (result.code !== 0) throw new Error('Could not start session');
          const { address } = JSON.parse(result.stdout);
          this.target = address;
          const c = config();
          if (p.spec.adding) c.membership[space] = p.spec.adding[s.cwd];
          if (c.archived?.sessions?.[s.id]) delete c.archived.sessions[s.id];
          save(c);
          let named = false;
          for (let n = 0; n < 120; n++) {
            const term = terminals().find(t => t.address === address);
            const attached = term && managedId(term) === s.id && panes().find(k => k.terminal === address);
            if (attached) {
              if (!named) {
                named = true;
                SectionTabs.open(attached.tab);
                run('tab.rename', { id: tab, name: s.title.slice(0, 60) });
                if (!dest.space) run('space.rename', { id: space, name: dest.name });
              }
              if (reporting(term) && term.status && (term.status !== 'working' || term.turn)) {
                this.owner = term.pid;
                break;
              }
            }
            await cx.sleep(250);
          }
          if (!this.owner) this.warning = named ? 'Check startup in the terminal.' : 'Could not open the terminal.';
        }
      } catch {
        this.warning = 'Could not verify or start this session. Check the folder and CLI.';
      }
      this.connecting = false;
      this.syncResuming();
      const queued = this.queued;
      this.queued = false;
      if (queued && this.owner) this.submitTurn(p, cx);
      cx.notify();
    });
  }
  showTerminal(p) {
    const pane = this.target && panes().find(k => k.terminal === this.target);
    if (!pane) return;
    this.clearResuming();
    SectionTabs.open(pane.tab);
    closeOverlay(p.overlay);
    leaveHome();
    run('pane.focus', { terminal: this.target });
  }
  submitTurn(p, cx) {
    const draft = this.input.value();
    if (this.sending || !draft.trim()) return;
    if (this.connecting) { this.queued = true; this.syncResuming(); cx.notify(); return; }
    if (!this.owner || this.warning) return;
    this.sending = true;
    this.syncResuming();
    cx.spawn(async cx => {
      try {
        const k = await currentTarget(this.target, p.session.id);
        if (!k || k.pid !== this.owner || managedId(k) !== p.session.id || !reporting(k) || k.status?.state !== 'idle') {
          this.warning = 'Not sent. Check the terminal first.';
        } else if (draft === this.input.value()) {
          cx.notify();
          const result = await hc(['send', '--json', '--if', 'idle', this.target, '--', draft]);
          if (result.code !== 0 || !JSON.parse(result.stdout).started) throw new Error('Unconfirmed');
          if (draft === this.input.value()) this.showTerminal(p);
          else this.warning = 'Sent. Your edits are still here.';
        }
      } catch {
        this.warning = 'Delivery unconfirmed. Check the terminal before resending.';
      }
      this.sending = false;
      this.syncResuming();
      cx.notify();
    });
  }
  render() {
    const t = theme(), p = props();
    const { session: s } = p, kind = KIND[s.kind];
    const target = this.target && panes().some(k => k.terminal === this.target);
    const ready = target && this.owner && terminals().some(k => k.address === this.target && k.status === 'idle');
    const note = this.warning ?? (this.queued ? 'Will send when ready' : this.connecting ? 'Connecting…'
      : ready ? 'Ready' : target ? 'Continue in the terminal' : 'Session closed');
    const submit = this.queued ? (_e, cx) => { this.queued = false; cx.notify(); } : (_e, cx) => this.submitTurn(p, cx);
    const canSend = !this.warning && !this.sending && (this.connecting || ready) && this.input.value().trim();
    return v_flex().id('conversation').size_full().p(20).gap(14).bg(t.popover).text_color(t.foreground).text_size(13)
      .child(h_flex().flex_none().items_center().gap(9)
        .child(programIcon(kind, 18, t.foreground))
        .child(div().flex_1().min_w(0).truncate().text_size(15).font_semibold().tooltip(s.title).child(s.title))
        .child(div().flex_none().text_color(t.muted).text_size(12).child(kind.name))
        .child(toolButton('close-chat', 'x', () => { this.clearResuming(); closeOverlay(p.overlay); }, 'Close (Esc)')))
      .child(v_flex().id('turns').flex_1().min_h(0).border_t(1).border_color(t.border).pt(8).pr(10).overflow_y_scrollbar().track_scroll(this.scroll)
        .when(!this.messages?.length, el => el.child(div().py(18).text_color(t.muted).child(!this.messages ? 'Loading messages…' : 'No local preview. Open the terminal for the full conversation.')))
        .children((this.messages ?? []).map(({ role, text }) => v_flex().flex_none().gap(5).py(10).px(12).my(4).rounded(10)
          .when(role === 'user', el => el.ml(60).bg(t.raised))
          .child(div().text_size(11.5).font_medium().text_color(t.muted).child(role === 'user' ? 'You' : role === 'preview' ? 'AGY preview' : kind.name))
          .child(div().w_full().text_size(13.5).line_height('21px').child(text))))
        .child(div().h(1).flex_none()))
      .child(v_flex().flex_none().rounded(12).border_1().border_color(t.input).bg(t.background).p(10).gap(8)
        .child(Textarea.new(this.input).w_full().text_color(t.foreground).bg(t.background))
        .child(h_flex().items_center().gap(8)
          .child(div().flex_1().min_w(0).text_size(12).text_color(this.warning ? t.blocked : t.muted).child(note))
          .when(this.outside, el => el.child(dialogButton(t, 'another-app', 'Options', false, true, () => popup({mode:'open-elsewhere', spec:p.spec, source:p.overlay}))))
          .when(!target && !this.connecting, el => el.child(dialogButton(t, 'retry', 'Retry', false, true, (_e, cx) => this.connect(p, cx))))
          .when(target, el => el.child(dialogButton(t, 'terminal', this.input.value() ? 'Copy & open terminal' : 'Open terminal', false, !this.sending, (_e, cx) => {
            if (this.input.value()) cx.write_to_clipboard(this.input.value());
            this.showTerminal(p);
          })))
          .child(dialogButton(t, 'send', this.queued ? 'Cancel' : this.sending ? 'Sending…' : 'Send', true, Boolean(canSend), submit))));
  }
}
