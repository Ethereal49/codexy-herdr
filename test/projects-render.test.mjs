import test from 'node:test';
import assert from 'node:assert/strict';
import { KEY } from '../mods/codexy-projects/profile.mjs';
import { homeSection } from '../mods/codexy-projects/model.mjs';
import { workspace } from './projects-fixture.mjs';

test('Tab drag previews the insertion edge and drops only at the indicated position', () => {
  const { ui, cx, state, screen, flat, byId, fired } = workspace();
  const key = KEY+'.sessionTabs', open = ['tab','shell','split'];
  state.set(key,{open,closed:[]});
  ui.inputProps = {mode:'section-tabs'};
  const strip = screen();
  strip.available = 606;
  const draw = () => flat(strip.render(cx));
  const hit = id => byId(draw(),'tab-'+id);
  const down = id => hit(id).attrs.on_left_down[1]({position:{x:10,y:15}},cx);
  const move = (id,x) => hit(id).attrs.on_mouse_move({
    pressed_button:'left',position:{x:400+x,y:15},local_position:{x},bounds:{width:200}
  },cx);
  const marker = () => byId(draw(),'drop-edge');
  const release = id => hit(id).attrs.on_mouse_up[1]({},cx);
  down('tab');
  move('shell',30);
  assert(!marker(),'no marker for the current position');
  move('shell',170);
  const gap = marker().attrs.left;
  assert.equal(gap + 1,404.5,'centered between 200px tabs with 3px gaps');
  move('split',30);
  assert.equal(marker().attrs.left,gap,'same gap from either side');
  assert.equal(marker().items.length,0,'single line without an extra glyph');
  assert.equal(draw().filter(n => n?.attrs?.id==='drop-edge').length,1);
  strip.available = 403;
  strip.scroll.offset = () => ({x:203});
  assert.equal(marker().attrs.left,gap-203,'scrolling one tab shifts the line by one tab');
  strip.scroll.offset = () => ({x:0});
  strip.available = 606;
  assert.equal(hit('tab').attrs.opacity,0.5);
  move('split',170);
  assert.equal(marker().attrs.left,604,'the line stays visible at the right edge');
  assert.deepEqual(state.get(key).open,open,'preview does not commit');
  move('split',25);
  release('split');
  assert.deepEqual(state.get(key).open,['shell','tab','split']);
  assert(!byId(draw(),'drop-edge') && !hit('tab').attrs.opacity);
  down('split');
  move('shell',20);
  byId(draw(),'session-strip').attrs.on_hover(false,cx);
  assert(!byId(draw(),'drop-edge'));
  release('shell');
  assert.deepEqual(state.get(key).open,['shell','tab','split']);
  down('split');
  move('shell',20);
  byId(draw(),'session-strip').attrs.on_window_mouse_up[1]({local_position:{x:80,y:95},bounds:{width:700,height:56}},cx);
  assert(!byId(draw(),'drop-edge') && !hit('split').attrs.opacity);
  assert.deepEqual(state.get(key).open,['shell','tab','split']);
  state.set(key,{open,closed:[],pinned:['shell','split']});
  down('shell');
  move('split',180);
  assert.equal(marker().attrs.left + 1,220.5,'after two compact pins');
  move('tab',30);
  assert(!byId(draw(),'drop-edge'),'no drop across the pin boundary');
  move('split',180);
  release('split');
  assert.deepEqual(state.get(key).pinned,['split','shell']);
  assert.deepEqual(state.get(key).open,open);
  assert.equal(fired('tab.select').length,0);
});

test('Pin tab keeps sessions after Home while ordinary tabs scroll', () => {
  const { ui, cx, state, sp, screen, flat, byId, fired, SectionTabs } = workspace();
  const mode = {mode:'section-tabs'};
  ui.inputProps = mode;
  const strip = screen();
  strip.available = 400;
  const draw = () => flat(strip.render(cx));
  const ids = nodes => nodes.filter(n => n?.attrs?.id?.match(/^tab-(tab|shell|split)$/)).map(n => n.attrs.id);
  const hit = id => byId(draw(),'tab-'+id);
  const choose = (id, action) => {
    hit(id).attrs.on_right_down[1]({},cx);
    ui.inputProps = {...fired('overlay').at(-1)[1].props,overlay:'menu'};
    const menu = flat(screen().render(cx));
    assert(menu.includes(action));
    byId(menu,'pin-tab').attrs.on_click({},cx);
    ui.inputProps = mode;
  };
  state.set(KEY+'.sessionTabs',{open:['tab','shell','split'],closed:[]});
  const [tab, shell] = sp[0].tabs;
  tab.active = false;
  shell.active = true;
  draw();
  const reveals = [];
  strip.scroll.scroll_to_item = i => reveals.push(i);
  choose('split','Pin tab');
  assert.deepEqual(ids(draw()),['tab-split','tab-tab','tab-shell']);
  assert.deepEqual(reveals,[1],'the active tab must stay visible when a pin takes its slot');
  tab.active = true;
  shell.active = false;
  assert.deepEqual(ids(flat(byId(draw(),'tab-scroll'))),['tab-tab','tab-shell']);
  assert(flat(hit('split')).some(n => n?.kind === 'mods/workspace-chrome/pin.svg'));
  assert(hit('split').attrs.w < hit('tab').attrs.w);
  assert(!flat(hit('split')).includes('Project A') && hit('split').attrs.tooltip.includes('Project A'));
  assert(!byId(draw(),'close-split'));
  hit('shell').attrs.on_left_down[1]({},cx);
  hit('split').attrs.on_mouse_up[1]({},cx);
  choose('shell','Pin tab');
  assert.deepEqual(ids(flat(screen().render(cx))),['tab-split','tab-shell','tab-tab']);
  assert(!fired('tab.select').length && !fired('terminal.pin').length);
  strip.render(cx).attrs.on_scroll_wheel({delta_lines:{y:1}});
  assert.equal(fired('tab.select').at(-1)[1].id,'shell');
  SectionTabs.visibility('shell').toggle();
  SectionTabs.open('shell');
  assert.deepEqual(ids(draw()),['tab-split','tab-shell','tab-tab']);
  choose('split','Unpin tab');
  assert.deepEqual(ids(draw()),['tab-shell','tab-tab','tab-split']);
  strip.available = 190;
  assert.deepEqual(ids(flat(byId(draw(),'tab-scroll'))),ids(draw()),'one slot must still reach every tab');
});

test('The tab list has a bounded scroll area with complete rows and hidden sessions', () => {
  const { ui, cx, state, sp, ps, screen, flat, byId, fired } = workspace();
  const open = ['tab','split'];
  for (let i=0;i<12;i++) {
    const id = 'extra'+i;
    open.push(id);
    sp[0].tabs.push({id,named:true,name:'Session '+i});
    ps.push({tab:id,terminal:'extra'+i,pane:'pane'+i});
  }
  state.set(KEY+'.sessionTabs',{open,closed:['shell'],pinned:['split']});
  ui.inputProps = {mode:'section-tabs'};
  byId(flat(screen().render(cx)),'tab-list').attrs.on_click();
  const spec = fired('overlay').at(-1)[1];
  assert(spec.height > 0 && spec.height < open.length*46);
  ui.inputProps = {...spec.props,overlay:'list'};
  const list = byId(flat(screen().render(cx)),'open-tabs');
  assert('overflow_y_scrollbar' in list.attrs && list.attrs.mode === 'always');
  assert(flat(byId(flat(list),'tab-split')).includes('Project A'));
  assert(byId(flat(list),'tab-extra11'));
  byId(flat(list),'restore-tab-shell').attrs.on_click();
  assert.equal(state.get(KEY+'.sessionTabs').open.at(-1),'shell');
});

