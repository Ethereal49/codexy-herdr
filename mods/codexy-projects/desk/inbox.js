import { div } from 'gpui-kit';
import { v_flex, h_flex, InputState, Input, ScrollHandle, TextView } from 'gpui-base';
import { exec, appHome, theme, run, notify, settings } from 'herdr';
import { MOD } from '../profile.mjs';
import { icon } from '../widgets.js';
import { deskPage, leaveHome } from './pages.js';

const green = '#33bb81';
const categories = {
  'All open': r => r.state === 'OPEN',
  'Authored by me': r => r.mine,
  'Needs my review': r => r.direct,
  "Needs my team’s review": r => r.team,
  'Recently merged': r => r.mine && r.merged && Date.parse(r.merged) >= Date.now() - 30*86400000,
};
const filters = {
  All: () => true,
  Discussion: r => r.discussion > 0 || r.review === 'CHANGES_REQUESTED',
  Checks: r => r.ci === 'Failed',
  Conflicts: r => r.conflict,
  Linked: r => !!r.session,
};
const when = iso => iso ? iso.slice(0,16).replace('T',' ') + ' UTC' : '';
const status = r => r.state === 'MERGED' ? 'Merged' : r.state === 'CLOSED' ? 'Closed' : r.draft ? 'Draft' : 'Open';
const reviewLabel = r => r.state !== 'OPEN' ? status(r) : r.conflict ? 'Conflict' : ({
  CHANGES_REQUESTED:'Changes requested', REVIEW_REQUIRED:'Review needed', APPROVED:'Approved',
})[r.review] ?? (r.discussion ? 'Discussion' : status(r));
const prLink = text => text.match(/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/[1-9]\d*(?=$|[/?#])/i)?.[0];
const row = () => h_flex().items_center();
const label = (value,color=theme().muted,size=12) => div().min_w(0).truncate().text_size(size).text_color(color).child(value);
function button(id, title, fn, on=false) {
  const t = theme();
  return row().id(id).flex_none().justify_center().gap(6).h(29).px(10).rounded(8)
    .text_size(12.5).font_medium().text_color(on?t.foreground:t.muted)
    .when(on, el=>el.bg(t.selected)).hover(el=>el.bg(t.hover).text_color(t.foreground))
    .cursor_pointer().on_click(fn).child(title);
}
async function github(...args) {
  const result = await exec('python3',['-I',`${appHome()}/mods/${MOD}/desk/inbox.py`,...args],{timeout:120000});
  if (result.code !== 0) throw new Error('GitHub reader failed. Check Python 3 and gh.');
  const data = JSON.parse(result.stdout);
  if (data.error) throw new Error(data.error);
  return data;
}

export default class Inbox {
  init({ links }, cx) {
    this.links = links ?? {};
    this.handle = cx.focus_handle();
    this.group = 'All open';
    this.filter = 'All';
    this.limit = 50;
    this.scroll = ScrollHandle.new();
    this.width = 960;
    this.search = InputState.new({placeholder:'Search or paste a PR link'});
    this.search.on('change', (_e,cx)=>{
      this.filter='All';
      this.resetList();
      this.loadChecks(cx);
      cx.notify();
    });
    this.search.on('submit', (_e,cx)=>{
      const url = prLink(this.query());
      const target = url || this.rows().find(filters[this.filter])?.url;
      if (target) this.open(target,cx);
    });
  }
  query() { return this.search.value().trim(); }
  resetList() {
    this.detail = null;
    this.limit = 50;
    this.scroll.scroll_to_item(0);
  }
  choose(name,cx) {
    this.group = name;
    this.filter = 'All';
    this.search.set_value('');
    this.resetList();
    this.loadChecks(cx);
    cx.notify();
  }
  rows() {
    const q = this.query().toLowerCase();
    return (this.data?.rows ?? []).filter(r=>q
      ? [r.title,r.repo,'#'+r.number,r.author,r.url].join(' ').toLowerCase().includes(q)
      : categories[this.group](r));
  }
  refresh(cx) {
    if (this.loading) return;
    this.loading = true;
    this.error = '';
    cx.spawn(async cx=>{
      try {
        const data = await github('list');
        for (const r of data.rows) r.session = this.links[r.url];
        this.data = data;
        this.checking = false;
        this.incomplete = false;
        this.loadChecks(cx);
      } catch (e) {
        this.error = e.message;
        this.data = null;
      } finally {
        this.loading = false;
        cx.notify();
      }
    });
  }
  loadChecks(cx) {
    const data = this.data;
    if (!data || this.checking) return;
    const targets = this.rows().filter(r=>!r.checked);
    if (!targets.length) return;
    this.checking = true;
    for (const r of targets) r.checked = true;
    cx.spawn(async cx=>{
      try {
        const next = await github('status', ...targets.map(r=>r.id));
        if (this.data !== data) return;
        const byId = new Map(next.rows.map(r=>[r.id,r]));
        for (const r of targets) {
          const update = byId.get(r.id);
          if (update && update.head === r.head) Object.assign(r,update);
          else this.incomplete = true;
        }
      } catch {
        if (this.data === data) this.incomplete = true;
      } finally {
        if (this.data === data) {
          this.checking = false;
          this.loadChecks(cx);
          cx.notify();
        }
      }
    });
  }
  open(url,cx) {
    const view = this.detail = {url, tab:'Summary', expanded:new Set(), sections:new Set(), lineLimits:new Map()};
    this.handle.focus();
    cx.notify();
    cx.spawn(async cx=>{
      try {
        const pr = await github('detail',url);
        if (this.detail !== view) return;
        view.pr = pr;
        pr.session = this.links[pr.url];
        const summary = this.data?.rows.find(r=>r.id===pr.id);
        if (summary) {
          const fields = { ...pr };
          for (const key of ['body', 'messages', 'checks', 'reviewers', 'labels']) delete fields[key];
          Object.assign(summary,fields,{checked:true});
        }
      } catch(e) { view.error = e.message; }
      cx.notify();
    });
  }
  changeTab(tab,cx) {
    const view = this.detail;
    view.tab = tab;
    cx.notify();
    if (tab !== 'Changes' || view.diff || view.loading) return;
    view.loading = true;
    view.diffError = '';
    cx.spawn(async cx=>{
      try { view.diff = await github('changes',view.pr.url,view.pr.head); }
      catch(e) { view.diffError = e.message; }
      view.loading = false;
      cx.notify();
    });
  }
  navigation(icon, compact) {
    const t = theme(), data = this.data, q = this.query();
    const search = row().min_w(0).h(35).flex_none().gap(7).px(11).rounded(18).bg(t.input)
      .child(icon('search',15).text_color(t.muted))
      .child(Input.new(this.search).min_w(0).flex_1().text_size(13).text_color(t.foreground))
      .when(q,el=>el.child(button('clear-pr-search',icon('x',13),(_e,cx)=>this.choose(this.group,cx)).px(2)));
    const choices = Object.entries(categories).map(([name,accept],i)=>{
      const count = data?.rows.filter(accept).length;
      const missing = data?.warnings.some(msg=>msg.startsWith(['','Some','Personal','Team','Some'][i]));
      return button('pr-group-'+i, name,(_e,cx)=>this.choose(name,cx),!q && this.group===name)
        .when(!compact,el=>el.h(37).justify_start().text_size(13).child(div().flex_1()))
        .when(count!=null,el=>el.child(label((count || !missing ? String(count) : '')+(missing?'…':''),t.dim)))
        .when(i===4,el=>el.tooltip('Merged in the last 30 days'));
    });
    return compact ? v_flex().flex_none().gap(7).child(search).child(row().gap(2).flex_wrap().children(choices)) :
      v_flex().flex_none().w(254).min_h(0).px(12).pt(18).gap(4).bg(t.chrome).border_r(1).border_color(t.border)
        .child(row().px(8).gap(8).mb(14).child(icon('inbox',17).text_color(t.accent))
          .child(label('PR Inbox',t.foreground,16).font_semibold()))
        .child(search.mb(13)).children(choices)
        .child(div().flex_1()).when(data,el=>el.child(label('@'+data.viewer).px(10).mb(18)));
  }
  list(icon, compact) {
    const t = theme(), data = this.data, rows = this.rows(), q = this.query();
    const shown = rows.filter(filters[this.filter]);
    const small = this.width < 660 || (!compact && this.width < 1020);
    const stamp = this.loading ? 'Reading GitHub…' : this.error || (data ?
      ['GitHub  ·  @'+data.viewer, when(data.at),this.checking?'Loading checks…':'',...data.warnings,
        this.incomplete?'Some checks unavailable':''].filter(Boolean).join('   ·   ') : 'Connecting to GitHub…');
    const tabs = row().flex_none().gap(4).mt(14).mb(10).flex_wrap()
      .children(Object.entries(filters).map(([name,accept])=>button('filter-pr-'+name,name+'  '+rows.filter(accept).length,(_e,cx)=>{
        this.filter=name;this.resetList();cx.notify();
      },this.filter===name)));
    const list = v_flex().id('pull-requests').min_h(0).flex_1().overflow_y_scrollbar().track_scroll(this.scroll);
    const url = prLink(q);
    if (url && !shown.some(r=>r.url===url)) {
      list.child(button('open-pr-link','Open '+url.slice(19).replace('/pull/','#'),(_e,cx)=>this.open(url,cx),true));
    } else if (!shown.length && !this.loading && (data || this.error)) {
      list.child(label(this.error?'Retry after fixing the GitHub connection.':this.checking?'Loading checks…':
        data?.warnings.length?'This view may be incomplete.':'No pull requests in this view.').mt(26));
    }
    for (const r of shown.slice(0,this.limit)) {
      const key = r.repo+'#'+r.number;
      const review = reviewLabel(r), attention = r.conflict || r.review==='CHANGES_REQUESTED';
      const color = r.ci==='Failed'?t.blocked:r.ci==='Passed'?green:r.ci==='Running'?t.working:t.muted;
      const meta = [r.repo+'   #'+r.number,small?review:'',r.session?'Session':''].filter(Boolean).join('   ·   ');
      list.child(row().id('pr-'+key).h(66).flex_none().gap(12).px(10).rounded(7).border_b(1).border_color(t.border)
        .cursor_pointer().hover(el=>el.bg(t.hover)).tooltip(r.title)
        .on_click((_e,cx)=>this.open(r.url,cx))
        .child(icon('inbox',16).text_color(r.state==='MERGED'?'#b297ec':r.state==='CLOSED'?t.blocked:r.draft?t.muted:green))
        .child(v_flex().flex_1().min_w(0).gap(5)
          .child(label(r.title,t.foreground,14).font_medium()).child(label(meta)))
        .when(!small,el=>el.child(label(review,attention?t.blocked:t.muted).w(130).flex_none()))
        .child(row().flex_none().w(91).gap(6).child(div().size(6).rounded(4).bg(color))
          .child(label(this.checking && r.ci==='Unknown'?'Checking…':'CI  '+r.ci,color)))
        .child(icon('chevron-right',13).text_color(t.dim)));
    }
    if (shown.length>this.limit) list.child(button('more-pr','Show more  ·  '+(shown.length-this.limit)+' left',(_e,cx)=>{this.limit+=50;cx.notify();}));
    return v_flex().flex_1().min_w(0).min_h(0).px(compact?14:26).pt(17).pb(10)
      .child(row().flex_none().gap(8).mb(7)
        .child(label(compact?'PR Inbox':q?'Search results':this.group,t.foreground,19).font_semibold())
        .child(div().flex_1()).child(button('refresh-inbox', 'Refresh',(_e,cx)=>{this.refresh(cx);cx.notify();},true)))
      .when(compact,el=>el.child(this.navigation(icon,true).mb(8)))
      .child(label(stamp,this.error?t.blocked:t.muted).tooltip(stamp)).child(tabs).child(list);
  }
  render(cx) {
    const active = deskPage()==='pr-inbox';
    if (active && !this.visible) cx.timer.after(0,cx=>{
      if (deskPage() !== 'pr-inbox') return;
      this.handle.focus();
      if (!this.data || Date.now()-Date.parse(this.data.at)>60000) this.refresh(cx);
    });
    this.visible = active;
    const t = theme(), compact = this.width < 850;
    return h_flex().id('inbox-view').size_full().items_stretch().min_h(0).bg(t.canvas).text_color(t.foreground)
      .track_focus(this.handle).on_key_down((e,cx)=>{
        if (e.key!=='escape') return;
        if (this.detail) this.detail=null;
        else if (this.query()) this.choose(this.group,cx);
        else leaveHome();
        cx.stop_propagation();cx.notify();
      })
      .on_size_change((size,cx)=>{this.width=size.width/settings().zoom;cx.notify();})
      .when(!compact,el=>el.child(this.navigation(icon,false)))
      .child(this.detail?this.renderPR(icon,compact):this.list(icon,compact));
  }
  renderPR(icon,compact) {
    const t=theme(), view=this.detail, r=view.pr;
    const head = row().gap(6).flex_none().flex_wrap().py(7).px(10).border_b(1).border_color(t.border)
      .child(button('pr-back',icon('chevron-left',16),(_e,cx)=>{this.detail=null;cx.notify();}).tooltip('Back to inbox   Esc'));
    const panel = v_flex().flex_1().min_w(0).min_h(0);
    if (!r) return panel.child(head).child(row().px(24).pt(28).gap(12)
      .child(label(view.error || 'Reading pull request…',view.error?t.blocked:t.muted,14))
      .when(view.error,el=>el.child(button('retry-pr','Retry',(_e,cx)=>this.open(view.url,cx),true))));
    head.child(row().gap(2).p(2).bg(t.chrome).rounded(12).children(['Summary','Changes'].map(tab=>
      button('pr-'+tab,tab,(_e,cx)=>this.changeTab(tab,cx),view.tab===tab)
        .when(tab==='Changes',el=>el.child(label('+'+r.additions,green)).child(label('−'+r.deletions,t.blocked))))))
      .child(div().flex_1())
      .when(r.session,el=>el.child(button('thread-'+r.repo+'#'+r.number,'Open session',()=>run(MOD + '.pr-thread-'+r.session))))
      .child(button('copy-pr','Copy link',(_e,cx)=>{cx.write_to_clipboard(r.url);notify({title:'PR link copied'});}))
      .child(button('pr-reload','Refresh',(_e,cx)=>this.open(r.url,cx)))
      .child(button('pr-github','GitHub ↗',(_e,cx)=>cx.open_url(r.url),true));
    panel.child(head);
    if (view.tab==='Changes') return panel.child(this.files(view,icon));
    const wide = !compact && this.width >= 960;
    const color = r.state==='MERGED'?'#b297ec':r.state==='CLOSED'?t.blocked:r.draft?t.muted:green;
    const body = v_flex().flex_1().min_w(0).gap(12)
      .child(row().gap(10).child(row().gap(6).h(27).px(12).rounded(14).text_size(13).text_color(color).bg(color+'24')
        .child(icon('inbox',14)).child(status(r))).child(label(r.repo+'  #'+r.number,t.muted,13)))
      .child(div().text_size(23).font_semibold().child(r.title))
      .child(row().gap(8).child(avatar(r.author)).child(label(r.author,t.foreground,13)).child(label(r.created.slice(0,10)))
        .child(label(r.branch+'   →   '+r.base,t.muted,13).tooltip(r.branch+' → '+r.base+'  ·  '+r.head)))
      .when(r.conflict,el=>el.child(label('Merge conflict',t.blocked,13)))
      .when(!/^<h[1-6]>/i.test(r.body[0]),el=>el.child(div().mt(12).text_size(19).font_semibold().child('Description')))
      .children(rich(r.body, 'body-'+r.id, view, icon))
      .when(!r.body.length,el=>el.child(label('No description provided.')));
    if (r.messages.length) {
      body.child(div().mt(12).text_size(18).font_semibold().child('Discussion'));
      for (const [i,c] of r.messages.entries()) {
        const id = 'comment-'+r.id+'-'+i;
        body.child(row().gap(8).flex_wrap().mt(6).border_t(1).border_color(t.border).pt(14)
          .child(label('@'+c.author,t.foreground,13))
          .when(c.state,el=>el.child(label(c.state.toLowerCase().replace(/_/g,' '),
            c.state==='APPROVED'?green:c.state==='CHANGES_REQUESTED'?t.blocked:t.muted)))
          .child(label(when(c.at)+' ↗').id(id+'-link').tooltip('Open on GitHub').cursor_pointer()
            .hover(el=>el.text_color(t.accent)).on_click((_e,cx)=>{if(c.url.startsWith('https://github.com/')) cx.open_url(c.url);})))
          .when(c.path,el=>el.child(label(c.path,t.accent).tooltip(c.path)))
          .children(rich(c.body,id,view,icon));
      }
    }
    const meta = v_flex().flex_none().min_w(0).gap(9).when(wide,el=>el.w(this.width>=1150?245:190)).when(!wide,el=>el.w_full());
    const group=(name,items)=>{
      meta.child(label(name,t.muted,13).font_medium().pt(10).mt(4).when(name!=='Reviewers',el=>el.border_t(1).border_color(t.border)));
      if (!items.length) meta.child(label('None reported',t.dim));
      else meta.children(items);
    };
    const result=(name,state,person=false)=>{
      const [mark,tint] = ['APPROVED','SUCCESS'].includes(state)?['✓',green]:
        ['CHANGES_REQUESTED','FAILURE','ERROR','TIMED_OUT','ACTION_REQUIRED'].includes(state)?['×',t.blocked]:
        ['REQUESTED','IN_PROGRESS','PENDING','QUEUED'].includes(state)?['◷',t.working]:['○',t.muted];
      return row().gap(8).tooltip(name+' · '+state).child(label(mark,tint,15).w(17).flex_none())
        .when(person,el=>el.child(avatar(name)))
        .child(label(name,t.foreground,13));
    };
    group('Reviewers',Object.entries(r.reviewers).map(([name,s])=>result(name,s,true)));
    group('Checks · '+r.ci,r.checks.map(c=>result(c.name,c.state)));
    group('Labels',r.labels.map(l=>row().child(row().gap(7).px(10).py(4).rounded(14).bg(t.input).tooltip(l.name)
      .child(div().size(7).rounded(4).flex_none().bg('#'+l.color)).child(label(l.name,t.foreground,13)))));
    if (r.unavailable) meta.child(div().mt(8).text_size(12).text_color(t.muted).child('Reviewer names unavailable: '+r.unavailable));
    if (r.partial) meta.child(div().mt(8).text_size(12).text_color(t.muted).child('Some details are limited. Open GitHub for the full history.'));
    return panel.child(v_flex().id('pr-summary-'+r.id).flex_1().min_h(0).overflow_y_scrollbar()
      .child((wide?h_flex():v_flex()).flex_none().w_full().items_start().p(24).gap(28)
        .child(body.when(!wide,el=>el.flex_none().w_full())).child(meta)));
  }
  files(view,icon) {
    const t=theme(), diff=view.diff;
    const body=v_flex().id('pr-files-'+view.pr.id).flex_1().min_h(0).p(20).overflow_y_scrollbar();
    if (!diff) return body.child(label(view.diffError || 'Reading changes…',view.diffError?t.blocked:t.muted,14))
      .when(view.diffError,el=>el.child(button('retry-diff','Retry',(_e,cx)=>this.changeTab('Changes',cx))));
    body.child(row().gap(8).mb(12).child(label(view.pr.files+(view.pr.files===1?' changed file':' changed files'),t.foreground,16).font_semibold())
      .child(div().flex_1()).child(button('github-files','View full diff ↗',(_e,cx)=>cx.open_url(view.pr.url+'/files'))));
    if (diff.partial) body.child(label('GitHub returned a partial file list.',t.working));
    for (const [i,f] of diff.files.entries()) {
      const shown = view.expanded.has(i);
      body.child(row().id('file-'+i).flex_none().gap(9).h(38).px(10).rounded(7).cursor_pointer()
        .hover(el=>el.bg(t.hover)).on_click((_e,cx)=>{if (shown) view.expanded.delete(i); else view.expanded.add(i); cx.notify();})
        .child(icon(shown?'chevron-down':'chevron-right',14).text_color(t.muted))
        .child(label((f.before?f.before+' → ':'')+f.name,t.foreground,13).flex_1().tooltip(f.name))
        .child(label(f.status)).child(label('+'+f.additions,green)).child(label('−'+f.deletions,t.blocked)));
      if (!shown) continue;
      if (!f.patch) body.child(label('Patch unavailable or too large. View the full diff on GitHub.').pl(30));
      else {
        const lines=f.patch.split('\n');
        const limit=view.lineLimits.get(i) ?? 600;
        for (const line of lines.slice(0,limit)) {
          const color=line.startsWith('+')?green:line.startsWith('-')?t.blocked:line.startsWith('@@')?t.accent:null;
          body.child(div().flex_none().px(12).py(2).text_size(12).font_family('Menlo')
            .text_color(color || t.muted).when(color,el=>el.bg(color+'12')).child(line));
        }
        if (lines.length>limit) body.child(button('more-lines-'+i,'Show more  ·  '+(lines.length-limit)+' lines left',
          (_e,cx)=>{view.lineLimits.set(i,limit+600);cx.notify();}));
      }
    }
    return body;
  }
}

function avatar(name) {
  const colors=['#357ac3','#b7613a','#7358b0','#258568','#ad4d7b'];
  return row().size(19).rounded(10).justify_center().flex_none().bg(colors[name.charCodeAt(0)%colors.length])
    .text_size(11).text_color('#ffffff').child(name[0].toUpperCase());
}

function rich(blocks, id, view, icon) {
  return blocks.map((block,i)=>{
    const key = id+'-'+i;
    if (typeof block==='string') {
      return div().w_full().min_w(0).text_size(14)
        .child(TextView.html(key,block).selectable(true).scrollable(false)
          .on_link_click((url,cx)=>{if (/^https:\/\//i.test(url)) cx.open_url(url);}));
    }
    const shown = block.open !== view.sections.has(key);
    const toggle = row().id(key).cursor_pointer().gap(6).py(4).text_size(14)
      .on_click((_e,cx)=>{
        if (!view.sections.delete(key)) view.sections.add(key);
        cx.notify();
      })
      .child(icon(shown?'chevron-down':'chevron-right',14).text_color(theme().muted).flex_none())
      .child(div().min_w(0).child(block.title));
    return v_flex().min_w(0).gap(6).child(toggle)
      .when(shown,el=>el.child(v_flex().min_w(0).pl(14).gap(10).border_l(1).border_color(theme().border)
        .children(rich(block.children,key,view,icon))));
  });
}