test('Hidden tabs retain sessions and restore in user order', () => {
  const { ui, cx, calls, state, colors, sp, ps, SectionTabs, sessionLines, screen, flat, byId, fired, view } = workspace();
  const saved = state.get(KEY), savedTerms = ui.terms, panesBefore = ps.length;
  const config = {...saved, sections:[{id:'second',name:'Research'},{id:'projects',name:'Projects'}],
    membership:{b:'second'},filedTabs:{shell:'second'},folded:{second:true,b:true}};
  state.set(KEY,config);
  const b = {id:'b',name:'Project B',active:false,tabs:[
    {id:'other',named:true,name:'Peer',index:1,active:true,status:'working'},
    {id:'other2',named:true,name:'Waiting',index:2,status:'blocked'}]};
  sp.push(b);
  ps.push({tab:'other',terminal:'t5',pane:'p5',program:{name:'AGY',agent:true,icon:'icons/antigravity.svg'}},
    {tab:'other2',terminal:'t6',pane:'p6',program:{name:'Claude',agent:true}});
  ui.terms=ps.map(p=>({address:p.terminal,state:'live',program:p.program}));
  const stripMode={mode:'section-tabs'};
  ui.inputProps=stripMode;
  const strip = screen();
  const render=()=>flat(strip.render(cx));
  const ids=()=>render().filter(n=>n?.attrs?.id?.startsWith('tab-') && !['tab-scroll','tab-new','tab-list'].includes(n.attrs.id)).map(n=>n.attrs.id);
  const row=(space,index)=>byId(sessionLines(view, colors,space,{tab:space.tabs[index],agents:[]},0,{ps}).flatMap(flat),'session-'+space.tabs[index].id);
  const click=(space,index)=>row(space,index).attrs.on_click({},cx);
  assert.deepEqual(ids(),[],'even an active working CLI has not been clicked yet');
  state.set(KEY+'.foldedTabGroups',['section-second']);
  state.set(KEY+'.hiddenTabGroups',['tab-other']);
  row(b,0).attrs.on_click({modifiers:{alt:true}},cx);
  assert.deepEqual(ids(),[],'preview does not add a tab');
  click(b,0);click(sp[0],0);click(b,0);
  assert.deepEqual(ids(),['tab-other','tab-tab'],'first-open order, no duplicates, old folds and hidden groups ignored');
  const hit=id=>byId(render(),'tab-'+id);
  const peer=flat(hit('other'));
  for(const label of ['Project B','Research','Peer']) assert(peer.includes(label),label+' must be visible without a tooltip');
  assert(peer.some(n=>n?.kind==='icons/antigravity.svg'));
  assert(!render().some(n=>n?.attrs?.id?.startsWith('fold-')));
  b.tabs[1].status='working';b.tabs[1].active=true;b.tabs[0].active=false;
  b.tabs[0].status='idle';b.name='Renamed';config.membership.b='projects';
  assert.deepEqual(ids(),['tab-other','tab-tab'],'background activity and selection cannot add tabs');
  assert(flat(hit('other')).includes('Renamed') && flat(hit('other')).includes('Projects'));
  click(sp[0],1);
  assert(flat(hit('shell')).includes('Research'),'a filed session uses its own section');
  const drag=(from,to)=>{
    hit(from).attrs.on_left_down[1]({position:{x:30,y:15}},cx);
    if (from !== to) hit(to).attrs.on_mouse_move({pressed_button:'left',position:{x:570,y:15},local_position:{x:170},bounds:{width:200}},cx);
    hit(to).attrs.on_mouse_up[1]({},cx);
  };
  drag('other','other');assert.deepEqual(fired('tab.select').at(-1)[1],{id:'other'});
  drag('other','shell');
  assert.deepEqual(ids(),['tab-tab','tab-shell','tab-other']);
  assert(!fired('tab.move').length,'cross-project drag changes only the strip');
  strip.render(cx).attrs.on_scroll_wheel({delta_lines:{y:1}});
  assert.equal(fired('tab.select').at(-1)[1].id,'other');
  const popup=props=>{
    ui.inputProps={...props,overlay:'menu'};
    const v = screen();
    const tree=flat(v.render(cx));ui.inputProps=stripMode;
    return tree;
  };
  const menu=node=>{
    const before=structuredClone(state);
    node.attrs.on_right_down[1]({},cx);
    assert.deepEqual(state,before,'opening a menu does not change the strip');
    return popup(fired('overlay').at(-1)[1].props);
  };
  const before=structuredClone(state.get(KEY));
  const options=menu(hit('other'));
  for(const name of ['Rename','New tab','Hide from tab bar','Close session']) assert(options.includes(name));
  byId(options,'hide-tab').attrs.on_click({},cx);
  byId(render(),'close-tab').attrs.on_click({},cx);
  assert.deepEqual(ids(),['tab-shell'],'X removes even the focused tab without adding it back on redraw');
  assert.deepEqual(state.get(KEY),before);
  assert(!calls.some(([name])=>['tab.close','pane.close','space.close','terminal.kill'].includes(name)));
  const dropdown=popup({mode:'tab-list'});
  assert(!byId(dropdown,'tab-other2'),'never-opened CLI cannot leak into the dropdown');
  byId(dropdown,'restore-tab-other').attrs.on_click({},cx);
  assert.deepEqual(ids(),['tab-shell','tab-other']);
  assert(SectionTabs.restoreLast(config,ps));
  assert.deepEqual(ids(),['tab-shell','tab-other','tab-tab']);
  byId(render(),'close-shell').attrs.on_click({},cx);
  click(sp[0],1);
  assert.deepEqual(ids(),['tab-other','tab-tab','tab-shell'],'reopening a session adds it back');
  byId(menu(row(sp[0],1)),'hide-tab').attrs.on_click({},cx);
  byId(menu(row(sp[0],1)),'show-tab').attrs.on_click({},cx);
  assert.deepEqual(ids(),['tab-other','tab-tab','tab-shell']);
  assert(byId(popup(stripMode),'tab-shell'),'selection survives a view remount');
  byId(render(),'close-shell').attrs.on_click({},cx);
  const hiddenShell = menu(row(sp[0],1));
  assert(hiddenShell.includes('Show in tab bar') && hiddenShell.includes('Close session'),
    'the sidebar can close a shell even when it is not in the strip');
  byId(hiddenShell,'close-session').attrs.on_click({},cx);
  assert.deepEqual(fired('tab.close'),[['tab.close',{id:'shell'}]],'close the targeted shell, not the focused tab; let Herdr handle confirmation');
  assert(menu(row(sp[0],2)).includes('Close session (2 panes)'),'make split-session scope explicit');
  byId(menu(hit('other')),'close-session').attrs.on_click({},cx);
  assert.equal(fired('codexy-projects.close-session-other').length,1,'identify a local agent before closing, even between status reports');
  assert.equal(fired('tab.close').length,1,'only the shell bypasses the history check');
  assert(hit('other'),'a cancelled close must not hide the tab');
  b.tabs.shift();
  assert(!hit('other'),'a removed native tab is not selectable');
  byId(render(),'tab-new').attrs.on_click();
  const create=popup(fired('overlay').at(-1)[1].props);
  assert(create.includes('New space') && create.includes('New worktree…'));
  byId(create,'new-terminal').attrs.on_click();
  assert.equal(fired('tab.new').at(-1)[1].space,'a');
  const fresh={id:'fresh',name:'New',named:true,active:false};
  sp[0].tabs.push(fresh);
  ps.push({tab:'fresh',terminal:'t7',pane:'p7'});
  assert(!hit('fresh'),'launch intent does not claim an inactive tab');
  fresh.active=true;sp[0].tabs[0].active=false;
  assert(hit('fresh'),'a foreground tab explicitly created from + is added');
  byId(render(),'close-fresh').attrs.on_click({},cx);
  assert(!hit('fresh'),'launch intent is consumed only once');
  sp[0].tabs.pop();sp[0].tabs[0].active=true;
  ui.terms=savedTerms;ps.length=panesBefore;sp.pop();ui.inputProps={};state.set(KEY,saved);
  for(const key of ['.foldedTabGroups','.hiddenTabGroups','.sessionTabs','.sessionTabs.launch'])state.delete(KEY+key);
  calls.length=0;
});

test('Schedules count and warning have separate click targets, including a legacy layout', () => {
  const { ui, cx, view, flat, byId, state, fired } = workspace();
  const desk = {id:'desk',active:'work-body',children:[{id:'schedules-page'}]};
  ui.layout={children:[{id:'work',children:[desk]},{id:'sidebar',size:{px:360}}]};
  const row = () => byId(flat(view.render(cx)),'schedules');
  state.set('codexy-schedules.summary',{count:11,attention:2});
  const badge = byId(flat(row()),'schedules-attention');
  assert(flat(row()).includes('11'));
  assert(flat(badge).includes('2'));
  let stopped=false;
  badge.attrs.on_click({},{...cx,stop_propagation:()=>{stopped=true;}});
  assert(stopped);
  assert.equal(state.get('codexy-schedules.open'),'attention');
  assert.deepEqual(fired('layout.select').at(-1)[1],{stack:'desk',child:'schedules-page'});
  row().attrs.on_click({},cx);
  assert.equal(state.get('codexy-schedules.open'),'all');
  state.set('codexy-schedules.summary',{count:3,attention:0});
  assert(!byId(flat(row()),'schedules-attention'));
  desk.children=[];
  row().attrs.on_click({},cx);
  assert.deepEqual(fired('mod.open').at(-1)[1],{name:'codexy-schedules'});
});

test('Project menu, status and AGY titles', async () => {
  const { ui, cx, sp, ps, agentOf, toggleActivity, screen, flat, byId, view, workspaceMenu } = workspace();
  let nodes = flat(view.render(cx));
  assert(!nodes.includes('New section') && !nodes.includes('Machines & worktrees'));
  assert(workspaceMenu().includes('New section') && workspaceMenu().includes('Machines & worktrees'));
  assert(byId(nodes,'pr-inbox'),'PR Inbox is visible in the sidebar');
  assert(nodes.includes('Schedules'), 'the row that opens the schedules mod');
  assert(nodes.includes('Fix login'));
  assert(nodes.includes('↑2'));
  assert(nodes.includes('↓1'));
  assert(nodes.some(n=>n?.kind==='icons/codex.svg'));
  assert(nodes.some(n=>typeof n==='string'&&n.startsWith('Agents appear under')),'hint when no agent reports yet');

  {
    const agy = screen();
    const pane = ps[0], tab = sp[0].tabs[0];
    const program = {name:'Antigravity',key:'antigravity',agent:true,icon:'icons/antigravity.svg'};
    ps[0] = {...pane,program,title:'t1',app:'antigravity'};
    sp[0].tabs[0] = {...tab,named:true,name:'Antigravity'};
    ui.list = [agentOf('t1','p1','tab','idle','t1',program,{app:'antigravity'})];
    const pending = [], live = {...cx,spawn:fn=>pending.push(fn(live))};
    const requests = [];
    ui.hcStub = async args => ({stdout:JSON.stringify({address:args[1],pid:100,foreground:{pid:123}})});
    ui.execStub = async (_,args) => { requests.push(args.slice(2)); return {code:0,stdout:JSON.stringify({123:'优化首页布局'})}; };
    const show = () => flat(agy.render(live));
    assert(flat(byId(show(),'ag-t1')).includes('Antigravity'),'a terminal id is not a session title');
    await Promise.all(pending);
    assert.deepEqual(requests,[['agy-titles','123']]);
    assert(flat(byId(show(),'ag-t1')).includes('优化首页布局'));
    ps[0].title = "cd -- '/repo' && agy --conversation ";
    ui.list[0].title = ps[0].title;
    assert(flat(byId(show(),'ag-t1')).includes('优化首页布局'),'matched AGY session title beats restored shell command title');
    ps[0].title = 't1';
    ui.list[0].title = 't1';
    toggleActivity();
    const row = byId(show(),'activity-agent-t1');
    assert(flat(row).includes('优化首页布局'));
    assert(flat(row).some(n=>n?.kind===program.icon));
    assert.match(row.attrs.tooltip,/AGY/);
    sp[0].tabs[0].name = 'Custom tab';
    assert(flat(byId(show(),'activity-agent-t1')).includes('Custom tab'));
    assert.equal(requests.length,1,'redrawing the view reuses the same lookup');
    ui.list[0].address = ps[0].terminal = 'remote/t1';
    sp[0].tabs[0].name = 'Antigravity';
    ps[0].title = 'remote/t1';
    assert(flat(byId(show(),'activity-agent-remote/t1')).includes('Antigravity'));
    assert.equal(requests.length,1,'a remote AGY terminal never uses a local title');
    toggleActivity();
    ps[0]=pane; sp[0].tabs[0]=tab;
    ui.list=[]; ui.execStub=ui.hcStub=()=>{};
  }
});

test('Open agents, attachments, sub-agents and Activity', () => {
  const { ui, cx, state, ps, fullList, toggleActivity, mark, screen, flat, byId, presence, fired, view } = workspace();
  ui.list = fullList();
  ui.terms = [{address:'kid',parent:'t1',state:'live',status:'working',name:'review-worker',program:ps[0].program},{address:'grand',parent:'kid',state:'live',status:'error',name:'helper',program:ps[2].program}];
  let nodes = flat(view.render(cx));
  assert(!nodes.includes('Agents'),'no separate Agents panel heading');
  assert.deepEqual(fired('order').at(-1)[1],['t1','t3','t4'],'agent.next follows the tree');
  assert(byId(nodes,'ag-t1'),'a lone agent is its session row');
  assert(byId(nodes,'session-split')&&byId(nodes,'ag-t3')&&byId(nodes,'ag-t4'),'several agents in a session get a row each');
  assert(byId(nodes,'session-shell'),'a shell session stays a plain row');
  for (const id of ['ag-t1', 'ag-t3', 'ag-t4', 'session-split']) {
    assert.equal(presence(byId(nodes,id)), 'Open in Herdr', id + ': presence is independent of work, focus or approval');
  }
  assert.equal(presence(byId(nodes,'session-shell')), undefined, 'a shell left after an agent exits is not an open conversation');
  // A session a terminal only attaches to: Herdr reports no agent, so the row takes Claude's state.
  view.sessions.sessionOf = { t2:'sAttached' };view.sessions.states = { sAttached:'working' };
  assert.equal(presence(byId(flat(view.render(cx)),'session-shell')), 'Open in Herdr');
  assert(flat(byId(flat(view.render(cx)),'session-shell')).some(n=>n?.kind==='mods/workspace-chrome/spinner.svg'),'an attached session still shows it is working');
  view.sessions.states = { sAttached:'blocked' };
  assert(flat(byId(flat(view.render(cx)),'session-shell')).includes('Needs you'),'and when it wants something');
  view.sessions.sessionOf = {};view.sessions.states = {};
  assert(!flat(byId(flat(view.render(cx)),'session-shell')).some(n=>n?.kind==='mods/workspace-chrome/spinner.svg'),'a session nobody holds stays quiet');
  assert(nodes.includes('Session 3'));assert(nodes.includes('Left agent'));assert(nodes.includes('Right agent'));
  assert(nodes.includes('Needs you'),'blocked speaks up');
  byId(nodes,'ag-t4').attrs.on_click({},cx);
  assert.equal(fired('pane.focus').at(-1)[1].pane,'p4','clicking an agent focuses its own pane');
  assert(byId(nodes,'sub-kid')&&byId(nodes,'sub-grand'),'sub-agent tree');
  byId(nodes,'sub-grand').attrs.on_click({},cx);
  assert.equal(fired('terminal.peek').at(-1)[1].terminal,'grand','a sub-agent opens in peek');
  assert(nodes.some(n=>typeof n==='string'&&n==='<1m'),'time since last change');
  // Fold the sub-agents.
  byId(nodes,'fold-t1').attrs.on_click({},cx);
  nodes = flat(view.render(cx));
  assert(!byId(nodes,'sub-kid'),'sub-agents fold');
  assert(nodes.includes('2'),'folded, says how many');
  byId(nodes,'fold-t1').attrs.on_click({},cx);
  // Pin appears on hover, instead of the timer.
  const row1 = byId(flat(view.render(cx)),'ag-t1');
  row1.attrs.on_hover(true,cx);
  nodes = flat(view.render(cx));
  assert(byId(nodes,'pin-t1') && byId(nodes,'visibility-t1') && byId(nodes,'options-t1'));
  {
    const visits=fired('pane.focus').length;
    byId(nodes,'ag-t1').attrs.on_click({modifiers:{alt:true}},cx);
    const preview=fired('overlay').at(-1)[1];
    assert.equal(preview.props.mode,'preview');
    assert.equal(preview.props.address,'t1');
    assert(preview.at.x>600);
    assert.equal(fired('pane.focus').length,visits);
    mark('t4',true);
    const beforeActivity = ui.terms;
    ui.terms = [...ui.terms,
      {address:'rest',parent:'t1',state:'live',status:'idle',name:'idle worker'},
      {address:'finished',parent:'t1',state:'live',status:'done',name:'finished worker'},
      {address:'gone',parent:'t1',state:'exited',status:'done'},
      {address:'from-shell',parent:'t2',state:'live',status:'working',name:'shell worker'}];
    toggleActivity();
    let activity=flat(view.render(cx));
    const subIds = rows => rows.filter(n=>n?.attrs?.id?.startsWith('sub-')).map(n=>n.attrs.id);
    assert.deepEqual(subIds(activity),['sub-kid','sub-grand','sub-rest','sub-finished','sub-from-shell']);
    assert(activity.indexOf(byId(activity,'activity-agent-t1')) < activity.indexOf(byId(activity,'sub-kid')));
    byId(activity,'sub-kid').attrs.on_click({},cx);
    assert.equal(fired('terminal.peek').at(-1)[1].terminal,'kid');
    byId(activity,'fold-activity-agent-t1').attrs.on_click({},cx);
    activity=flat(view.render(cx));
    assert.deepEqual(subIds(activity),['sub-from-shell']);
    assert(flat(byId(activity,'fold-activity-agent-t1')).includes('4'));
    assert.equal(fired('pane.focus').length,visits);
    byId(activity,'fold-activity-agent-t1').attrs.on_click({},cx);
    assert(byId(flat(view.render(cx)),'sub-grand'));
    ui.terms = beforeActivity;
    assert(view.snapshot.activity.find(g=>g.label==='Priority').items.some(i=>i.entry?.a.address==='t4'));
    byId(activity,'activity-agent-t4').attrs.on_click({modifiers:{alt:true}},cx);
    assert(state.get(KEY).unread.t4);
    byId(activity,'activity-agent-t4').attrs.on_click({},cx);
    assert(!state.get(KEY).unread.t4);
    toggleActivity();
  }
  byId(nodes,'pin-t1').attrs.on_click({},cx);
  assert.deepEqual(fired('terminal.pin').at(-1)[1],{terminal:'t1',pinned:true});
  ui.list = fullList(); ui.list[2].pinned = true;
  nodes = flat(view.render(cx));
  assert(nodes.includes('Pinned'),'pinned agents get their own group');
  assert(nodes.includes('· Right agent'),'a pinned agent in a shared session keeps its own title');
  assert.equal(fired('order').at(-1)[1][0],'t4','pinned first in agent.next');
  ui.list = fullList();
  // The counts jump to the next one in that state, even folded away.
  const c0 = state.get('codexy-projects'); c0.folded = { a:true, projects:true }; state.set('codexy-projects',c0);
  nodes = flat(view.render(cx));
  assert(!byId(nodes,'ag-t3'),'folded section hides rows');
  byId(nodes,'count-blocked').attrs.on_click({},cx);
  assert.equal(fired('pane.focus').at(-1)[1].pane,'p3');
  assert(!state.get('codexy-projects').folded.a&&!state.get('codexy-projects').folded.projects,'jumping unfolds the way there');
  // Priority sorting through its menu.
  ui.inputProps = {mode:'sort',overlay:'sort'};
  const sortMenu = screen();
  const sortNodes = flat(sortMenu.render(cx));
  assert(sortNodes.includes('Priority'));
  byId(sortNodes,'sort-priority').attrs.on_click({},cx);
  assert.equal(state.get('codexy-projects').sort,'priority');
  ui.inputProps = {};
  const family = ui.terms; ui.terms = [];
  view.render(cx);
  assert.deepEqual(fired('order').at(-1)[1],['t3','t4','t1'],'priority: the session with a blocked agent comes first, its agents by urgency');
  ui.terms = family;
  view.render(cx);
  assert.equal(fired('order').at(-1)[1].length,3);
  const c1 = state.get('codexy-projects'); c1.sort = 'manual'; state.set('codexy-projects',c1);
});

test('A checkout folds its worktrees and aggregates their counts', () => {
  const { ui, cx, state, sp, ps, agentOf, fullList, flat, byId, view } = workspace();
  ui.list = fullList();
  ui.terms = [{address:'kid',parent:'t1',state:'live',status:'working',name:'review-worker',program:ps[0].program},{address:'grand',parent:'kid',state:'live',status:'error',name:'helper',program:ps[2].program}];
  sp.push({id:'wt',name:'Linked',machine:null,folder:'/wt',active:false,tabs:[{id:'wt-tab',named:false,index:1,active:false,status:'done'}]});
  ps.push({tab:'wt-tab',terminal:'t9',pane:'p9',cwd:'/wt',title:'wt agent',program:ps[0].program});
  ui.list = [...fullList(), agentOf('t9','p9','wt-tab','done','wt agent',ps[0].program,{space:'wt'})];
  view.shown.add('wt');
  view.git[JSON.stringify([null,'/wt'])] = {name:'repo',branch:'wt',ahead:0,behind:0,repo:JSON.stringify([null,'/repo/.git']),linked:true};
  let nodes = flat(view.render(cx));
  assert(byId(nodes,'project-wt'),'worktree shown under its open checkout');
  const c2 = state.get('codexy-projects'); c2.folded = { a:true }; state.set('codexy-projects',c2);
  nodes = flat(view.render(cx));
  assert(!byId(nodes,'project-wt'),'worktree folds away with its checkout');
  assert(nodes.includes('4'),'the checkout counts its worktree\'s agents');
  const c3 = state.get('codexy-projects'); c3.folded = {}; state.set('codexy-projects',c3);
  sp.pop();ps.pop();ui.list = fullList();
});

test('Reorder and file projects, sections and sessions', () => {
  const { ui, cx, calls, state, sp, ps, fullList, addProject, screen, flat, byId, fired, view, workspaceMenu } = workspace();
  ui.list = fullList();
  ui.terms = [{address:'kid',parent:'t1',state:'live',status:'working',name:'review-worker',program:ps[0].program},{address:'grand',parent:'kid',state:'live',status:'error',name:'helper',program:ps[2].program}];
  view.render(cx);
  const upper = {local_position:{x:5,y:5},bounds:{x:0,y:0,width:300,height:30}}, lower = {local_position:{x:5,y:25},bounds:{x:0,y:0,width:300,height:30}};
  const release = nodes => byId(nodes,'project-list').attrs.on_mouse_up[1]({},cx);
  const press = (nodes, id) => byId(nodes,id).attrs.on_mouse_down[1]({},cx);
  state.set('codexy-projects',{...state.get('codexy-projects'),sections:[{id:'projects',name:'Projects'},{id:'work',name:'Work'}],membership:{b:'work'}});
  sp.push({id:'b',name:'Project B',machine:null,folder:'/repo-b',tabs:[]});
  view.shown.add('b');
  let dragNodes = flat(view.render(cx));
  press(dragNodes,'project-a');
  byId(dragNodes,'project-block:b').attrs.on_mouse_move(lower,cx);
  dragNodes = flat(view.render(cx));
  assert(byId(dragNodes,'project-block:b').items.some(n=>n?.attrs?.absolute!==undefined&&n.attrs.bottom===0),'the line says where it lands: under the target');
  release(dragNodes);
  assert(calls.some(c=>c[0]==='space.move' && c[1].id==='a' && c[1].index===2));
  assert.equal(state.get('codexy-projects').membership.a,'work','dropping across sections files it there');
  assert.deepEqual(state.get('codexy-projects').order.projects,['b','a']);
  state.set('codexy-projects',{...state.get('codexy-projects'),membership:{b:'work'},order:{}});
  dragNodes = flat(view.render(cx));
  press(dragNodes,'project-a');
  byId(dragNodes,'section-work').attrs.on_mouse_move(upper,cx);
  release(dragNodes);
  assert.equal(state.get('codexy-projects').membership.a,'work','dropping on a section header files it there');
  assert.deepEqual(state.get('codexy-projects').order.projects,['a','b'],'at the top of it');
  state.set('codexy-projects',{...state.get('codexy-projects'),membership:{b:'work'},order:{}});
  dragNodes = flat(view.render(cx));
  const moves = fired('space.move').length;
  press(dragNodes,'project-a');
  release(dragNodes);
  assert.equal(view.pointer.held,null);
  assert.equal(state.get('codexy-projects').membership.a,undefined,'pressed and released: nothing moves');
  assert.equal(fired('space.move').length,moves);
  press(dragNodes,'project-a');
  byId(dragNodes,'project-block:b').attrs.on_mouse_move(upper,cx);
  byId(dragNodes,'codexy-projects').attrs.on_hover(false,cx);
  assert.equal(view.pointer.held,null,'leaving the sidebar cancels a drag');
  assert.equal(view.pointer.drop,null);
  press(dragNodes,'project-a');
  byId(dragNodes,'project-block:b').attrs.on_mouse_move(upper,cx);
  byId(dragNodes,'project-block:a').attrs.on_mouse_move(upper,cx);
  assert.equal(view.pointer.drop,null,'back over itself: nowhere to go');
  byId(dragNodes,'codexy-projects').attrs.on_mouse_up[1]({},cx);
  assert.equal(view.pointer.held,null,'released outside the list: over');
  dragNodes = flat(view.render(cx));
  const selectedBefore = fired('space.select').length;
  byId(dragNodes,'project-b').attrs.on_click({},cx);
  assert(state.get(KEY).folded.b);
  byId(flat(view.render(cx)),'project-b').attrs.on_click({},cx);
  assert(!state.get(KEY).folded.b);
  assert.equal(fired('space.select').length,selectedBefore,'browsing another folder never changes the current session');
  state.set(KEY,{...state.get(KEY), membership:{}});
  dragNodes = flat(view.render(cx));
  press(dragNodes,'project-a');
  byId(dragNodes,'project-block:b').attrs.on_mouse_move(lower,cx);
  release(dragNodes);
  dragNodes = flat(view.render(cx));
  assert(dragNodes.indexOf(byId(dragNodes,'project-b')) < dragNodes.indexOf(byId(dragNodes,'project-a')), 'same section drag persists without waiting for native space order');
  {
    const origin={x:70,y:190};
    byId(dragNodes,'project-b').attrs.on_mouse_down[1]({position:origin},cx);
    dragNodes = flat(view.render(cx));
    const move=byId(dragNodes,'project-block:a').attrs.on_mouse_move;
    const e={pressed_button:'left',position:{x:71,y:192},local_position:{x:61,y:22},bounds:{height:480,width:270}};
    move(e,cx);
    assert.equal(view.pointer.drop,null,'a small wobble is not a drag');
    e.position.y+=30;
    move(e,cx);
    assert(view.pointer.drop.after,'lower half of the heading means after, even when the folder is tall');
    const follow=byId(dragNodes,'codexy-projects').attrs.on_window_mouse_move;
    follow({...e,local_position:{x:71,y:222}},cx);
    assert(flat(byId(flat(view.render(cx)),'drag-label')).includes('Project B'));
    follow({...e,position:{x:160,y:53}},cx);
    assert.equal(view.pointer.drop,null,'a previous target cannot receive a drop in empty space');
    release(dragNodes);
    byId(dragNodes,'project-b').attrs.on_click({},cx);
    assert(!state.get(KEY).folded.b,'a drag never doubles as a click');
  }
  // Sections move as a block, the line at the edge the pointer is nearer.
  press(dragNodes,'section-work');
  byId(dragNodes,'section-block-projects').attrs.on_mouse_move(upper,cx);
  dragNodes = flat(view.render(cx));
  assert(byId(dragNodes,'section-block-projects').items.some(n=>n?.attrs?.absolute!==undefined&&n.attrs.top===0));
  release(dragNodes);
  assert.deepEqual(state.get('codexy-projects').sections.map(s=>s.id),['work','projects'],'a section moves above another');
  dragNodes = flat(view.render(cx));
  press(dragNodes,'section-work');
  byId(dragNodes,'section-block-work').attrs.on_mouse_move(lower,cx);
  assert.equal(view.pointer.drop,null,'a section over itself goes nowhere');
  byId(dragNodes,'section-block-projects').attrs.on_mouse_move(lower,cx);
  release(dragNodes);
  assert.deepEqual(state.get('codexy-projects').sections.map(s=>s.id),['projects','work'],'and below it');
  // A session moves within its project. tab.move only reorders: another project doesn't take it.
  state.set('codexy-projects',{...state.get('codexy-projects'),membership:{b:'work'},order:{}});
  dragNodes = flat(view.render(cx));
  press(dragNodes,'ag-t1');
  byId(dragNodes,'session-block-split').attrs.on_mouse_move(lower,cx);
  release(dragNodes);
  assert.deepEqual(fired('tab.move').at(-1)[1],{id:'tab',index:3},'a lone agent\'s row is its session');
  dragNodes = flat(view.render(cx));
  press(dragNodes,'session-split');
  byId(dragNodes,'session-block-tab').attrs.on_mouse_move(upper,cx);
  release(dragNodes);
  assert.deepEqual(fired('tab.move').at(-1)[1],{id:'split',index:1},'so does the row over several agents');
  const tabMoves = fired('tab.move').length;
  dragNodes = flat(view.render(cx));
  press(dragNodes,'ag-t3');
  byId(dragNodes,'session-block-tab').attrs.on_mouse_move(upper,cx);
  release(dragNodes);
  assert.equal(fired('tab.move').length,tabMoves,'one agent of several isn\'t a session');
  sp.push({id:'c',name:'Project C',machine:null,folder:'/repo-c',tabs:[{id:'ctab',named:false,index:1,active:false,status:null,changed_at:Date.now()}]});
  view.shown.add('c');
  dragNodes = flat(view.render(cx));
  press(dragNodes,'session-ctab');
  byId(dragNodes,'session-block-tab').attrs.on_mouse_move(upper,cx);
  assert.equal(view.pointer.drop,null,'a live session stays in its project');
  release(dragNodes);
  sp.pop();
  // Or straight into a section, out of any project: the row moves, the tab stays in its space.
  state.set('codexy-projects',{...state.get('codexy-projects'),membership:{b:'work'},order:{}});
  dragNodes = flat(view.render(cx));
  const tabMovesBefore = fired('tab.move').length;
  press(dragNodes,'ag-t1');
  byId(dragNodes,'section-work').attrs.on_mouse_move(upper,cx);
  assert.equal(view.pointer.drop.key,'head:work','the heading lights up');
  release(dragNodes);
  assert.equal(state.get('codexy-projects').filedTabs.tab,'work','dropped on a section, a session sits there');
  assert.equal(fired('tab.move').length,tabMovesBefore,'its tab doesn\'t move');
  dragNodes = flat(view.render(cx));
  assert(byId(flat(byId(dragNodes,'section-block-work')),'ag-t1'),'its row is under the section');
  assert(!byId(flat(byId(dragNodes,'project-block:a')),'ag-t1'),'and out of its project');
  byId(dragNodes,'ag-t1').attrs.on_click({},cx);
  assert.equal(fired('pane.focus').at(-1)[1].pane,'p1','a click still goes to it');
  const foldedNow = state.get('codexy-projects');foldedNow.folded = {work:true};state.set('codexy-projects',foldedNow);
  const kin = ui.terms; ui.terms = [];
  dragNodes = flat(view.render(cx));
  assert(!byId(dragNodes,'ag-t1'),'it folds with its section');
  byId(dragNodes,'count-working').attrs.on_click({},cx);
  assert.equal(state.get('codexy-projects').folded.work,false,'and a jump to it unfolds that section');
  ui.terms = kin;
  dragNodes = flat(view.render(cx));
  // Sessions in a section reorder without moving their tabs. Each keeps its own row kind.
  press(dragNodes,'session-shell');
  byId(dragNodes,'session-block-tab').attrs.on_mouse_move(lower,cx);
  release(dragNodes);
  assert.equal(state.get('codexy-projects').filedTabs.shell,'work','dropped beside one, it joins it');
  dragNodes = flat(view.render(cx));
  const inWork = () => byId(dragNodes,'section-block-work').items.slice(1).map(n=>n.attrs.id);
  assert.deepEqual(inWork(),['session-block-tab','session-block-shell','project-block:b']);
  press(dragNodes,'session-shell');
  byId(dragNodes,'session-block-tab').attrs.on_mouse_move(upper,cx);
  release(dragNodes);
  assert.equal(fired('tab.move').length,tabMovesBefore,'reordering here is this tree\'s own');
  dragNodes = flat(view.render(cx));
  assert.deepEqual(inWork(),['session-block-shell','session-block-tab','project-block:b']);
  // Not under another project, and back under its own.
  press(dragNodes,'ag-t1');
  byId(dragNodes,'project-block:b').attrs.on_mouse_move(lower,cx);
  release(dragNodes);
  dragNodes = flat(view.render(cx));
  assert.deepEqual(inWork(),['session-block-shell','project-block:b','session-block-tab'],'beside another project, never inside');
  press(dragNodes,'ag-t1');
  byId(dragNodes,'project-block:a').attrs.on_mouse_move({...upper,local_position:{y:16}},cx);
  release(dragNodes);
  assert.equal(state.get('codexy-projects').filedTabs.tab,undefined,'its own project takes it back');
  dragNodes = flat(view.render(cx));
  assert(byId(flat(byId(dragNodes,'project-block:a')),'ag-t1'));
  press(dragNodes,'session-shell');
  byId(dragNodes,'session-block-split').attrs.on_mouse_move(upper,cx);
  assert.equal(view.pointer.drop,null,'filed, it has no place among its project\'s rows but the project itself');
  byId(dragNodes,'codexy-projects').attrs.on_mouse_up[1]({},cx);
  // Priority: a section still takes it, but the order there isn't the pointer's.
  state.set('codexy-projects',{...state.get('codexy-projects'),sort:'priority'});
  dragNodes = flat(view.render(cx));
  press(dragNodes,'ag-t1');
  byId(dragNodes,'session-block-shell').attrs.on_mouse_move(upper,cx);
  assert(view.pointer.drop,'a visible section row is a valid drop target in either sort mode');
  byId(dragNodes,'section-work').attrs.on_mouse_move(upper,cx);
  release(dragNodes);
  assert.equal(state.get('codexy-projects').filedTabs.tab,'work','the heading still takes it');
  // The section gone, they go home.
  ui.inputProps = {mode:'section-menu',section:'work',name:'Work',overlay:'sm'};
  const withFiled = screen();
  byId(flat(withFiled.render(cx)),'remove-section').attrs.on_click({},cx);
  ui.inputProps = {};
  dragNodes = flat(view.render(cx));
  assert(byId(flat(byId(dragNodes,'project-block:a')),'ag-t1'),'its section removed, it\'s back in its project');
  state.set('codexy-projects',{...state.get('codexy-projects'),sort:'manual',sections:[{id:'projects',name:'Projects'},{id:'work',name:'Work'}],membership:{b:'work'},filedTabs:{},order:{}});

  // Manual reordering overrides rank. A transfer between sections preserves ranking.
  state.set('codexy-projects',{...state.get('codexy-projects'),sort:'priority'});
  dragNodes = flat(view.render(cx));
  press(dragNodes,'session-split');
  byId(dragNodes,'session-block-tab').attrs.on_mouse_move(upper,cx);
  release(dragNodes);
  assert.equal(state.get(KEY).sort,'manual','explicit reordering switches from rank to manual');
  state.set(KEY,{...state.get(KEY),sort:'priority'});
  dragNodes = flat(view.render(cx));
  press(dragNodes,'project-a');
  byId(dragNodes,'project-block:b').attrs.on_mouse_move(upper,cx);
  release(dragNodes);
  assert.equal(state.get('codexy-projects').membership.a,'work','but a project still changes section');
  assert.equal(state.get('codexy-projects').order.projects,undefined,'without an order of its own');
  press(dragNodes,'section-work');
  byId(dragNodes,'section-block-projects').attrs.on_mouse_move(upper,cx);
  release(dragNodes);
  assert.deepEqual(state.get('codexy-projects').sections.map(s=>s.id),['work','projects'],'sections aren\'t ranked');
  state.set('codexy-projects',{...state.get('codexy-projects'),sort:'manual',membership:{},sections:[{id:'projects',name:'Projects'},{id:'work',name:'Work'}]});
  sp.pop();
  // Any section can be removed while another is left.
  ui.inputProps = {mode:'section-menu',section:'projects',name:'Projects',overlay:'sm'};
  let sectionMenu = screen();
  let sectionItems = flat(sectionMenu.render(cx));
  assert(sectionItems.includes('Its projects go to Work.'),'it says where they go');
  byId(sectionItems,'remove-section').attrs.on_click({},cx);
  assert.deepEqual(state.get('codexy-projects').sections.map(s=>s.id),['work'],'Projects can go');
  ui.inputProps = {mode:'section-menu',section:'work',name:'Work',overlay:'sm'};
  sectionMenu = screen();
  sectionItems = flat(sectionMenu.render(cx));
  assert(!byId(sectionItems,'remove-section'),'the last section can\'t');
  assert(sectionItems.some(n=>typeof n==='string'&&n.startsWith('The last section stays')),'and says why');
  ui.inputProps = {};
  dragNodes = flat(view.render(cx));
  assert(byId(dragNodes,'section-work')&&byId(dragNodes,'project-a'),'with Projects gone, its projects show in the section left');
  byId(workspaceMenu(),'global-add-project').attrs.on_click({},cx);
  assert(fired('codexy-projects.add-project').length);
  addProject(homeSection(state.get(KEY)), view.sessions.index);
  assert.equal(fired('overlay').at(-1)[1].props.section,'work','and new ones go there');
  state.set('codexy-projects',{...state.get('codexy-projects'),sections:[{id:'projects',name:'Projects'},{id:'work',name:'Work'}]});

  // Menus: project menu with keyboard; section dialog validates its name.
  ui.inputProps = {mode:'project-menu',project:'a',overlay:'menu'};
  const popup = screen();
  let menu = popup.render(cx);
  assert(flat(menu).includes('Close project'));
  assert(!flat(menu).includes('New worktree'),'worktree items wait for git');
  popup.checkout = 'linked';
  menu = popup.render(cx);
  assert(flat(menu).includes('New worktree')&&flat(menu).includes('Remove worktree'),'worktree items are in the project menu itself');
  menu.attrs.on_key_down({key:'down'},cx);
  assert.equal(popup.menuAt,1);
  menu.attrs.on_key_down({key:'enter'},cx);
  assert(calls.some(c=>c[0]==='space.rename' && c[1].id==='a'));
  ui.inputProps = {mode:'section',overlay:'dlg'};
  const dialog = screen();
  ui.inputValue = '   ';dialog.submitSection();
  assert.equal(state.get('codexy-projects').sections.length,2,'a blank name saves nothing');
  ui.inputValue = '新分组';dialog.submitSection();
  assert.equal(state.get('codexy-projects').sections.at(-1).name,'新分组');
  assert(fired('close').some(c=>c[1]==='dlg'));
  const addedSection = state.get('codexy-projects').sections.at(-1).id;

  // A new project takes its section when the space shows up.
  ui.inputProps = {};
  state.set('codexy-projects',{...state.get('codexy-projects'),adding:{'/new':addedSection}});
  view.render(cx);
  assert.equal(state.get('codexy-projects').adding['/new'],addedSection,'waits while the space is not there');
  sp.push({id:'n',name:'New',machine:null,folder:'/new',tabs:[]});
  view.render(cx);
  assert.equal(state.get('codexy-projects').membership.n,addedSection);
  assert.equal(state.get('codexy-projects').adding['/new'],undefined);
  sp.pop();
});

test('A section mixes projects, live tabs and saved conversations in one drag order', () => {
  const { ui, cx, state, sp, fullList, screen, flat, byId, fired } = workspace();
  ui.list = fullList();
  sp.push({id:'b',name:'Project B',folder:'/b',tabs:[]});
  const a = 'project-block:a', b = 'project-block:b', closed = 'project-block:/saved';
  const tab = 'session-block-tab', note = 'history-note';
  const order = {projects:['b','a','/saved'], sessions:['note','tab']};
  state.set(KEY,{...state.get(KEY), order, filedTabs:{tab:'projects'}, filed:{note:'projects'},
    picks:{projects:{'/saved':true},sessions:{note:true}}});
  let side = screen();
  side.sessions.setIndex({projects:[{folder:'/saved',name:'Saved'}],running:{},links:{},
    sessions:[{id:'note',kind:'codex',title:'Notes',cwd:'/saved',project:'/saved',at:10}]});
  const draw = () => flat(side.render(cx));
  const rows = () => byId(draw(),'section-block-projects').items.slice(1).map(n=>n.attrs.id);
  const drag = (from,to,y,height=30) => {
    const nodes = draw();
    byId(nodes,from).attrs.on_left_down[1]({position:{x:10,y:300}},cx);
    const event = {position:{x:30,y:100+y},local_position:{x:30,y},bounds:{height,width:300},pressed_button:'left'};
    byId(nodes,to).attrs.on_mouse_move(event,cx);
    const target = byId(draw(),to);
    byId(nodes,'project-list').attrs.on_mouse_up[1]({},cx);
    return target;
  };
  assert.deepEqual(rows(),[b,a,closed,note,tab],'keep both existing orders before the first drag');
  const top = drag('ag-t1',a,4,180);
  assert.deepEqual(rows(),[b,tab,a,closed,note],'a session can sit above its own project');
  assert(top.items.some(n=>n.attrs?.absolute!==undefined && n.attrs.top===0));
  assert.deepEqual(fired('order').at(-1)[1],['t1','t3','t4'],'agent.next follows the section');
  const bottom = drag(note,a,28,180);
  assert.deepEqual(rows(),[b,tab,a,note,closed],'a drop below the header clears all its children');
  assert(bottom.items.some(n=>n.attrs?.bottom===0));
  assert.equal(fired('space.move').length,0);
  drag('project-a',tab,4);
  assert.deepEqual(rows(),[b,a,tab,note,closed]);
  assert.equal(fired('space.move').length,0,'crossing only a session leaves native spaces alone');
  assert.deepEqual(fired('order').at(-1)[1],['t3','t4','t1']);
  drag('closed:/saved',note,4);
  assert.deepEqual(rows(),[b,a,tab,closed,note]);
  drag('project-b',note,26);
  assert.deepEqual(rows(),[a,tab,closed,note,b]);
  assert.deepEqual(fired('space.move').at(-1)[1],{id:'b',index:2},'only open projects count as native neighbors');
  side = screen();
  assert.deepEqual(rows(),[a,tab,closed,note,b],'a new sidebar reads the same order');
  drag('ag-t1','section-projects',10);
  assert.deepEqual(rows(),[tab,a,closed,note,b],'the section heading means first, before projects too');
  drag('ag-t1',a,16,180);
  assert.deepEqual(rows(),[a,closed,note,b],'the center puts the session back inside its own project');
  assert(byId(flat(byId(draw(),a)),'ag-t1'));
  assert.equal(fired('tab.move').length,0);
  assert.equal(fired('overlay').length,0);
  state.set(KEY,{...state.get(KEY),sort:'priority',folded:{a:true}});
  drag(note,a,4);
  assert.equal(state.get(KEY).sort,'manual','placing a saved row beside a project overrides Priority');
  assert.deepEqual(rows().slice(0,2),[note,a]);
  assert(!byId(draw(),'ag-t1'),'moving beside a folded project leaves it folded');
});

test('Show more fills a short recent page to five before doubling; folding resets it', () => {
  const { cx, state, view, flat, byId } = workspace();
  const folder = '/saved', now = Date.now();
  const sessions = Array.from({length:16}, (_,i)=>({id:'s'+i,kind:'codex',title:'Note '+i,cwd:folder,project:folder}));
  state.set(KEY,{...state.get(KEY),opened:{'closed:/saved':true},historyPins:{s15:true},
    picks:{projects:{[folder]:true},sessions:Object.fromEntries(sessions.map(s=>[s.id,true]))}});
  view.sessions.setIndex({projects:[{folder,name:'Saved'}],sessions,running:{},links:{}});
  const draw = () => flat(view.render(cx));
  const click = id => byId(draw(),id).attrs.on_click({},cx);
  const count = () => draw().filter(n=>n?.attrs?.id?.startsWith('history-s')).length;
  for (const [recent, pages] of [[0,[5,10,16]], [2,[5,10,16]], [4,[5,10,16]], [5,[10,16]], [7,[14,16]]]) {
    sessions.forEach((s,i)=>{s.at = i<recent ? now-i : 100-i;});
    assert.equal(count(),recent);
    assert(!byId(draw(),'history-s15'),'old project pins do not extend the recent page');
    let shown = recent;
    for (const next of pages) {
      const rest = sessions.length-shown;
      const label = next < sessions.length ? `Show ${next-shown} more of ${rest}` : `Show ${rest} more`;
      assert(flat(byId(draw(),'more-closed:/saved')).includes(label),label);
      click('more-closed:/saved');
      shown = next;
      assert.equal(count(),shown);
    }
    assert(!byId(draw(),'more-closed:/saved'));
    click('closed:/saved');
    click('closed:/saved');
    assert.equal(count(),recent);
  }
  view.archiveProject(folder,true);
  click('section-archived');
  assert.equal(count(),5,'archived projects keep their original page size');
  assert(byId(draw(),'history-s15'),'archived projects still show pins first');
});

test('A saved row dropped below a full page of section history stays visible', () => {
  const { cx, state, screen, flat, byId } = workspace();
  const sessions = Array.from({length:7}, (_,i)=>({id:'s'+i,kind:'codex',title:'Note '+i,at:10-i,cwd:'/repo'}));
  const keys = sessions.slice(0,6).map(s=>'session:'+s.id);
  state.set(KEY,{...state.get(KEY),order:{projects:[...keys,'a','session:s6']},
    picks:{projects:{},sessions:Object.fromEntries(sessions.map(s=>[s.id,true]))}});
  const side = screen();
  side.sessions.setIndex({projects:[],sessions,running:{},links:{}});
  const rows = () => byId(flat(side.render(cx)),'section-block-projects').items.slice(1).map(n=>n.attrs.id);
  const nodes = flat(side.render(cx));
  assert.deepEqual(rows().slice(-2),['project-block:a','more-loose:projects']);
  byId(nodes,'history-s0').attrs.on_left_down[1]({},cx);
  byId(nodes,'project-block:a').attrs.on_mouse_move({local_position:{y:28},bounds:{height:180}},cx);
  byId(nodes,'project-list').attrs.on_mouse_up[1]({},cx);
  assert.deepEqual(rows().slice(-3),['project-block:a','history-s0','more-loose:projects']);
});

test('Compact rail, commands and sidebar width', () => {
  const { ui, cx, state, ps, fullList, screen, flat, byId, presence, fired, view } = workspace();
  ui.list = fullList();
  ui.terms = [{address:'kid',parent:'t1',state:'live',status:'working',name:'review-worker',program:ps[0].program},{address:'grand',parent:'kid',state:'live',status:'error',name:'helper',program:ps[2].program}];
  let nodes;
  view.render(cx);
  ui.width=138;state.set('sidebar.width',319);
  nodes = flat(view.render(cx));
  assert(flat(byId(nodes,'rail-section-projects')).includes('Projects'));
  assert(flat(byId(nodes,'space-a')).includes('Project A'));
  assert(flat(byId(nodes,'space-a')).some(n=>n?.kind==='mods/workspace-chrome/folder.svg'));
  assert(flat(byId(nodes,'rail-t1')).some(n=>n?.kind==='icons/codex.svg'));
  assert(flat(byId(nodes,'rail-t3')).some(n=>n?.kind==='icons/pi.svg'));
  assert(byId(nodes,'rail-t4'),'idle agents in split panes are still reachable');
  assert.equal(presence(byId(nodes,'rail-t4')), 'Open in Herdr');
  assert(!byId(nodes,'rail-t2'),'a bare shell is not an agent');
  assert.match(byId(nodes,'rail-t3').attrs.tooltip,/Projects · Project A · Pi · Left agent/);
  const addedSection = 'second';
  const initial = state.get(KEY) ?? {sections:[{id:'projects',name:'Projects'}]};
  state.set(KEY,{...initial,sections:[...initial.sections,{id:addedSection,name:'新分组'}]});
  const beforeRail=structuredClone(state.get(KEY));
  byId(nodes,'rail-section-projects').attrs.on_click({},cx);
  assert(!byId(flat(view.render(cx)),'rail-t3'));
  byId(nodes,'rail-section-projects').attrs.on_click({},cx);
  assert.deepEqual(state.get(KEY),beforeRail,'compact folds never change the project tree');
  state.set(KEY,{...beforeRail,filedTabs:{split:addedSection}});
  const filedRail=flat(view.render(cx));
  assert.match(byId(filedRail,'rail-t3').attrs.tooltip,/新分组 · Project A · Pi/);
  assert.equal(filedRail.filter(n=>n?.attrs?.id==='rail-t3').length,1);
  state.set(KEY,beforeRail);
  const beforeBrowse = fired('space.select').length;
  byId(nodes,'space-a').attrs.on_click({},cx);
  assert.equal(fired('space.select').length,beforeBrowse);
  byId(nodes,'rail-t3').attrs.on_click({},cx);
  assert.equal(fired('pane.focus').at(-1)[1].pane,'p3');
  assert(byId(nodes,'rail-search') && byId(nodes,'rail-activity'),'rail keeps search and Activity');
  ui.inputProps = {mode:'brand'};
  const brand = screen();
  const brandNodes = () => flat(brand.render(cx));
  const anchor = id => {
    const button = byId(brandNodes(),id);
    assert(button, 'persistent control ' + id);
    return [button.attrs.left,button.attrs.top,button.attrs.size];
  };
  ui.width = 319;
  const wideBrand = ['sidebar-toggle','herdr-icon'].map(anchor);
  assert.deepEqual(wideBrand,[[80,5,32],[6,49,32]]);
  assert(byId(brandNodes(),'go-back') && byId(brandNodes(),'go-forward'));
  assert(!byId(brandNodes(),'go-back').attrs.on_click,'empty history cannot navigate');
  assert(brandNodes().some(n=>n?.kind==='frame/welcome/herdr.png'));
  byId(brandNodes(),'sidebar-toggle').attrs.on_click({},cx);
  assert.deepEqual(fired('layout.resize').at(-1)[1],{id:'sidebar',px:138});
  ui.width = 138;
  assert(brandNodes().includes('Herdr'));
  assert.deepEqual(['sidebar-toggle','herdr-icon'].map(anchor),wideBrand,'both click targets stay in place');
  byId(brandNodes(),'sidebar-toggle').attrs.on_click({},cx);
  assert.deepEqual(fired('layout.resize').at(-1)[1],{id:'sidebar',px:319},'the rail restores the previous width');
  ui.inputProps = {};
  assert.deepEqual(fired('order').at(-1)[1].length,3,'agent order is still set on the rail');
});

test('Pane and page navigation', () => {
  const { ui, env, cx, ps, projects, screen, flat, byId } = workspace();
  let current = 'p1', desk = 'work-body';
  const shell = {...env,focused:()=>({pane:current}),layout:()=>({children:[{id:'sidebar',size:{px:288}},{id:'work',children:[{id:'desk',active:desk}]}]}),
    run:(name,args)=>{ if(name==='layout.select')desk=args.child; if(name==='pane.focus')current=args.pane; }};
  const Panel = projects('main.js',shell);
  ui.inputProps={mode:'brand'};
  const bar = screen(Panel);
  const nav = id=>byId(flat(bar.render(cx)),id).attrs.on_click;
  assert(!nav('go-back'));
  current='p3';bar.render(cx);bar.render(cx);
  current='p4';bar.render(cx);
  desk='home';bar.render(cx);
  desk='pr-inbox';nav('go-back')();assert.equal(desk,'home');
  nav('go-back')();assert.equal(desk,'work-body');assert.equal(current,'p4');
  nav('go-back')();assert.equal(current,'p3','split panes are separate visits');
  nav('go-forward')();assert.equal(current,'p4');
  current='p2';assert(!nav('go-forward'),'a new visit replaces forward history');
  const closed=ps.splice(2,2);nav('go-back')();assert.equal(current,'p1','closed panes are skipped');
  assert(!nav('go-back'));ps.push(...closed);ui.inputProps={};
});

test('PR Inbox filters, thread links, descriptions, changes and review discussions', async () => {
  const { ui, env, cx, projects, screen, flat, byId, fired } = workspace();
  const session='aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa', url='https://github.com/demo/atlas/pull/4';
  const pr = {url,author:'demo',id:'PR_4',repo:'demo/atlas',number:4,title:'Improve build',head:'12345678',ci:'Failed',discussion:1,
    state:'OPEN',mine:true,session,created:'2026-12-11',reviewers:{sam:'APPROVED'},labels:[],checks:[{name:'test',state:'FAILURE'}],messages:[
      {author:'sam',at:'2026-12-10T11:00:00Z',url:url+'#discussion_r1',path:'src/reader.js',state:'RESOLVED',
        body:[{title:'Paths',open:true,children:['Review text']}]}
    ],
    additions:3,deletions:2,files:1,body:['<h2>Description</h2><p>Summary text</p>',
      {title:'Paths',open:false,children:['file.txt',{title:'Inner',open:false,children:['Nested text']}]},'Footer'],branch:'fix',base:'main'};
  const data={viewer:'demo',warnings:[],rows:[pr,{...pr,id:'PR_2',url:url+'2',number:2,ci:'Passed',title:'Other PR',conflict:true,session:null}]};
  const Inbox=projects('main.js',{...env,props:()=>({mode:'pr-inbox',links:{[url]:session}}),layout:()=>({children:[{id:'work',children:[{id:'desk',active:'pr-inbox'}]}]}),exec:async (_,args)=>{
    const [op]=args.slice(2);
    return {code:0,stdout:JSON.stringify(op==='detail'?pr:op==='changes'?{files:[{name:'index.py',patch:'+hello\n'.repeat(600)+'+last'}]}:data)};
  }});
  const page=screen(Inbox);
  const jobs=[], live={...cx,spawn:fn=>jobs.push(fn(live))};
  const draw=()=>flat(page.render(live));
  ui.inputValue='';
  page.refresh(live);
  while(jobs.length)await jobs.shift();
  assert(draw().includes('Authored by me') && draw().includes('Needs my review'));
  byId(draw(),'filter-pr-Checks').attrs.on_click({},live);
  assert(!draw().includes('Other PR'));
  byId(draw(),'pr-demo/atlas#4').attrs.on_click({},live);
  await jobs.shift();
  assert(draw().includes('test') && draw().includes('Reviewers'));
  assert(draw().includes(pr.body[0]) && draw().includes('Paths') && draw().includes('Footer'));
  assert(!draw().includes('Description'),'no duplicate description heading');
  assert(draw().includes('Review text') && draw().includes('resolved'));
  const links=[], browser={open_url:u=>links.push(u)};
  const link=byId(draw(),'body-PR_4-0').attrs.on_link_click;
  link('file:///tmp/out',browser);link(url,browser);
  byId(draw(),'comment-PR_4-0-link').attrs.on_click({},browser);
  assert.deepEqual(links,[url,url+'#discussion_r1']);
  assert(!draw().includes('file.txt'));
  byId(draw(),'body-PR_4-1').attrs.on_click({},live);
  assert(draw().includes('file.txt') && !draw().includes('Nested text'));
  byId(draw(),'body-PR_4-1-1').attrs.on_click({},live);
  assert(draw().includes('Nested text') && draw().includes('Review text'));
  byId(draw(),'comment-PR_4-0-0').attrs.on_click({},live);
  assert(draw().includes('Nested text') && !draw().includes('Review text'));
  const before=fired('tab.new').length;
  byId(draw(),'thread-demo/atlas#4').attrs.on_click({},live);
  assert.equal(fired('codexy-projects.pr-thread-'+pr.session).length,1);
  assert.equal(fired('tab.new').length,before);
  byId(draw(),'pr-Changes').attrs.on_click({},live);
  await jobs.shift();
  byId(draw(),'file-0').attrs.on_click({},live);
  assert(draw().includes('+hello') && !draw().includes('+last'));
  byId(draw(),'more-lines-0').attrs.on_click({},live);
  assert(draw().includes('+last'));
  byId(draw(),'pr-back').attrs.on_click({},live);
  assert(!draw().includes('Other PR'),'back keeps the check filter');
  byId(draw(),'filter-pr-Conflicts').attrs.on_click({},live);
  assert(draw().includes('Other PR') && !draw().includes('Improve build'));
  page.choose('Needs my review',live);
  assert(!draw().includes('Other PR'));
  ui.inputValue='Improve';
  assert(draw().includes('Improve build'),'search looks across the account');
  ui.inputValue='';
});

test('Completion time survives reading and restart', () => {
  const { store, view } = workspace();
  view.changed.t1 = {s:'working',at:5};
  view.track([{address:'t1',status:'working'}],99);
  assert.equal(view.since({address:'t1'}),5);
  view.track([{address:'t1',status:'idle'}],99);
  assert.equal(view.since({address:'t1'}),99);
  view.changed.t1 = {s:'idle',at:7};
  view.track([{address:'t1',status:'done'}],99);
  assert.equal(view.since({address:'t1'}),7,'done and idle count as one');
  assert(JSON.parse(store.get('changed')).t1,'timers survive a restart');
});

test('Git worktrees and ahead/behind counts use only refs', async () => {
  const { ui, cx, screen } = workspace();
  const seen = [];
  const answers = {
    'rev-parse --show-toplevel':{code:0,stdout:'/work/app\n',stderr:''},
    'rev-parse --path-format=absolute --git-common-dir':{code:0,stdout:'/work/app/.git\n',stderr:''},
    'symbolic-ref -q --short HEAD':{code:0,stdout:'main\n',stderr:''},
    'rev-list --left-right --count HEAD...@{upstream}':{code:0,stdout:'2\t5\n',stderr:''},
  };
  ui.execStub = async (cmd,args) => { seen.push(args.join(' '));return answers[args.join(' ')] ?? {code:1,stdout:'',stderr:'unexpected'}; };
  const key = JSON.stringify([null,'/work/app']), git = screen();
  await git.check(key,cx);
  assert.deepEqual(git.git[key],{name:'app',branch:'main',ahead:2,behind:5,repo:JSON.stringify([null,'/work/app/.git']),linked:false});
  assert(!seen.some(a=>/\bstatus\b/.test(a)),'never git status');
  // A worktree names its main repo.
  answers['rev-parse --show-toplevel'] = {code:0,stdout:'/work/app/.worktrees/x\n',stderr:''};
  await git.check(key,cx);
  assert.equal(git.git[key].linked,true);
  assert.equal(git.git[key].name,'app');
  // Detached, or no upstream: no branch name, no counts, no failure.
  answers['symbolic-ref -q --short HEAD'] = {code:1,stdout:'',stderr:''};
  answers['rev-list --left-right --count HEAD...@{upstream}'] = {code:128,stdout:'',stderr:'fatal: no upstream configured'};
  await git.check(key,cx);
  assert.deepEqual([git.git[key].branch,git.git[key].ahead,git.git[key].behind],['(detached)',0,0]);
  // Not a repo is remembered; anything else is asked again.
  answers['rev-parse --show-toplevel'] = {code:128,stdout:'',stderr:'fatal: not a git repository (or any parent)'};
  await git.check(key,cx);
  assert.equal(git.git[key],null);
  assert(!git.unsure.has(key));
  answers['rev-parse --show-toplevel'] = {code:128,stdout:'',stderr:'fatal: detected dubious ownership'};
  await git.check(key,cx);
  assert(git.unsure.has(key));
});

test('Retry resume targets only the failed Codex session in the same focused shell', async () => {
  const { view, ui, cx, flat, byId, fired } = workspace();
  const id = '01234567-1234-4567-89ab-000000000002';
  const session = {kind:'codex',id,cwd:'/repo',title:'Second'};
  const index = {sessions:[{...session,id:id.slice(0,-1)+'1'},session],projects:[],sections:[],running:{}};
  view.sessions.index = index;
  const shell = {address:'t2',state:'live',keep:true,pid:12,created_ms:5,foreground:{name:'zsh',pid:12,cwd:'/repo'}};
  ui.terms = [shell];
  ui.focus = {terminal:'t2',pane:'p2'};
  const row = (line,wrapped=false) => ({wrapped,cells:[...line].map(text=>({text}))});
  const prompt = '➜  repo', command = 'codex --no-daemon resume '+id;
  const failed = [row(prompt+" cd -- '/repo' && codex --no-daemon res",true),row('ume '+id),
    row('Error: account/read failed: workspace routing discovery timed out (code -32603)'),row(prompt),row('')];
  ui.rows = failed;
  const sent = [];
  let live = shell, job;
  ui.execStub = async () => ({code:0,stdout:JSON.stringify(index)});
  ui.hcStub = async args => {
    if (args[0] === 'get') return {code:0,stdout:JSON.stringify(live)};
    sent.push(args);
    return {code:0};
  };
  const context = {...cx,spawn:fn=>{job=fn(context);}};
  const button = () => {
    view.checkResume(cx);
    return byId(flat(view.render(cx)),'retry-resume');
  };
  const click = () => button().attrs.on_click({},context);
  assert.ok(button());
  ui.width = 138;
  assert.ok(button(),'also available on the compact rail');
  ui.width = 360;
  const gitPrompt = prompt+' git:(main) ✗';
  const wrapped = [row(prompt+" cd -- '/repo' && codex --no-daemon resume 01",true),
    row(id.slice(2)),failed[2],row(gitPrompt)];
  ui.rows = wrapped;
  assert.ok(button(),'zsh adds the branch after the first command, with the ID split across rows');
  ui.rows = [...wrapped.slice(0,3),row(gitPrompt+' echo draft')];
  assert.ok(!button(),'a draft following the Git status is not part of the prompt');
  for (const rows of [[...failed,row('ls')], [...failed.slice(0,3),row(prompt+' unsent')],
    [row(prompt+' '+command+'; echo extra'),...failed.slice(2)], [row(prompt+' '+command),row('Goodbye'),row(prompt)]]) {
    ui.rows = rows;
    assert.ok(!button());
  }
  ui.rows = wrapped;
  click();
  ui.focus = {terminal:'t1'};
  await job;
  assert.ok(!button());
  ui.focus = {terminal:'t2'};
  live = {...shell,created_ms:7};
  click(); await job;
  live = shell;
  index.running[id] = [99];
  click(); await job;
  assert.equal(fired('pane.focus').length,0,'an external owner cannot be focused here');
  ui.terms.push({address:'t1',state:'live',pid:99,foreground:{name:'codex',pid:99,argv:['codex','resume',id]}});
  click(); await job;
  assert.deepEqual(fired('pane.focus'),[['pane.focus',{pane:'p1'}]],'switch to the existing owner instead of launching twice');
  ui.terms.pop();
  delete index.running[id];
  assert.deepEqual(sent,[]);
  const retry = button().attrs.on_click;
  retry({},context); retry({},context);
  await job;
  assert.deepEqual(sent,[['send','t2',command]]);
  ui.rows = [row(prompt+' '+command),...failed.slice(2)];
  assert.ok(button(),'another timeout allows another click');
  shell.foreground = {pid:13,name:'codex'};
  assert.ok(!button());
});
