import assert from 'node:assert/strict';
import { loadMod } from './herdr.mjs';
import { KEY } from '../mods/codexy-projects/profile.mjs';
import { managedId } from '../mods/codexy-projects/sessions/launch.mjs';
import { defaults, homeSection } from '../mods/codexy-projects/model.mjs';
const calls = [], state = new Map(), store = new Map();
let inputProps = {}, width = 360, list = [], terms = [], execStub = () => {}, hcStub = () => {}, pickStub = () => {};
let claudeExec = { code: 0, stdout: '[]', stderr: '' };
const colors = new Proxy({}, { get: () => '#aabbcc' });
const sp = [{ id:'a', name:'Project A', machine:null, folder:'/repo', active:true, tabs:[{id:'tab',named:false,index:1,active:true,status:'working'},{id:'shell',named:true,name:'Notes',index:2,active:false,status:null},{id:'split',named:false,index:3,active:false,status:'blocked'}] }];
const ps = [
  {tab:'tab',terminal:'t1',pane:'p1',cwd:'/repo',title:'Fix login',program:{name:'Codex',key:'codex',agent:true,icon:'icons/codex.svg'}},
  {tab:'shell',terminal:'t2',pane:'p2',cwd:'/repo',title:'/repo',program:{name:'zsh',key:'zsh',shell:true}},
  {tab:'split',terminal:'t3',pane:'p3',cwd:'/repo',title:'Left agent',program:{name:'Pi',key:'pi',agent:true,icon:'icons/pi.svg',tint:true}},
  {tab:'split',terminal:'t4',pane:'p4',cwd:'/repo',title:'Right agent',program:{name:'Codex',key:'codex',agent:true,icon:'icons/codex.svg'}},
];
const agentOf = (address, pane, tab, status, title, program, extra = {}) => ({ address, pane, tab, status, title, program, space:'a', space_name:'Project A', seq:1, pinned:false, focused:false, ...extra });
const fullList = () => [
  agentOf('t1','p1','tab','working','Fix login',ps[0].program,{focused:true}),
  agentOf('t3','p3','split','blocked','Left agent',ps[2].program),
  agentOf('t4','p4','split','idle','Right agent',ps[3].program),
];
function element(kind) {
  const data = { kind, items:[], attrs:{} };
  let proxy;
  proxy = new Proxy(data, { get(target, key) {
    if (key in target) return target[key];
    return (...args) => {
      if (key === 'when') { if (args[0]) args[1](proxy); }
      else if (key === 'child') data.items.push(args[0] instanceof env.View ? args[0].render(cx) : args[0]);
      else if (key === 'children') data.items.push(...args[0]);
      else {
        if (key === 'text_color') assert.match(args[0], /^#[\da-f]+$/i);
        if (key === 'on_mouse_down') data.attrs['on_' + args[0] + '_down'] = args;
        data.attrs[key] = args.length === 1 ? args[0] : args;
      }
      return proxy;
    };
  }});
  return proxy;
}
const input = { value:()=>inputValue, set_value:s=>{inputValue=s;}, on(){}, focus(){}, set_selected_range(){} };
let inputValue = '';
const env = { View:class {}, div:()=>element('div'),svg:path=>element(path),image:path=>element(path),v_flex:()=>element('column'),h_flex:()=>element('row'),
  spaces:()=>sp,panes:()=>ps,agents:()=>list,terminals:()=>terms,knownAgents:async()=>[],focused:()=>({agent:'t1'}),setAgentOrder:order=>calls.push(['order',order]),machines:()=>[{name:null,layout:'ready'}],theme:()=>colors,
  run:(...args)=>calls.push(args),shared:key=>state.has(key)?JSON.parse(JSON.stringify(state.get(key))):undefined,setShared:(key,value)=>state.set(key,value),props:()=>inputProps,
  openOverlay:spec=>calls.push(['overlay',spec]),closeOverlay:id=>calls.push(['close',id]),layout:()=>({id:'sidebar',size:{px:width}}),
  settings:()=>({zoom:1}),TextView:{html:(id,text)=>element('html').id(id).child(text)},
  window:()=>({active:true,platform:'macos'}),home:()=>'/home/me',exec:(cmd,...args)=>cmd==='claude'?Promise.resolve(claudeExec):execStub(cmd,...args),hc:(...args)=>hcStub(...args),watchFolder:()=>{},pickFolder:(...args)=>pickStub(...args),notify:spec=>calls.push(['notify',spec]),nextCommand:()=>{},readTextFile:()=>{},appHome:()=>'/home',
  InputState:{new:()=>input},Input:{new:()=>element('input')},
  TextareaState:{new:()=>({...input,set_auto_grow(){}})},Textarea:{new:()=>element('textarea')},
  ScrollHandle:{new:()=>({scroll_to_item(){},offset:()=>({x:0,y:0})})},
  localStorage:{getItem:key=>store.get(key)??null,setItem:(key,value)=>store.set(key,value),removeItem:key=>store.delete(key)} };
Object.defineProperty(globalThis,'localStorage',{ value:env.localStorage, configurable:true });
globalThis.window = { viewport_size:()=>({width:1200,height:800}) };
const projects = (file, host = env) => loadMod('codexy-projects/' + file, host).default;
const Main = projects('main.js');
const SectionTabs = projects('desk/tabs.js');
const { toggleActivity } = loadMod('codexy-projects/desk/pages.js',env);
const { sessionLines, activityRows } = loadMod('codexy-projects/sidebar/rows.js',env);
const { mark } = loadMod('codexy-projects/preferences.js',env);
const { addProject } = loadMod('codexy-projects/dialogs/open.js',env);
function screen(Type = Main, context = cx) {
  const host = new Type();
  host.init({}, context);
  return host.page;
}
const cx = {new:Cls=>new Cls(),focus_handle:()=>({focus(){}}),timer:{every(){},after(){}},spawn(){},notify(){},stop_propagation(){}};
const flat = node => typeof node === 'object' && node ? [node,...node.items.flatMap(flat)] : [node];
const byId = (nodes, id) => nodes.find(n => n?.attrs?.id === id);
const presence = row => flat(row).find(n => ['Open in Herdr', 'Open in another app'].includes(n?.attrs?.tooltip))?.attrs.tooltip;
const fired = name => calls.filter(c => c[0] === name);
const view = screen();
state.set('space.colors',{a:'ansi6'});
view.git[JSON.stringify([null,'/repo'])] = {name:'repo',branch:'feature/login',ahead:2,behind:1,repo:JSON.stringify([null,'/repo/.git']),linked:false};

// The strip is a user's working set, not a projection of running CLIs.
{
  const saved = state.get(KEY), savedTerms = terms, panesBefore = ps.length;
  const config = {...saved, sections:[{id:'second',name:'Research'},{id:'projects',name:'Projects'}],
    membership:{b:'second'},filedTabs:{shell:'second'},folded:{second:true,b:true}};
  state.set(KEY,config);
  const b = {id:'b',name:'Project B',active:false,tabs:[
    {id:'other',named:true,name:'Peer',index:1,active:true,status:'working'},
    {id:'other2',named:true,name:'Waiting',index:2,status:'blocked'}]};
  sp.push(b);
  ps.push({tab:'other',terminal:'t5',pane:'p5',program:{name:'AGY',agent:true,icon:'icons/antigravity.svg'}},
    {tab:'other2',terminal:'t6',pane:'p6',program:{name:'Claude',agent:true}});
  terms=ps.map(p=>({address:p.terminal,state:'live',program:p.program}));
  const stripMode={mode:'section-tabs'};
  inputProps=stripMode;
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
    hit(from).attrs.on_left_down[1]({},cx);
    hit(to).attrs.on_mouse_up[1]({},cx);
  };
  drag('other','other');assert.deepEqual(fired('tab.select').at(-1)[1],{id:'other'});
  drag('other','shell');
  assert.deepEqual(ids(),['tab-tab','tab-shell','tab-other']);
  assert(!fired('tab.move').length,'cross-project drag changes only the strip');
  strip.render(cx).attrs.on_scroll_wheel({delta_lines:{y:1}});
  assert.equal(fired('tab.select').at(-1)[1].id,'other');
  const popup=props=>{
    inputProps={...props,overlay:'menu'};
    const v = screen();
    const tree=flat(v.render(cx));inputProps=stripMode;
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
  terms=savedTerms;ps.length=panesBefore;sp.pop();inputProps={};state.set(KEY,saved);
  for(const key of ['.foldedTabGroups','.hiddenTabGroups','.sessionTabs','.sessionTabs.launch'])state.delete(KEY+key);
  calls.length=0;
}

// Nonempty project, no agents: the plain session rows and the empty-state hint.
let nodes = flat(view.render(cx));
function workspaceMenu() {
  const saved=inputProps;
  inputProps={mode:'workspace-menu',overlay:'ws'};
  const menu = screen();
  const items=flat(menu.render(cx));inputProps=saved;
  return items;
}
assert(!nodes.includes('New section') && !nodes.includes('Machines & worktrees'));
assert(workspaceMenu().includes('New section') && workspaceMenu().includes('Machines & worktrees'));
assert(byId(nodes,'pr-inbox'),'PR Inbox is visible in the sidebar');
assert(nodes.includes('Schedules'), 'the row that opens the schedules mod');
assert(nodes.includes('Fix login'));
assert(nodes.includes('↑2'));
assert(nodes.includes('↓1'));
assert(nodes.some(n=>n?.kind==='icons/codex.svg'));
assert(nodes.some(n=>typeof n==='string'&&n.startsWith('Agents appear under')),'hint when no agent reports yet');
console.log('Project tree: icons, live titles, Git counters and empty hint passed.');

{
  const agy = screen();
  const pane = ps[0], tab = sp[0].tabs[0];
  const program = {name:'Antigravity',key:'antigravity',agent:true,icon:'icons/antigravity.svg'};
  ps[0] = {...pane,program,title:'t1',app:'antigravity'};
  sp[0].tabs[0] = {...tab,named:true,name:'Antigravity'};
  list = [agentOf('t1','p1','tab','idle','t1',program,{app:'antigravity'})];
  const pending = [], live = {...cx,spawn:fn=>pending.push(fn(live))};
  const requests = [];
  hcStub = async args => ({stdout:JSON.stringify({address:args[1],pid:100,foreground:{pid:123}})});
  execStub = async (_,args) => { requests.push(args.slice(2)); return {code:0,stdout:JSON.stringify({123:'优化首页布局'})}; };
  const show = () => flat(agy.render(live));
  assert(flat(byId(show(),'ag-t1')).includes('Antigravity'),'a terminal id is not a session title');
  await Promise.all(pending);
  assert.deepEqual(requests,[['agy-titles','123']]);
  assert(flat(byId(show(),'ag-t1')).includes('优化首页布局'));
  toggleActivity();
  const row = byId(show(),'activity-agent-t1');
  assert(flat(row).includes('优化首页布局'));
  assert(flat(row).some(n=>n?.kind===program.icon));
  assert.match(row.attrs.tooltip,/AGY/);
  sp[0].tabs[0].name = 'Custom tab';
  assert(flat(byId(show(),'activity-agent-t1')).includes('Custom tab'));
  assert.equal(requests.length,1,'redrawing the view reuses the same lookup');
  list[0].address = ps[0].terminal = 'remote/t1';
  sp[0].tabs[0].name = 'Antigravity';
  ps[0].title = 'remote/t1';
  assert(flat(byId(show(),'activity-agent-remote/t1')).includes('Antigravity'));
  assert.equal(requests.length,1,'a remote AGY terminal never uses a local title');
  toggleActivity();
  ps[0]=pane; sp[0].tabs[0]=tab;
  list=[]; execStub=hcStub=()=>{};
}

// The Agents panel's functions, in the tree.
list = fullList();
terms = [{address:'kid',parent:'t1',state:'live',status:'working',name:'review-worker',program:ps[0].program},{address:'grand',parent:'kid',state:'live',status:'error',name:'helper',program:ps[2].program}];
nodes = flat(view.render(cx));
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
  const beforeActivity = terms;
  terms = [...terms,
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
  terms = beforeActivity;
  assert(view.snapshot.activity.find(g=>g.label==='Priority').items.some(i=>i.entry?.a.address==='t4'));
  byId(activity,'activity-agent-t4').attrs.on_click({modifiers:{alt:true}},cx);
  assert(state.get(KEY).unread.t4);
  byId(activity,'activity-agent-t4').attrs.on_click({},cx);
  assert(!state.get(KEY).unread.t4);
  toggleActivity();
}
byId(nodes,'pin-t1').attrs.on_click({},cx);
assert.deepEqual(fired('terminal.pin').at(-1)[1],{terminal:'t1',pinned:true});
list = fullList(); list[2].pinned = true;
nodes = flat(view.render(cx));
assert(nodes.includes('Pinned'),'pinned agents get their own group');
assert(nodes.includes('· Right agent'),'a pinned agent in a shared session keeps its own title');
assert.equal(fired('order').at(-1)[1][0],'t4','pinned first in agent.next');
list = fullList();
// The counts jump to the next one in that state, even folded away.
const c0 = state.get('codexy-projects'); c0.folded = { a:true, projects:true }; state.set('codexy-projects',c0);
nodes = flat(view.render(cx));
assert(!byId(nodes,'ag-t3'),'folded section hides rows');
byId(nodes,'count-blocked').attrs.on_click({},cx);
assert.equal(fired('pane.focus').at(-1)[1].pane,'p3');
assert(!state.get('codexy-projects').folded.a&&!state.get('codexy-projects').folded.projects,'jumping unfolds the way there');
// Priority sorting through its menu.
inputProps = {mode:'sort',overlay:'sort'};
const sortMenu = screen();
const sortNodes = flat(sortMenu.render(cx));
assert(sortNodes.includes('Priority'));
byId(sortNodes,'sort-priority').attrs.on_click({},cx);
assert.equal(state.get('codexy-projects').sort,'priority');
inputProps = {};
const family = terms; terms = [];
view.render(cx);
assert.deepEqual(fired('order').at(-1)[1],['t3','t4','t1'],'priority: the session with a blocked agent comes first, its agents by urgency');
terms = family;
view.render(cx);
assert.equal(fired('order').at(-1)[1].length,3);
const c1 = state.get('codexy-projects'); c1.sort = 'manual'; state.set('codexy-projects',c1);
console.log('Agents in the tree: rows, focus, sub-agents, peek, pin, fold, counts, order and sorting passed.');

// Home lists top-level agents. Descendants stay in the sidebar tree.
{
  const layout = env.layout;
  let active = 'work-body';
  env.layout = () => ({children:[{id:'work',children:[{id:'desk',active}]}]});
  const home = loadMod('codexy-projects/desk/pulse.js',env);
  const Panel = projects('main.js');
  inputProps = {mode:'home-tab'};
  const button = screen(Panel);
  byId(flat(button.render(cx)),'show-home').attrs.on_click({},cx);
  assert.deepEqual(fired('layout.select').at(-1)[1],{stack:'desk',child:'home'});
  active = 'home';
  inputProps = {mode:'home'};
  const panel = screen(Panel);
  const render = () => flat(panel.render(cx));
  const tree = render();
  const ids = nodes=>nodes.filter(n=>n?.attrs?.id?.startsWith('pulse-') && n.attrs.id!=='pulse-scroll').map(n=>n.attrs.id);
  const click = (id, e={})=>byId(render(),id).attrs.on_click(e,cx);
  assert(tree.includes('Agents') && byId(tree,'pulse-scroll') && !byId(tree,'assembly-line'));
  assert.deepEqual(ids(tree),['pulse-t3','pulse-t1','pulse-t4']);
  assert(flat(byId(tree,'filter-all')).includes('3'));
  assert(flat(byId(tree,'filter-blocked')).includes('1'),'a helper error is not a second session');
  assert(flat(byId(tree,'pulse-t1')).includes('Fix login'));
  assert(!panel.toolSources.some(s=>s.address==='kid'||s.address==='grand'));
  inputValue='review-worker';
  assert(render().includes('No matching agents') && !panel.openFirst);
  inputValue='';
  const original = state.get(KEY);
  state.set(KEY,{...original,sections:[...original.sections,{id:'second',name:'Research'}],filedTabs:{tab:'second'}});
  assert(flat(byId(render(),'pulse-t1')).includes('Codex  ·  Research / Project A'));
  inputValue='research';
  assert.deepEqual(ids(render()),['pulse-t1'],'search returns only the refiled parent');
  click('filter-blocked');
  assert.deepEqual(ids(render()),[]);
  click('filter-done');
  assert(render().includes('No matching agents') && !panel.openFirst);
  click('home-reset');
  assert.equal(inputValue,'');
  state.set(KEY,original);
  click('range-60');
  assert.equal(panel.minutes,60);
  const strip = KEY+'.sessionTabs', before = structuredClone(state.get(strip));
  const visits = fired('pane.focus').length;
  click('preview-t1');
  assert.equal(fired('overlay').at(-1)[1].props.address,'t1');
  click('pulse-t3',{modifiers:{alt:true}});
  assert.equal(fired('overlay').at(-1)[1].props.address,'t3');
  assert.equal(fired('pane.focus').length,visits);
  assert.equal(fired('layout.select').at(-1)[1].child,'home');
  assert.deepEqual(state.get(strip),before,'neither preview nor filtering adds tabs');
  inputProps={...fired('overlay').at(-1)[1].props,overlay:'peek'};
  const preview = new Panel(), oldHc=hcStub;
  hcStub = async args=>{
    assert.deepEqual(args,['read','t3','--lines','30']);
    return {code:0,stdout:'Please confirm the test run'};
  };
  let pending;
  preview.init({},{...cx,spawn:fn=>{pending=fn(cx);}});
  await pending;
  hcStub=oldHc;
  const peek=flat(preview.render(cx));
  assert(peek.includes('Please confirm the test run'));
  byId(peek,'preview-open').attrs.on_click({},cx);
  assert.equal(fired('close').at(-1)[1],'peek');
  inputProps={mode:'home'};
  assert.equal(fired('layout.select').at(-1)[1].child,'work-body');
  assert.deepEqual(fired('pane.focus').at(-1)[1],{pane:'p3'});
  assert(state.get(strip).open.includes('split'));
  click('pulse-t1');
  assert.equal(fired('pane.focus').at(-1)[1].pane,'p1');
  byId(tree,'agent-pulse').attrs.on_size_change({width:396,height:720},cx);
  assert(!byId(render(),'range-60') && byId(render(),'preview-t1') && render().includes('Needs you'));
  inputValue='LOGIN';
  assert.deepEqual(ids(render()),['pulse-t1']);
  panel.openFirst(cx);
  assert.deepEqual(fired('pane.focus').at(-1)[1],{pane:'p1'});
  byId(render(),'agent-pulse').attrs.on_key_down({key:'escape'},cx);
  assert.equal(inputValue,'');
  click('home-inbox');
  assert.equal(fired('layout.select').at(-1)[1].child,'pr-inbox');
  click('home-schedules');
  assert.equal(fired('mod.open').at(-1)[1].name,'codexy-schedules');
  click('home-new');
  assert.equal(fired('overlay').at(-1)[1].props.mode,'new-session');
  if (before) state.set(strip,before); else state.delete(strip);
  const keepTerms=terms, originalPanes=ps.length;
  const addPane = address => ps.push({...ps[0],terminal:address,pane:'pane-'+address,tab:'split'});
  const record = (tracker, agents, terms, at) => home.recordPulse(tracker,agents,terms,at,new Set(ps.map(p=>p.terminal)));
  addPane('local');
  addPane('host/local');
  const tracker = {states:{},sessionOf:{}};
  const savedList=list, savedExec=execStub, savedHc=hcStub;
  list = [];
  terms = [{address:'local',created_ms:400,state:'live',status:'working',reported:true,program:ps[0].program},
    {address:'host/local',created_ms:401,state:'live',status:'working',reported:true,program:ps[0].program}];
  record(tracker,[],terms,500);
  const reader = screen(Panel);
  reader.wasHome=true;
  const deck = () => flat(reader.render(cx));
  let work;
  const poll = async () => { reader.pollTools({...cx,spawn:fn=>{work=fn(cx);}}); await work; };
  assert(flat(byId(deck(),'pulse-local')).includes('—'),'working alone is not a tool call');
  const sid = '12121212-1111-2222-3333-444444444444';
  hcStub=async ([,id])=>{
    assert.equal(id,'local');
    return {code:0,stdout:JSON.stringify({created_ms:400,argv:['codex','resume',sid]})};
  };
  let result;
  execStub=async (_cmd,args)=>{
    const jobs=JSON.parse(args.at(-1));
    assert.deepEqual(Object.keys(jobs),['local']);
    assert.equal(jobs.local.sid,sid);
    return {code:0,stdout:JSON.stringify({local:result})};
  };
  result={sid,stamp:'a',events:[{card:'Edit',at:3000,name:'apply_patch'}]};
  await poll();
  const tools = address=>flat(byId(deck(),'pulse-'+address));
  assert(tools('local').includes('apply_patch'));
  assert(!tools('host/local').includes('apply_patch'),'remote sessions never borrow local calls');
  result=null;await poll();
  assert(tools('local').includes('apply_patch'),'unchanged snapshots keep the last call');
  const events = [{card:'Git',at:5000,name:'Shell',status:'called'}, {card:'Edit',at:4000,name:'apply_patch'}];
  result={sid,stamp:'b',events};await poll();
  assert(tools('local').includes('Git · Shell') && byId(deck(),'pulse-local').attrs.tooltip.includes('apply_patch'));
  for (const [status,word] of [['returned','Returned'],['error','Failed']]) {
    result={sid,stamp:status,events:[{...events[0],status}]}; await poll();
    assert(tools('local').some(s=>typeof s==='string' && s.includes(word)));
  }
  reader.bodyWidth=396;
  assert(tools('local').some(s=>typeof s==='string' && s.includes('Shell') && s.includes('Failed')));
  for (const t of terms) { t.status = 'idle'; t.turn = 1; }
  record(tracker,[],terms,8000);
  assert(tools('local').some(s=>typeof s==='string' && s.includes('Shell')),'show the final call until the completed turn refreshes');
  terms[0].turn=2;
  terms[0].status='working';
  terms[0].report={msg:'Reading files'};
  record(tracker,[],terms,9000);
  assert(tools('local').includes('Reading files') && !byId(deck(),'pulse-local').attrs.tooltip.includes('Shell'),'new turns do not reuse old calls');
  execStub=savedExec;hcStub=savedHc;
  addPane('trace');
  const term = {address:'trace',state:'live',created_ms:500,reported:true,program:ps[0].program};
  const worker = {...term,address:'worker',parent:null,name:'unlinked-worker',status:'done',status_ms:1200};
  terms = [{...term,status:'working',status_ms:700},worker];
  record(tracker,[],terms,900);
  assert.deepEqual(Object.keys(tracker.timeline),['trace'],'a parentless helper without a project pane is not a session');
  assert.deepEqual(ids(render()),['pulse-trace']);
  assert.deepEqual(panel.toolSources.map(s=>s.address),['trace']);
  addPane('worker');
  record(tracker,[],terms,1500);
  assert.deepEqual(ids(render()),['pulse-worker','pulse-trace'],'an attached session appears without a strip tab');
  ps.pop();
  assert.deepEqual(ids(render()),['pulse-trace'],'old history cannot keep a detached worker visible');
  assert(flat(byId(render(),'filter-all')).includes('1'));
  assert.deepEqual(panel.toolSources.map(s=>s.address),['trace']);
  inputValue='unlinked-worker';
  assert(!ids(render()).length && !panel.openFirst);
  inputValue='';
  addPane('worker');
  worker.parent='trace';
  assert.deepEqual(ids(render()),['pulse-trace'],'a child with a pane stays hidden');
  record(tracker,[{address:'worker',status:'blocked'}],terms,1700);
  assert.deepEqual(Object.keys(tracker.timeline),['trace'],'a child listed in agents() stays out of Home');
  ps.pop();

  const realNow=Date.now;
  let now=0;
  Date.now=()=>now;
  try {
    const update = (status, at, turn=0) => {
      now=at+200;
      terms=[{...term,status,status_ms:at,turn}];
      record(tracker,[],terms,now);
    };
    const timeText = () => flat(byId(render(),'pulse-trace')).filter(s=>typeof s==='string');
    update('working',3700);
    assert(timeText().includes('3s'),'same-turn reports do not restart the timer');
    update('blocked',5700,1);
    now+=8000;
    assert(timeText().includes('Wait 8s'));
    update('working',15700,1);
    update('done',76700,2);
    now+=2*86400000;
    assert(timeText().includes('Ran 1m 06s'),'freeze active time, excluding approval and unread time');
    click('filter-done');
    assert.deepEqual(ids(render()),['pulse-trace']);
    click('filter-all');
    update('idle',now,2);
    assert(timeText().includes('Ran 1m 06s'),'reading a result preserves runtime even after timeline pruning');
    update('working',now+5000,2);
    now+=7205000;
    assert(timeText().includes('2h 00m'),'a new run starts from zero');
    update('idle',now,3);
    assert(timeText().includes('Ran 2h 00m'));
    update('working',now+1000,3);
    update('done',now+12000,5);
    assert(!timeText().some(s=>s.startsWith('Ran ')),'missing a turn boundary cannot turn wait time into active work');
    terms=[{...term,created_ms:now,status:'done',status_ms:now+5000}];
    now+=2*86400000;
    record(tracker,[],terms,now);
    assert.equal(tracker.timeline.trace.points.length,1,'a reused address starts fresh');
    assert(!timeText().some(s=>s.startsWith('Ran ') || s==='2d'),'an unknown start never becomes time since completion');
  } finally { Date.now=realNow; }
  const shell={...term,reported:false,status:null,program:{shell:true}};
  tracker.sessionOf.trace='stale';
  record(tracker,[],[shell],2800);
  assert(!tracker.timeline.trace,'an old session binding cannot turn a shell into an agent');
  tracker.states.stale='working';
  record(tracker,[],[shell],2900);
  assert.equal(tracker.timeline.trace.points[0].status,'working','a confirmed attachment still counts');
  record(tracker,[],[],3000);
  list=savedList;
  terms=keepTerms;
  ps.length=originalPanes;
  assert(byId(render(),'home-start'),'empty home offers an action');
  click('home-start');
  assert.equal(fired('mod.open').at(-1)[1].name,'picker');
  inputProps = {};
  env.layout = layout;
  view.sessions.timeline = null;
  view.render(cx);
}

// Worktree under a folded checkout folds with it, and its count speaks for it.
sp.push({id:'wt',name:'Linked',machine:null,folder:'/wt',active:false,tabs:[{id:'wt-tab',named:false,index:1,active:false,status:'done'}]});
ps.push({tab:'wt-tab',terminal:'t9',pane:'p9',cwd:'/wt',title:'wt agent',program:ps[0].program});
list = [...fullList(), agentOf('t9','p9','wt-tab','done','wt agent',ps[0].program,{space:'wt'})];
view.shown.add('wt');
view.git[JSON.stringify([null,'/wt'])] = {name:'repo',branch:'wt',ahead:0,behind:0,repo:JSON.stringify([null,'/repo/.git']),linked:true};
nodes = flat(view.render(cx));
assert(byId(nodes,'project-wt'),'worktree shown under its open checkout');
const c2 = state.get('codexy-projects'); c2.folded = { a:true }; state.set('codexy-projects',c2);
nodes = flat(view.render(cx));
assert(!byId(nodes,'project-wt'),'worktree folds away with its checkout');
assert(nodes.includes('4'),'the checkout counts its worktree\'s agents');
const c3 = state.get('codexy-projects'); c3.folded = {}; state.set('codexy-projects',c3);
sp.pop();ps.pop();list = fullList();

// Dragging: reorder, cross-section filing, and cancelling.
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
sp.push({id:'c',name:'Project C',machine:null,folder:'/repo-c',tabs:[{id:'ctab',named:false,index:1,active:false,status:null}]});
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
const kin = terms; terms = [];
dragNodes = flat(view.render(cx));
assert(!byId(dragNodes,'ag-t1'),'it folds with its section');
byId(dragNodes,'count-working').attrs.on_click({},cx);
assert.equal(state.get('codexy-projects').folded.work,false,'and a jump to it unfolds that section');
terms = kin;
dragNodes = flat(view.render(cx));
// Sessions in a section reorder without moving their tabs. Each keeps its own row kind.
press(dragNodes,'session-shell');
byId(dragNodes,'session-block-tab').attrs.on_mouse_move(lower,cx);
release(dragNodes);
assert.equal(state.get('codexy-projects').filedTabs.shell,'work','dropped beside one, it joins it');
assert.deepEqual(state.get('codexy-projects').order.sessions,['tab','shell']);
dragNodes = flat(view.render(cx));
press(dragNodes,'session-shell');
byId(dragNodes,'session-block-tab').attrs.on_mouse_move(upper,cx);
release(dragNodes);
assert.deepEqual(state.get('codexy-projects').order.sessions,['shell','tab']);
assert.equal(fired('tab.move').length,tabMovesBefore,'reordering here is this tree\'s own');
dragNodes = flat(view.render(cx));
const inWork = flat(byId(dragNodes,'section-block-work')).map(n=>n?.attrs?.id).filter(id=>id==='session-block-shell'||id==='session-block-tab');
assert.deepEqual(inWork,['session-block-shell','session-block-tab'],'and it draws that way');
// Not under another project, and back under its own.
press(dragNodes,'ag-t1');
byId(dragNodes,'project-block:b').attrs.on_mouse_move(upper,cx);
assert.equal(view.pointer.drop,null,'another project doesn\'t take it');
byId(dragNodes,'project-block:a').attrs.on_mouse_move(upper,cx);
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
inputProps = {mode:'section-menu',section:'work',name:'Work',overlay:'sm'};
const withFiled = screen();
byId(flat(withFiled.render(cx)),'remove-section').attrs.on_click({},cx);
inputProps = {};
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
inputProps = {mode:'section-menu',section:'projects',name:'Projects',overlay:'sm'};
let sectionMenu = screen();
let sectionItems = flat(sectionMenu.render(cx));
assert(sectionItems.includes('Its projects go to Work.'),'it says where they go');
byId(sectionItems,'remove-section').attrs.on_click({},cx);
assert.deepEqual(state.get('codexy-projects').sections.map(s=>s.id),['work'],'Projects can go');
inputProps = {mode:'section-menu',section:'work',name:'Work',overlay:'sm'};
sectionMenu = screen();
sectionItems = flat(sectionMenu.render(cx));
assert(!byId(sectionItems,'remove-section'),'the last section can\'t');
assert(sectionItems.some(n=>typeof n==='string'&&n.startsWith('The last section stays')),'and says why');
inputProps = {};
dragNodes = flat(view.render(cx));
assert(byId(dragNodes,'section-work')&&byId(dragNodes,'project-a'),'with Projects gone, its projects show in the section left');
byId(workspaceMenu(),'global-add-project').attrs.on_click({},cx);
assert(fired('codexy-projects.add-project').length);
addProject(homeSection(state.get(KEY)), view.sessions.index);
assert.equal(fired('overlay').at(-1)[1].props.section,'work','and new ones go there');
state.set('codexy-projects',{...state.get('codexy-projects'),sections:[{id:'projects',name:'Projects'},{id:'work',name:'Work'}]});

// Menus: project menu with keyboard; section dialog validates its name.
inputProps = {mode:'project-menu',project:'a',overlay:'menu'};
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
inputProps = {mode:'section',overlay:'dlg'};
const dialog = screen();
inputValue = '   ';dialog.submitSection();
assert.equal(state.get('codexy-projects').sections.length,2,'a blank name saves nothing');
inputValue = '新分组';dialog.submitSection();
assert.equal(state.get('codexy-projects').sections.at(-1).name,'新分组');
assert(fired('close').some(c=>c[1]==='dlg'));
const addedSection = state.get('codexy-projects').sections.at(-1).id;

// A new project takes its section when the space shows up.
inputProps = {};
state.set('codexy-projects',{...state.get('codexy-projects'),adding:{'/new':addedSection}});
view.render(cx);
assert.equal(state.get('codexy-projects').adding['/new'],addedSection,'waits while the space is not there');
sp.push({id:'n',name:'New',machine:null,folder:'/new',tabs:[]});
view.render(cx);
assert.equal(state.get('codexy-projects').membership.n,addedSection);
assert.equal(state.get('codexy-projects').adding['/new'],undefined);
sp.pop();

// Narrow view keeps the section, folder and actual agent of every open session.
width=138;state.set('sidebar.width',319);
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
inputProps = {mode:'brand'};
const brand = screen();
const brandNodes = () => flat(brand.render(cx));
const anchor = id => {
  const button = byId(brandNodes(),id);
  assert(button, 'persistent control ' + id);
  return [button.attrs.left,button.attrs.top,button.attrs.size];
};
width = 319;
const wideBrand = ['sidebar-toggle','herdr-icon'].map(anchor);
assert.deepEqual(wideBrand,[[80,5,32],[6,49,32]]);
assert(byId(brandNodes(),'go-back') && byId(brandNodes(),'go-forward'));
assert(!byId(brandNodes(),'go-back').attrs.on_click,'empty history cannot navigate');
assert(brandNodes().some(n=>n?.kind==='frame/welcome/herdr.png'));
byId(brandNodes(),'sidebar-toggle').attrs.on_click({},cx);
assert.deepEqual(fired('layout.resize').at(-1)[1],{id:'sidebar',px:138});
width = 138;
assert(brandNodes().includes('Herdr'));
assert.deepEqual(['sidebar-toggle','herdr-icon'].map(anchor),wideBrand,'both click targets stay in place');
byId(brandNodes(),'sidebar-toggle').attrs.on_click({},cx);
assert.deepEqual(fired('layout.resize').at(-1)[1],{id:'sidebar',px:319},'the rail restores the previous width');
inputProps = {};
assert.deepEqual(fired('order').at(-1)[1].length,3,'agent order is still set on the rail');
{
  let current = 'p1', desk = 'work-body';
  const shell = {...env,focused:()=>({pane:current}),layout:()=>({children:[{id:'sidebar',size:{px:288}},{id:'work',children:[{id:'desk',active:desk}]}]}),
    run:(name,args)=>{ if(name==='layout.select')desk=args.child; if(name==='pane.focus')current=args.pane; }};
  const Panel = projects('main.js',shell);
  inputProps={mode:'brand'};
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
  assert(!nav('go-back'));ps.push(...closed);inputProps={};
}
{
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
  inputValue='';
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
  inputValue='Improve';
  assert(draw().includes('Improve build'),'search looks across the account');
  inputValue='';
}
// Timers carry over: a state change restamps, done to idle does not.
view.changed.t1 = {s:'working',at:5};
view.track([{address:'t1',status:'working'}],99);
assert.equal(view.since({address:'t1'}),5);
view.track([{address:'t1',status:'idle'}],99);
assert.equal(view.since({address:'t1'}),99);
view.changed.t1 = {s:'idle',at:7};
view.track([{address:'t1',status:'done'}],99);
assert.equal(view.since({address:'t1'}),7,'done and idle count as one');
assert(JSON.parse(store.get('changed')).t1,'timers survive a restart');
console.log('Drag, menus, section dialog, adoption, rail and timers passed.');

// Codex and Claude: importing, then what the rows do.
{
  width = 360; inputProps = {}; inputValue = ''; list = fullList(); terms = [];
  state.set('codexy-projects',{...defaults(),folders:{a:'/link/repo'},agentsInTree:true});
  const index = {
    at:1, links:{'/link':'/real'},
    sections:[{id:'codex-s',name:'比赛',folded:false},{id:'codex-f',name:'Folded',folded:true}],
    projects:[{folder:'/real/repo',name:'Repo',section:'codex-s'},{folder:'/real/closed',name:'Closed',section:'codex-s'},{folder:'/real/empty',name:'Empty',section:null}],
    sessions:[
      ...Array.from({length:7},(_,n)=>({id:`h${n}`,kind:n%2?'claude':'codex',title:`History ${n}`,cwd:'/real/repo/sub',at:1000-n,project:'/real/repo',section:null,pinned:false})),
      {id:'c1',kind:'codex',title:'In closed',cwd:'/real/closed',at:900,project:'/real/closed',section:null,pinned:true},
      {id:'l1',kind:'claude',title:'Filed loose',cwd:'/real/closed',at:800,project:'/real/closed',section:'codex-s',pinned:false},
    ],
    skipped:{'sub-agent':3},running:{},
  };
  let running = {}, details = {t1:{address:'t1',pid:1},t3:{address:'t3',pid:3},t4:{address:'t4',pid:4}};
  const asked = [];
  execStub = async (cmd,args) => {
    asked.push([cmd,...args]);
    return {code:0,stderr:'',stdout:JSON.stringify(args.at(-1)==='running'?running:index)};
  };
  hcStub = async args => ({stdout:JSON.stringify(details[args[1]]),code:0});
  const pending = [];
  const live = {...cx,spawn:fn=>{pending.push(fn(live));},sleep:async()=>{}};
  const settle = async () => { while (pending.length) await pending.shift(); };
  terms = Object.values(details).map(d=>({...d,state:'live'}));

  // Before: the way in, and nothing else changes.
  const fresh = screen();
  fresh.sessions.refreshIndex(live);
  await settle();
  assert.deepEqual(asked[0].slice(0,2),['python3','-I'],'the store is read with the isolated interpreter');
  assert(asked[0][2].endsWith('mods/codexy-projects/importer.py'));
  fresh.git[JSON.stringify([null,'/repo'])] = {name:'repo',branch:'b',repo:'r',linked:false};
  let tree = flat(fresh.render(cx));
  assert(!byId(tree,'history:a')&&!byId(tree,'closed:/real/closed')&&!tree.includes('比赛'),'reading the index brings nothing in');
  assert(!byId(tree,'section-archived'),'nothing to archive yet');
  byId(workspaceMenu(),'import-sessions').attrs.on_click({},live);
  assert.deepEqual(fired('overlay').at(-1)[1].props,{mode:'import'},'the way in asks first');
  assert.equal(state.get('codexy-projects').imports,undefined,'and changes nothing by itself');

  // The dialog: nothing ticked, each level on its own.
  inputProps = {mode:'import',overlay:'i'};
  asked.length = 0;
  const picking = screen(Main, live);
  let dialog = flat(picking.render(cx));
  assert(dialog.includes('Reading Codex, Claude, AGY and Pi…'),'opens before the index is read');
  assert(dialog.some(n=>n?.kind==='input'),'with the search box already there, or its focus is lost');
  await settle();
  assert.equal(asked.length,1,'reads for itself');
  const redraw = () => dialog = flat(picking.render(cx));
  redraw();
  assert(byId(dialog,'row-section:codex-s')&&byId(dialog,'row-section:codex-f')&&byId(dialog,'row-section:none'),'a row for each section, and what has none');
  assert(!byId(dialog,'pick-h0'),'folded to begin with');
  assert(dialog.includes('Not listed: 3 sub-agent.'),'says what it leaves out');
  assert(!byId(dialog,'picker-apply').attrs.on_click,'nothing to import yet');
  assert(dialog.includes('0/9'),'counts sessions');
  byId(dialog,'row-section:codex-s').attrs.on_click({},cx);redraw();
  assert(byId(dialog,'row-project:/real/repo'),'a section opens to its projects');
  byId(dialog,'row-project:/real/repo').attrs.on_click({},cx);redraw();
  assert(byId(dialog,'pick-h0'),'a project to its sessions');
  // A tick is that row alone; All takes what's under it.
  byId(dialog,'tick-project:/real/repo').attrs.on_click({},cx);redraw();
  assert.deepEqual(Object.keys(picking.picks.projects),['/real/repo']);
  assert.deepEqual(picking.picks.sessions,{},'ticking a project leaves its sessions');
  byId(dialog,'row-project:/real/repo').attrs.on_hover(true,cx);redraw();
  byId(dialog,'all-project:/real/repo').attrs.on_click({},cx);redraw();
  assert.equal(Object.keys(picking.picks.sessions).length,7,'All takes them');
  assert(byId(dialog,'all-project:/real/repo').items.includes('None'),'and turns into None');
  byId(dialog,'all-project:/real/repo').attrs.on_click({},cx);redraw();
  assert.deepEqual(picking.picks.sessions,{});
  assert.deepEqual(picking.picks.projects,{},'None takes the project too');
  byId(dialog,'row-project:/real/repo').attrs.on_hover(false,cx);redraw();
  // A session row ticks by clicking anywhere on it.
  byId(dialog,'pick-h0').attrs.on_click({},cx);redraw();
  assert.deepEqual(picking.picks.sessions,{h0:true});
  byId(dialog,'pick-h0').attrs.on_click({},cx);redraw();
  assert.deepEqual(picking.picks.sessions,{});
  // Search opens what matches and narrows what the chips act on.
  inputValue = 'History 1';redraw();
  assert(byId(dialog,'pick-h1')&&!byId(dialog,'pick-h0'),'finds a session');
  byId(dialog,'chip-sessions').attrs.on_click({},cx);redraw();
  assert.deepEqual(picking.picks.sessions,{h1:true},'a chip takes only what\'s listed');
  inputValue = 'no such thing';redraw();
  assert(dialog.includes('Nothing matches.'));
  inputValue = '';redraw();
  // Every level at once, then a section and a project back out.
  const projectsOn = () => dialog.filter(n => typeof n === 'string' && /^\d+ projects?$/.test(n));
  assert.deepEqual(projectsOn(),[],'nothing ticked, nothing said');
  for (const chip of ['sections','projects','sessions']) { byId(dialog,`chip-${chip}`).attrs.on_click({},cx);redraw(); }
  assert(projectsOn().length>0,'a closed section says what\'s ticked inside');
  assert.equal(Object.keys(picking.picks.sessions).length,9);
  byId(dialog,'tick-section:codex-f').attrs.on_click({},cx);redraw();
  byId(dialog,'row-section:none').attrs.on_click({},cx);redraw();
  byId(dialog,'tick-project:/real/empty').attrs.on_click({},cx);redraw();
  assert.deepEqual(Object.keys(picking.picks.sections),['codex-s']);
  assert(byId(dialog,'picker-apply').items.includes('Import'));
  byId(dialog,'import-picker').attrs.on_key_down({key:'escape'},cx);
  assert.equal(fired('close').at(-1)[1],'i','Esc closes');
  byId(dialog,'picker-cancel').attrs.on_click({},cx);
  assert.equal(fired('close').at(-1)[1],'i');
  assert.equal(state.get('codexy-projects').imports,undefined,'cancel changes nothing');
  byId(dialog,'picker-apply').attrs.on_click({},cx);
  let config = state.get('codexy-projects');
  assert.deepEqual(Object.keys(config.imports),['codex-s']);
  assert.equal(config.sections.some(s=>s.name==='Folded'),false,'an unticked section stays out');
  assert.equal(config.membership.a,'codex-s','an open project joins its Codex section through the symlink');
  assert.equal(calls.filter(c=>c[0]==='codexy-projects.refresh').length,1,'the sidebar looks again');
  assert(JSON.parse(store.get('import')).sessions.length===9,'the index survives a restart');
  // Reopened, it starts from that choice and says Apply.
  const reopened = screen(Main, live);await settle();
  assert.deepEqual(reopened.picks.sections,{'codex-s':true});
  assert.equal(Object.keys(reopened.picks.sessions).length,9);
  assert(flat(reopened.render(cx)).find(n=>n?.attrs?.id==='picker-apply').items.includes('Apply'));
  // The store unreadable: the dialog says so.
  execStub = async () => ({code:1,stderr:'Traceback\nboom',stdout:''});
  const broken = screen(Main, live);await settle();
  assert(flat(broken.render(cx)).some(n=>typeof n==='string'&&/Could not read Codex, Claude, AGY and Pi.*boom/.test(n)),'a failed read says why');
  execStub = async (cmd,args) => { asked.push([cmd,...args]);return {code:0,stderr:'',stdout:JSON.stringify(args.at(-1)==='running'?running:args[2]==='resolve'?{...fresh.sessions.index,running}:index)}; };
  inputProps = {};

  tree = flat(fresh.render(cx));
  assert(byId(workspaceMenu(),'import-sessions'),'the workspace menu keeps Import: more can come in any time');
  assert(tree.includes('比赛'));

  const launches = [], sent = [];
  const regularExec = execStub;
  const conversationExec = async (cmd,args) => args[2] === 'preview' ? {code:0,stdout:'[{"role":"user","text":"recent turn"}]'} : regularExec(cmd,args);
  execStub = conversationExec;
  const regularHc = hcStub;
  let stateAtSend = 'idle';
  hcStub = async args => {
    if (args[0]==='run') {
      launches.push(args);
      const argv = args.slice(args.indexOf('--')+1), id = argv.at(-1);
      const term = {address:'t2', reported:true, state:'live', pid:10, status:'idle', report:{app:argv[0]}, labels:{[KEY]:id}, argv, name:id};
      terms.push(term);
      return {code:0,stdout:JSON.stringify({address:'t2'})};
    }
    if (args[1]==='t2') return {code:0,stdout:JSON.stringify({...terms.at(-1),status:{state:stateAtSend,app:terms.at(-1).argv[0]}})};
    if (args[0]==='send') { sent.push(args); return {code:0,stdout:'{"started":true}'}; }
    return regularHc(args);
  };
  const openChat = (nodes,row,draft='') => {
    inputValue = '';
    byId(nodes,row).attrs.on_click({},live);
    inputProps = {...fired('overlay').at(-1)[1].props,overlay:'chat'};
    assert.equal(inputProps.mode,'conversation');
    const chat = screen(Main, live);
    assert(flat(chat.render(cx)).some(n=>n?.kind==='textarea'),'compose on the first frame');
    if (draft) {
      inputValue = draft;
      chat.submitTurn(inputProps,live);
      chat.submitTurn(inputProps,live);
      assert.equal(chat.queued,true);
    }
    return chat;
  };
  const leaveChat = () => {
    terms = terms.filter(k=>k.address!=='t2');
    inputProps = {}; inputValue='';
  };

  // Activity is a second view of the same sessions, independent of tree state.
  {
    const original = structuredClone(state.get(KEY));
    const activityButton=()=>{ inputProps={mode:'brand'};const result=byId(brandNodes(),'toggle-activity');inputProps={};return result; };
    const toggle = activityButton();
    assert(toggle && toggle.attrs.tooltip.includes('Activity view'));
    toggle.attrs.on_click({},cx);
    let activity = flat(fresh.render(cx));
    if (byId(activity,'more-activity:Earlier')) {
      byId(activity,'more-activity:Earlier').attrs.on_click({},cx);
      activity = flat(fresh.render(cx));
    }
    assert(byId(activity,'activity-list') && !byId(activity,'project-list'));
    assert(activity.includes('Priority') && activity.includes('Today') && activity.includes('Earlier'));
    assert(!byId(activity,'sort-sessions'));
    assert.equal(activity.filter(n=>n==='In closed').length,1);
    assert(activity.includes('Filed loose') && activity.includes('History 6'));
    const hasIcon = (row, name) => flat(row).some(n=>n?.kind===`icons/${name}.svg`);
    assert(hasIcon(byId(activity,'activity-agent-t3'),'pi'));
    assert(hasIcon(byId(activity,'activity-agent-t4'),'codex'));
    assert(hasIcon(byId(activity,'activity-history-h0'),'codex'));
    assert(hasIcon(byId(activity,'activity-history-l1'),'claude'));
    assert.equal(presence(byId(activity,'activity-agent-t4')), 'Open in Herdr');
    assert.equal(presence(byId(activity,'activity-history-h0')), undefined);
    fresh.sessions.sessionOf.t2 = 'h1';
    assert(hasIcon(byId(flat(fresh.render(cx)),'activity-tab-shell'),'claude'),'the attached session identifies the program, not its shell');
    const wideWidth = width;
    width = 138;
    assert(hasIcon(byId(flat(fresh.render(cx)),'rail-t2'),'claude'),'the rail identifies the attached agent too');
    width = wideWidth;
    delete fresh.sessions.sessionOf.t2;
    fresh.render(cx);
    assert.deepEqual(fired('order').at(-1)[1],['t3','t1','t4']);
    state.delete(KEY+'.sessionTabs');
    byId(activity,'activity-agent-t3').attrs.on_click({},cx);
    assert.deepEqual(fired('pane.focus').at(-1)[1],{pane:'p3'});
    byId(activity,'activity-tab-shell').attrs.on_click({},cx);
    assert.deepEqual(fired('tab.select').at(-1)[1],{id:'shell'});
    assert.deepEqual(state.get(KEY+'.sessionTabs').open,['split','shell'],'Activity opens agents and bare tabs');
    const tabs = fired('tab.new').length;
    running = {h2:[1,77]};
    openChat(activity,'activity-history-h2');
    await settle();leaveChat();
    await fresh.sessions.readRunning(running);
    assert.equal(fired('pane.focus').at(-1)[1].terminal,'t1');
    assert.equal(fired('tab.new').length,tabs,'never resume a second process for the same session');
    assert(!SectionTabs.visibility('tab').hidden,'a saved session linked to an open terminal adds its tab');
    SectionTabs.visibility('shell').toggle();
    assert(!byId(flat(fresh.render(cx)),'activity-history-h2'));
    running = {};
    const chat = openChat(activity,'activity-history-h0','hello from the draft');
    await settle();
    assert.deepEqual(launches.at(-1).slice(-3),['codex','resume','h0']);
    assert(!SectionTabs.visibility('shell').hidden,'resume uses the adopted tab ID');
    assert(!launches.at(-1).includes(inputValue));
    assert.equal(sent.length,1,'double submit during startup sends once');
    assert.deepEqual(sent[0],['send','--json','--if','idle','t2','--',inputValue]);
    assert(!JSON.stringify([...state]).includes(inputValue) && !JSON.stringify([...store]).includes(inputValue));
    assert(flat(chat.render(cx)).includes('recent turn'));
    leaveChat();
    await fresh.sessions.readRunning(running);
    width = 138;
    assert(byId(flat(fresh.render(cx)),'projects-rail'));
    toggleActivity();
    assert.equal(fired('layout.resize').at(-1)[1].px,319);
    width = 270;
    assert(byId(flat(fresh.render(cx)),'activity-list'));
    const batch = Array.from({length:428},(_,n)=>({past:{id:String(n),kind:'codex'},title:`Item ${n}`}));
    const page = () => activityRows(fresh, colors,[{label:'Earlier',items:batch}],{now:Date.now()}).flatMap(flat);
    delete fresh.shownHistory['activity:Earlier'];
    let shown = page();
    for (let n=5; n<batch.length; n*=2) {
      assert(shown.includes('Item ' + (n - 1)) && !shown.includes('Item ' + n));
      byId(shown,'more-activity:Earlier').attrs.on_click({},cx);
      shown = page();
    }
    assert(!byId(shown,'more-activity:Earlier'));
    assert.deepEqual(shown.filter(n=>typeof n==='string' && n.startsWith('Item ')), batch.map(i=>i.title));
    width = 360;
    activityButton().attrs.on_click({},cx);
    assert.deepEqual(state.get(KEY),original,'the round trip preserves tree order and folds');
    tree = flat(fresh.render(cx));
    assert(byId(tree,'project-list'));
  }

  // A closed project: quiet, unfolds to its sessions, opens as a space in its section.
  const closed = byId(tree,'closed:/real/closed');
  assert(closed,'a project without a space still has a row');
  assert(!byId(tree,'history-c1'),'folded by default');
  assert(tree.includes('1'),'and says how many sessions it holds');
  closed.attrs.on_click({},cx);
  tree = flat(fresh.render(cx));
  assert(byId(tree,'history-c1'),'unfolds to its sessions');
  closed.attrs.on_hover(true,cx);
  tree = flat(fresh.render(cx));
  byId(tree,'new-closed:/real/closed').attrs.on_click({},cx);
  assert.deepEqual(fired('space.new').at(-1)[1],{name:'Closed',folder:'/real/closed',machine:''});
  assert.equal(state.get('codexy-projects').adding['/real/closed'],'codex-s','the new space joins its section');
  byId(tree,'options-closed:/real/closed').attrs.on_click({},cx);
  assert.equal(fired('overlay').at(-1)[1].props.mode,'closed-menu');
  closed.attrs.on_hover(false,cx);
  config = state.get('codexy-projects');delete config.adding;state.set('codexy-projects',config);

  // A thread filed in a section sits in the section.
  assert(byId(tree,'history-l1'),'filed loose');
  assert(tree.includes('Filed loose'));
  // Saved and live conversations share a list.
  assert(!byId(tree,'history:a') && !tree.includes('History'));
  assert(byId(tree,'history-h0'));
  assert.equal(presence(byId(tree,'history-h0')), undefined, 'a saved session has no open marker');
  assert(!flat(byId(tree,'history-h0')).some(n=>n?.attrs?.opacity!==undefined));
  tree = flat(fresh.render(cx));
  const countSessions = () => flat(byId(tree,'project-block:/real/repo')).filter(n=>/^(session-block-|history-)/.test(n?.attrs?.id ?? '')).length;
  assert.equal(countSessions(),5,'recent tabs and saved conversations share one limit');
  const extra = Array.from({length:53},(_,i)=>({...index.sessions[0],id:'new-'+i,title:'New '+i,at:2000+i}));
  fresh.sessions.index.sessions.push(...extra);
  for (const s of extra) state.get(KEY).picks.sessions[s.id]=true;
  tree = flat(fresh.render(cx));
  assert(byId(tree,'history-new-52'));
  for (const [total,label] of [[5,'Show 5 more of 58'],[10,'Show 10 more of 53'],[20,'Show 20 more of 43'],[40,'Show 23 more']]) {
    assert.equal(countSessions(),total);
    const more=byId(tree,'more-history:a');
    assert(flat(more).includes(label));
    more.attrs.on_click({},cx);
    tree=flat(fresh.render(cx));
  }
  assert.equal(countSessions(),63);
  assert(!byId(tree,'more-history:a'));
  byId(tree,'project-a').attrs.on_click({},cx);
  byId(flat(fresh.render(cx)),'project-a').attrs.on_click({},cx);
  tree=flat(fresh.render(cx));
  assert.equal(countSessions(),5,'reopening returns to five');
  fresh.sessions.index.sessions.splice(-extra.length);
  for (const s of extra) delete state.get(KEY).picks.sessions[s.id];
  tree = flat(fresh.render(cx));
  byId(tree,'more-history:a').attrs.on_click({},cx);
  tree = flat(fresh.render(cx));
  assert(byId(tree,'history-h6')&&!byId(tree,'more-history:a'),'the rest on request');
  assert(tree.some(n=>n?.kind==='icons/claude.svg')&&tree.some(n=>n?.kind==='icons/codex.svg'),'each with its own icon');

  {
    const before = fired('tab.new').length;
    byId(tree,'history-h6').attrs.on_click({modifiers:{alt:true}},cx);
    const peek = fired('overlay').at(-1)[1].props;
    assert.equal(peek.mode,'preview');
    assert.deepEqual(peek.session,{id:'h6',kind:'codex'});
    assert.equal(fired('tab.new').length,before);
    const previous = state.get(KEY);
    byId(tree,'history-h6').attrs.on_hover(true,cx);
    byId(flat(fresh.render(cx)),'pin-h6').attrs.on_click({},cx);
    const pinned = flat(fresh.render(cx));
    assert(pinned.indexOf(byId(pinned,'history-h6')) < pinned.indexOf(byId(pinned,'history-h0')));
    state.set(KEY,previous);
  }

  // Closed projects and sessions drag too.
  {
    const up = {local_position:{x:5,y:5},bounds:{x:0,y:0,width:300,height:30}}, down = {local_position:{x:5,y:25},bounds:{x:0,y:0,width:300,height:30}};
    const before = JSON.parse(JSON.stringify(state.get('codexy-projects')));
    const hold = (nodes, id) => byId(nodes,id).attrs.on_left_down[1]({},cx);
    const drop = nodes => byId(nodes,'project-list').attrs.on_mouse_up[1]({},cx);
    tree = flat(fresh.render(cx));
    hold(tree,'closed:/real/closed');
    byId(tree,'section-projects').attrs.on_mouse_move(up,cx);
    drop(tree);
    assert.equal(state.get('codexy-projects').places['/real/closed'],'projects','a closed project changes section by drag');
    tree = flat(fresh.render(cx));
    assert(byId(tree,'project-block:/real/repo'),'an open project keeps its key from when it was closed');
    assert.equal(state.get('codexy-projects').order.projects[0],'/real/closed','first in that section');
    const movesNow = fired('space.move').length;
    hold(tree,'closed:/real/closed');
    byId(tree,'project-block:/real/repo').attrs.on_mouse_move(down,cx);
    drop(tree);
    assert.equal(fired('space.move').length,movesNow,'a closed project has no space to move');
    assert.equal(state.get('codexy-projects').places['/real/closed'],'codex-s','and back beside an open one');
    const placed = state.get('codexy-projects').order.projects;
    assert.equal(placed.indexOf('/real/closed'),placed.indexOf('/real/repo')+1,'right under it');
    assert.equal(byId(flat(fresh.render(cx)),'project-block:/real/repo')!==undefined,true);
    // A tab can sit between two saved conversations. Neither gets resumed by a drag.
    tree = flat(fresh.render(cx));
    const previous = state.get(KEY);
    hold(tree,'session-shell');
    byId(tree,'history-h1').attrs.on_mouse_move(up,cx);
    drop(tree);
    tree = flat(fresh.render(cx));
    const ids = flat(byId(tree,'project-block:/real/repo')).map(n=>n?.attrs?.id).filter(id=>/^(session-block-|history-)/.test(id ?? ''));
    assert.equal(ids.indexOf('session-block-shell'),ids.indexOf('history-h1')-1);
    state.set(KEY,previous);
    // Within history.
    tree = flat(fresh.render(cx));
    hold(tree,'history-h0');
    byId(tree,'history-h1').attrs.on_mouse_move(down,cx);
    tree = flat(fresh.render(cx));
    assert(byId(tree,'history-h1').items.some(n=>n?.attrs?.absolute!==undefined&&n.attrs.bottom===0),'the line under the row');
    drop(tree);
    assert.deepEqual(state.get('codexy-projects').order.sessions.filter(id=>id.startsWith('h')).slice(0,3),['h1','h0','h2'],'sessions in a project reorder');
    tree = flat(fresh.render(cx));
    const shown = tree.filter(n=>/^history-h\d$/.test(n?.attrs?.id ?? '')).map(n=>n.attrs.id);
    assert.deepEqual(shown.slice(0,3),['history-h1','history-h0','history-h2'],'and stay that way');
    // Out to a section, and back to their project.
    hold(tree,'history-h2');
    byId(tree,'section-projects').attrs.on_mouse_move(up,cx);
    drop(tree);
    assert.equal(state.get('codexy-projects').filed.h2,'projects');
    tree = flat(fresh.render(cx));
    const looseHere = byId(tree,'history-h2');
    assert(looseHere,'it shows in the section');
    hold(tree,'history-h2');
    byId(tree,'project-block:/real/repo').attrs.on_mouse_move(up,cx);
    drop(tree);
    assert.equal(state.get('codexy-projects').filed.h2,undefined,'dropped on its own project, it goes home');
    // Live sessions mix with a section's past ones.
    tree = flat(fresh.render(cx));
    hold(tree,'ag-t1');
    byId(tree,'history-l1').attrs.on_mouse_move(up,cx);
    drop(tree);
    assert.equal(state.get('codexy-projects').filedTabs.tab,'codex-s','a live session joins them');
    assert.deepEqual(state.get('codexy-projects').order.sessions.slice(-2),['tab','l1']);
    tree = flat(fresh.render(cx));
    const looseOrder = () => flat(byId(flat(fresh.render(cx)),'section-block-codex-s')).map(n=>n?.attrs?.id).filter(id=>id==='session-block-tab'||id==='history-l1');
    assert.deepEqual(looseOrder(),['session-block-tab','history-l1'],'above where it was dropped');
    hold(tree,'history-l1');
    byId(tree,'session-block-tab').attrs.on_mouse_move(up,cx);
    drop(tree);
    assert.deepEqual(looseOrder(),['history-l1','session-block-tab'],'and a past one above a live one');
    fresh.shownHistory['loose:codex-s'] = 0;
    tree = flat(fresh.render(cx));
    assert(byId(tree,'ag-t1')&&!byId(tree,'history-l1'),'the live one always shows, the limit is for past ones');
    byId(tree,'more-loose:codex-s').attrs.on_click({},cx);
    assert(byId(flat(fresh.render(cx)),'history-l1'),'Show more brings them');
    delete fresh.shownHistory['loose:codex-s'];
    const noneFiled = state.get('codexy-projects');noneFiled.filedTabs = {};state.set('codexy-projects',noneFiled);
    // A session under a project can't go under another: it resumes where it ran.
    tree = flat(fresh.render(cx));
    hold(tree,'history-h0');
    byId(tree,'project-block:/real/closed').attrs.on_mouse_move(up,cx);
    assert.equal(fresh.pointer.drop,null,'another project doesn\'t take it');
    drop(tree);
    // A section takes sessions among its own.
    hold(tree,'history-h0');
    byId(tree,'history-l1').attrs.on_mouse_move(up,cx);
    drop(tree);
    assert.equal(state.get('codexy-projects').filed.h0,'codex-s','dropped among a section\'s sessions, it joins them');
    assert.deepEqual(state.get('codexy-projects').order.sessions.slice(-2),['h0','l1']);
    state.set('codexy-projects',before);
  }

  // Native background workers have an exact session, original cwd and no shell.
  stateAtSend = 'blocked';
  const held = openChat(tree,'history-h1','do not answer a permission prompt');
  await settle();
  assert.deepEqual(launches.at(-1).slice(-3),['claude','--resume','h1']);
  assert(launches.at(-1).includes('herdr.space=a') && launches.at(-1).includes('/real/repo/sub'));
  assert.equal(sent.length,1);
  assert.equal(held.input.value(),'do not answer a permission prompt');
  assert(held.warning.includes('Not sent'));
  stateAtSend = 'idle'; leaveChat();
  openChat(tree,'history-h0');
  await settle();leaveChat();
  assert.deepEqual(launches.at(-1).slice(-3),['codex','resume','h0']);
  openChat(tree,'history-c1');
  await settle();leaveChat();
  assert(launches.at(-1).includes('herdr.space=spc1'));
  assert.equal(state.get('codexy-projects').membership.spc1,'codex-s');
  assert.equal(fired('space.rename').at(-1)[1].name,'Closed');
  const starts = launches.length;
  // Never a second copy: running here goes to that terminal and leaves the list.
  const tabs = fired('tab.new').length;
  running = {h2:[1,77]};
  openChat(tree,'history-h2');
  await settle();leaveChat();await fresh.sessions.readRunning(running);
  assert.equal(launches.length,starts);
  assert.equal(fired('pane.focus').at(-1)[1].terminal,'t1','already here: focus it');
  assert.equal(fired('tab.new').length,tabs,'and start nothing');
  tree = flat(fresh.render(cx));
  assert(!byId(tree,'history-h2'),'a session running here is a live row instead');
  // Running elsewhere: say so, and let the person decide.
  running = {h3:[500]};
  const outsideChat = openChat(tree,'history-h3');
  await settle();
  assert(outsideChat.outside);
  assert.equal(launches.length,starts);
  byId(flat(outsideChat.render(cx)),'another-app').attrs.on_click({},live);
  leaveChat();
  await fresh.sessions.readRunning(running);
  const warn = fired('overlay').at(-1)[1];
  assert.equal(warn.props.mode,'open-elsewhere');
  assert.equal(fired('tab.new').length,tabs,'nothing starts without an answer');
  tree = flat(fresh.render(cx));
  assert(byId(tree,'history-h2'),'it came back once it stopped running here');
  assert(tree.includes('History 3'),'a session open elsewhere stays listed');
  assert.equal(presence(byId(tree,'history-h3')), 'Open in another app');
  toggleActivity();
  assert.equal(presence(byId(flat(fresh.render(cx)),'activity-history-h3')), 'Open in another app');
  toggleActivity();
  inputProps = {...warn.props,overlay:'w'};
  const askPopup = screen();
  let askNodes = flat(askPopup.render(cx));
  assert(askNodes.includes('Open in another app'));
  byId(askNodes,'resume-cancel').attrs.on_click({},cx);
  assert.equal(fired('tab.new').length,tabs,'cancel starts nothing');
  byId(askNodes,'resume-anyway').attrs.on_click({},cx);
  assert.deepEqual(fired('tab.new').at(-1)[1].argv,['claude','--resume','h3'],'anyway does');
  assert.deepEqual(fired('close').slice(-2).map(x=>x[1]),['w','chat']);
  running = {};
  // No speculative launch if the open-session check failed.
  execStub = async () => { throw new Error('no python'); };
  const before = fired('tab.new').length;
  const failed = openChat(tree,'history-h5');
  await settle();
  assert(failed.warning && byId(flat(failed.render(cx)),'retry')); leaveChat();
  assert.equal(fired('tab.new').length,before);
  assert.equal(launches.length,starts);
  execStub = conversationExec;
  const previousHc = hcStub;
  {
    const beforeTerms = terms, saved = fresh.sessions.index.sessions.find(s=>s.id==='h0'), kind = saved.kind;
    saved.kind = 'agy';
    terms = [
      {address:'t1',state:'live',pid:1,foreground:{pid:11,argv:['agy']}},
      {address:'t3',state:'live',pid:3,foreground:{pid:33,argv:['claude','--resume','h1']}},
      {address:'t4',state:'live',pid:4},
      {address:'worker',state:'live',parent:'t1',pid:7}
    ];
    const reads = [];
    hcStub = async args => {
      if (args[0]!=='get') return previousHc(args);
      reads.push(args[1]);
      return {code:1};
    };
    running = {h0:[11,1],h1:[33,3]};
    await fresh.sessions.readRunning(running);
    assert.deepEqual(fresh.sessions.here,{h0:'t1',h1:'t3'},'one missing terminal cannot disconnect AGY and Claude');
    assert.deepEqual(reads,['t4'],'use native foreground data; skip detached workers');
    const linked = flat(fresh.render(cx));
    assert(!byId(linked,'history-h0') && !byId(linked,'history-h1'));
    for (const [id,address] of [['h0','t1'],['h1','t3']]) {
      const stale = openChat(tree,'history-'+id);
      await settle();
      assert.equal(stale.warning,null);
      assert.equal(fired('pane.focus').at(-1)[1].terminal,address);
      leaveChat();
    }
    const uncertain = openChat(tree,'history-h5');
    await settle();
    assert(uncertain.warning && byId(flat(uncertain.render(cx)),'retry'));
    assert.equal(launches.length,starts,'an incomplete lookup never authorizes a new process');
    leaveChat();
    terms = beforeTerms; saved.kind = kind; running = {};
  }
  execStub = regularExec;
  hcStub = async args => args[1] === 't1' ? {code:1} : previousHc(args);
  const pendingRead = fresh.sessions.readRunning({h2:[3]});
  const [closedTerm] = terms.splice(0, 1);
  await pendingRead;
  assert.equal(fresh.sessions.here.h2, 't3', 'closing one terminal during refresh does not hide the others');
  terms.unshift(closedTerm);
  hcStub = previousHc;
  await fresh.sessions.readRunning({});

  // The menus.
  inputProps = {mode:'closed-menu',overlay:'m',project:{folder:'/real/closed',name:'Closed'}};
  const closedPopup = screen();
  let menu = flat(closedPopup.render(cx));
  byId(menu,'move-projects').attrs.on_click({},cx);
  assert.equal(state.get('codexy-projects').places['/real/closed'],'projects','moves a closed project');
  menu = flat(closedPopup.render(cx));
  byId(menu,'open-project').attrs.on_click({},cx);
  assert.equal(fired('space.new').at(-1)[1].folder,'/real/closed');
  config = state.get('codexy-projects');delete config.adding;state.set('codexy-projects',config);
  byId(menu,'archive-project').attrs.on_click({},cx);
  assert.equal(state.get('codexy-projects').archived.projects['/real/closed'],true);
  inputProps = {};
  tree = flat(fresh.render(cx));
  assert(!byId(tree,'closed:/real/closed'),'an archived project leaves the list');
  assert(byId(tree,'section-archived'),'for the archive, folded');
  byId(tree,'section-archived').attrs.on_click({},cx);
  tree = flat(fresh.render(cx));
  const shelf = byId(tree,'closed:/real/closed');
  assert(shelf,'it opens to the project');
  shelf.attrs.on_hover(true,cx);
  tree = flat(fresh.render(cx));
  byId(tree,'unarchive-closed:/real/closed').attrs.on_click({},cx);
  assert.equal(state.get('codexy-projects').archived.projects['/real/closed'],false);
  shelf.attrs.on_hover(false,cx);
  tree = flat(fresh.render(cx));
  assert(byId(tree,'closed:/real/closed')&&!byId(tree,'section-archived'),'and back');

  // Archiving a session: here only, nothing asked of Codex or Claude.
  const external = () => calls.filter(c=>/^(tab|space|pane)\./.test(c[0])).length;
  let outside = external();
  const closedRow = byId(tree,'closed:/real/closed');
  if (!byId(tree,'history-c1')) { closedRow.attrs.on_click({},cx);tree = flat(fresh.render(cx)); }
  byId(tree,'history-c1').attrs.on_hover(true,cx);
  tree = flat(fresh.render(cx));
  byId(tree,'archive-c1').attrs.on_click({},cx);
  assert.equal(state.get('codexy-projects').archived.sessions.c1,true);
  assert.equal(external(),outside,'a closed session runs nothing to be archived');
  tree = flat(fresh.render(cx));
  assert.equal(tree.filter(n=>n==='In closed').length,1,'it leaves its project for the archive, not a second row');
  assert(byId(tree,'section-archived').items.flatMap(flat).includes('1'),'the archive counts it');
  assert(byId(tree,'history-c1'),'the archive stays as you left it, open');
  byId(tree,'history-c1').attrs.on_hover(true,cx);
  tree = flat(fresh.render(cx));
  assert(byId(tree,'archive-c1')&&tree.some(n=>n?.kind?.endsWith?.('unarchive.svg')),'the tool turns into unarchive');
  // Resuming takes it out of the archive.
  openChat(tree,'history-c1');
  await settle();leaveChat();
  hcStub = regularHc;
  assert.equal(state.get('codexy-projects').archived.sessions.c1,undefined,'back in use');
  assert.deepEqual(launches.at(-1).slice(-3),['codex','resume','c1']);
  config = state.get('codexy-projects');delete config.adding;state.set('codexy-projects',config);
  fresh.pointer.hovered = null;

  {
    const old = {list,terms,hcStub}, released = [], prior = fired('pane.close').length;
    const t = {address:'t1',pid:123,turn:1,name:'h0',labels:{[KEY]:'h0'},argv:['codex','resume','h0'],
      state:'live',reported:true,status:'idle',report:{app:'codex'}};
    terms = [t];
    list = [agentOf('t1','p1','tab','idle','History 0',ps[0].program,{since:1})];
    assert.equal(presence(byId(flat(fresh.render(cx)), 'history-h0')), 'Open in Herdr', 'a resumed session at its saved position is open');
    let screen = '› draft', runningTurn = 1, foreground = 123;
    hcStub = async args=>{
      if (args[0]==='kill') released.push(args[1]);
      return {code:0,stdout:JSON.stringify(args[0]==='read' ? {text:screen,complete:true}
        : {...t,rm:true,foreground:{pid:foreground},status:{app:'codex',state:'idle'},turn:runningTurn})};
    };
    const sweep = async n => { fresh.sessions.idleSweep(live,n*60000);await settle(); };
    await sweep(0);await sweep(30);
    assert.equal(released.length,0,'keep unsent drafts');
    screen = '› ';runningTurn = 2;
    await sweep(31);await sweep(61);
    assert.equal(released.length,0,'a new turn between checks cancels release');
    runningTurn = 1;foreground = 456;
    await sweep(62);await sweep(91);
    assert.equal(released.length,0,'before the deadline');
    await sweep(92);
    assert.equal(released.length,0,'another foreground process is protected');
    foreground = 123;
    await sweep(93);await sweep(123);
    assert.deepEqual(released,['t1']);
    assert.equal(fired('pane.close').length,prior,'never request closing a whole space');
    ({list,terms,hcStub}=old);
  }

  // An idle agent that's a known session can be archived, which ends it. One at work can't.
  fresh.sessions.here = {h6:'t4',h4:'t1'};fresh.sessions.sessionOf = {t4:'h6',t1:'h4'};fresh.sessions.running = {h6:[4],h4:[1]};
  const agentRow = address => byId(flat(fresh.render(cx)),`ag-${address}`);
  agentRow('t1').attrs.on_hover(true,cx);
  assert(!byId(flat(fresh.render(cx)),'archive-t1'),'not while it\'s working');
  agentRow('t1').attrs.on_hover(false,cx);
  agentRow('t3').attrs.on_hover(true,cx);
  assert(!byId(flat(fresh.render(cx)),'archive-t3'),'not a program the index doesn\'t know');
  agentRow('t3').attrs.on_hover(false,cx);
  agentRow('t4').attrs.on_hover(true,cx);
  byId(flat(fresh.render(cx)),'archive-t4').attrs.on_click({},cx);
  assert.equal(fired('pane.close').at(-1)[1].pane,'p4','its pane closes');
  assert.equal(state.get('codexy-projects').archived.sessions.h6,true);
  assert(!fresh.sessions.here.h6&&!fresh.sessions.sessionOf.t4&&!fresh.sessions.running.h6,'and it counts as closed at once');
  assert(state.get('codexy-projects').picks.sessions.h6,'it\'s kept, ticked or not');
  // The last pane of a space can't close, and the project shouldn't: a shell stays behind it.
  const allPanes = [...ps], order = () => calls.slice(mark).map(c=>c[0]).filter(n=>/^(tab|pane|space)\./.test(n));
  ps.length = 0;ps.push(allPanes[3]);
  fresh.sessions.here = {h6:'t4'};fresh.sessions.sessionOf = {t4:'h6'};fresh.sessions.running = {h6:[4]};
  let mark = calls.length;
  fresh.archiveLive({address:'t4',pane:'p4',tab:'split'});
  assert.deepEqual(order(),['tab.new','pane.close'],'a tab first, or the close fails');
  assert.deepEqual(calls.slice(mark)[0][1],{space:'a',folder:'/repo'});
  // In a space you aren't looking at, you stay where you are.
  sp[0].active = false;sp.push({id:'b',name:'B',machine:null,folder:'/b',active:true,tabs:[]});
  fresh.sessions.here = {h6:'t4'};fresh.sessions.sessionOf = {t4:'h6'};
  mark = calls.length;
  fresh.archiveLive({address:'t4',pane:'p4',tab:'split'});
  assert.deepEqual(order(),['tab.new','space.select','pane.close']);
  assert.equal(calls.slice(mark).find(c=>c[0]==='space.select')[1].id,'b');
  sp.pop();sp[0].active = true;
  ps.length = 0;ps.push(...allPanes);
  // Each agent archives its own session, with Codex's one process sitting under the first terminal.
  {
    const held = [100,10,1], before = JSON.parse(JSON.stringify(state.get('codexy-projects'))), wereDetails = details;
    const codexIn = (address, pid, fg, id) => ({ address, pid, cwd:'/real/repo', foreground:{ pid:fg, argv:['codex','resume',id] } });
    details = { t1:codexIn('t1',1,10,'h0'), t3:codexIn('t3',3,30,'h2'), t4:codexIn('t4',4,40,'h4') };
    await fresh.sessions.readRunning({ h0:held, h2:held, h4:held });
    assert.deepEqual(fresh.sessions.sessionOf,{ t1:'h0', t3:'h2', t4:'h4' },'every terminal knows its session');
    agentRow('t4').attrs.on_hover(true,cx);
    byId(flat(fresh.render(cx)),'archive-t4').attrs.on_click({},cx);
    const shelf = state.get('codexy-projects').archived.sessions;
    assert(shelf.h4&&!shelf.h0&&!shelf.h2,'and archives that one, not the first terminal\'s');
    agentRow('t4')?.attrs.on_hover(false,cx);
    details = wereDetails;
    state.set('codexy-projects',before);
  }
  fresh.sessions.here = {};fresh.sessions.sessionOf = {};fresh.sessions.running = {};fresh.pointer.hovered = null;

  // A new agent is looked for a few times, not forever.
  asked.length = 0;
  execStub = async (cmd,args) => { asked.push(args);return {code:0,stderr:'',stdout:JSON.stringify(args.at(-1)==='running'?running:index)}; };
  fresh.sessions.indexedAt = Date.now();
  for (let n = 0; n < 5; n++) fresh.sessions.refreshIfDue(live);
  await settle();
  const reads = asked.filter(a=>a.at(-1)!=='running').length;
  assert.equal(reads,3,'three tries each');
  fresh.sessions.indexedAt = 0;fresh.sessions.refreshIfDue(live);await settle();
  assert.equal(asked.filter(a=>a.at(-1)!=='running').length,4,'then only the slow refresh');

  // A background session a terminal only attaches to: Claude's own list carries its state.
  claudeExec = {code:0,stderr:'',stdout:JSON.stringify([
    {id:'c1',sessionId:'c1-full',kind:'background',state:'working'},
    {id:'c2',sessionId:'c2-full',kind:'background',state:'blocked'},
    {id:'c3',sessionId:'c3-full',kind:'background',state:'idle'},
    {id:'c4',sessionId:'c4-full',kind:'interactive',status:'busy'},
    {id:'c5',kind:'background',state:'working'},
  ])};
  assert.deepEqual(await fresh.sessions.readStates(), { 'c1-full':'working', 'c2-full':'blocked', 'c3-full':'idle' },
    'working, blocked and idle belong to a session; a bare busy and a missing id do not');
  claudeExec = {code:1,stderr:'claude: no such help',stdout:''};
  assert.deepEqual(await fresh.sessions.readStates(), {}, 'a CLI that fails is no state at all');
  claudeExec = {code:0,stdout:'[]',stderr:''};

  // Add project: open at once on what's known, then what's nearby as it's read.
  tree = flat(fresh.render(cx));
  addProject(homeSection(state.get(KEY)), fresh.sessions.index);
  const add = fired('overlay').at(-1)[1];
  assert.equal(add.props.mode,'add-project');
  assert.equal(add.props.section,'projects');
  assert.deepEqual(add.props.known[0],{folder:'/real/repo',name:'Repo'});
  let releaseLs;
  execStub = cmd => cmd==='ls' ? new Promise(done=>{ releaseLs = () => done({code:0,stderr:'',stdout:'nearby/\nrepo/\nnote.txt\n'}); }) : {code:0,stderr:'',stdout:'{}'};
  inputProps = {...add.props,overlay:'a'};
  const pendingLs = [];
  const adding = screen(Main, {...cx,spawn:fn=>{pendingLs.push(fn({notify(){}}));}});
  let addNodes = flat(adding.render(cx));
  assert(addNodes.includes('Repo')&&addNodes.includes('Closed'),'known folders need no disk');
  assert(addNodes.includes('Reading nearby folders…'),'and the slow part says so');
  assert(!byId(addNodes,'add-/real/nearby'));
  releaseLs();
  await Promise.all(pendingLs);
  addNodes = flat(adding.render(cx));
  assert(!addNodes.includes('Reading nearby folders…'));
  assert(byId(addNodes,'add-/real/nearby'),'folders beside an open project');
  assert(!byId(addNodes,'add-/real/note.txt'),'not its files');
  const spaceCount = fired('space.new').length;
  byId(addNodes,'add-/real/nearby').attrs.on_click({},cx);
  assert.deepEqual(fired('space.new').at(-1)[1],{name:'nearby',folder:'/real/nearby',machine:''},'a new folder opens as a project');
  assert.equal(fired('space.new').length,spaceCount+1);
  assert.equal(state.get('codexy-projects').adding['/real/nearby'],'projects','in that section');
  assert.equal(fired('close').at(-1)[1],'a');
  config = state.get('codexy-projects');delete config.adding;config.membership.a='codex-s';state.set('codexy-projects',config);
  // An open project is only filed here, however its folder is spelled.
  byId(addNodes,'add-/real/repo').attrs.on_click({},cx);
  assert.equal(state.get('codexy-projects').membership.a,'projects');
  assert.equal(fired('space.new').length,spaceCount+1,'no second space');
  assert.equal(fired('space.select').at(-1)[1].id,'a');
  inputValue = 'clos';
  addNodes = flat(adding.render(cx));
  assert(byId(addNodes,'add-/real/closed')&&!byId(addNodes,'add-/real/nearby'),'typing filters');
  adding.chooseFirst();
  assert.equal(fired('space.new').at(-1)[1].folder,'/real/closed','Enter takes the first');
  config = state.get('codexy-projects');delete config.adding;state.set('codexy-projects',config);
  inputValue = '';
  addNodes = flat(adding.render(cx));
  // Anything else goes through the system panel, run by the sidebar since a closed dialog's tasks stop.
  const picked = [];
  pickStub = async spec => { picked.push(spec);return '/elsewhere/other'; };
  byId(addNodes,'add-browse').attrs.on_click({},cx);
  assert.equal(picked.length,0,'the dialog doesn\'t open it itself');
  assert.equal(fired('codexy-projects.browse').length,1);
  inputProps = {};
  const chosen = state.get('codexy-projects');chosen.browsing='codex-s';state.set('codexy-projects',chosen);
  fresh.browse(live);
  assert.equal(fresh.choosingFolder,true);
  await settle();
  assert.equal(fresh.choosingFolder,false);
  assert.equal(picked.length,1);
  assert.equal(state.get('codexy-projects').adding['/elsewhere/other'],'codex-s');
  assert.equal(state.get('codexy-projects').browsing,undefined,'the section is used once');
  config = state.get('codexy-projects');delete config.adding;config.membership.a='codex-s';state.set('codexy-projects',config);
  pickStub = async () => null;
  fresh.browse(live);await settle();
  assert.equal(fired('space.new').at(-1)[1].folder,'/elsewhere/other','a cancelled panel adds nothing');
  execStub = async (cmd,args) => ({code:0,stderr:'',stdout:JSON.stringify(args.at(-1)==='running'?running:index)});

  // An open project moved by hand keeps that place when it closes.
  config = state.get('codexy-projects');config.membership.a='projects';state.set('codexy-projects',config);
  fresh.render(cx);
  assert.equal(state.get('codexy-projects').places['/real/repo'],'projects');

  inputProps = {mode:'sort',overlay:'s'};
  const sortPopup = screen();
  menu = flat(sortPopup.render(cx));
  byId(menu,'import-choose').attrs.on_click({},cx);
  assert.equal(calls.filter(c=>c[0]==='codexy-projects.import').length,1,'the popup asks the sidebar for the dialog');
  byId(menu,'clear-import').attrs.on_click({},cx);
  assert.equal(calls.filter(c=>c[0]==='codexy-projects.clear-import').length,1);
  inputProps = {};
  fresh.clearAll();
  tree = flat(fresh.render(cx));
  assert(byId(workspaceMenu(),'import-sessions'),'removed: Import is still in the menu');
  assert(!byId(tree,'history:a'));
  assert(!tree.includes('比赛'),'imported sections leave');
  console.log('Import dialog, Add project, archive, closed projects, history, resume, live and elsewhere sessions, menus and removal passed.');
}

// Closing a native tab removes its processes, not the conversations we saw there.
{
  inputProps = {}; width = 360; state.clear(); store.clear();
  const folder = '/repo', read = () => state.get(KEY);
  const cfg = defaults();
  cfg.sections.push({id:'desk',name:'Desk'},{id:'later',name:'Later'});
  cfg.membership.a = 'desk';
  cfg.filed = {other:'later'};
  cfg.picks = {projects:{},sessions:{other:true, left:true}};
  state.set(KEY,cfg);
  const saved = (id,kind,project=folder) => ({id,kind,cwd:folder,project,title:'Saved '+id,at:100});
  const index = {projects:[{folder,name:'Repo'},{folder:'/elsewhere',name:'Other'}],sections:[],links:{},
    sessions:[saved('first','claude'),saved('left','pi'),saved('right','agy'),saved('other','codex'),
      saved('last','codex','/elsewhere'),saved('unrelated','claude')],running:{first:[1],left:[3],right:[4]}};
  sp.splice(0,sp.length,{id:'a',folder,name:'Repo',active:true,tabs:[{id:'one',named:true,name:'My notes',changed_at:500},{id:'pair',panes:2},{id:'last-tab'},{id:'shell'}]});
  ps.splice(0,ps.length,...['one','shell','pair','pair','last-tab'].map((tab,i)=>({tab,terminal:'t'+(i+1),pane:'p'+(i+1),cwd:folder})));
  terms = ps.map((p,i)=>({address:p.terminal,state:'live',pid:i+1,foreground:{pid:i+1,argv:[['claude','zsh','pi','agy','codex'][i]]}}));
  list = ps.filter(p=>p.tab!=='shell').map(p=>agentOf(p.terminal,p.pane,p.tab,'idle','Live '+p.terminal,{name:'Agent',agent:true}));
  const mount = () => {const v = screen();v.shown.add('a');return v;};
  let side=mount();
  side.sessions.setIndex(index);await side.sessions.readRunning(index.running);
  const draw = () => flat(side.render(cx));
  const section = id => flat(byId(draw(),'section-block-'+id));
  const close = tab => {
    const gone = new Set(ps.filter(p=>p.tab===tab).map(p=>p.terminal));
    ps.splice(0,ps.length,...ps.filter(p=>p.tab!==tab));
    terms=terms.filter(k=>!gone.has(k.address));list=list.filter(a=>a.tab!==tab);
    sp[0].tabs=sp[0].tabs.filter(t=>t.id!==tab);
    if (!sp[0].tabs.length) sp.pop();
    return draw();
  };
  draw();
  const before=structuredClone(read().picks);
  SectionTabs.open('one');SectionTabs.visibility('one').toggle();draw();
  assert.deepEqual(read().picks,before,'hiding a tab cannot select history');
  close('shell');
  assert.deepEqual(read().picks,before,'a shell in the same folder has no conversation');
  ps.splice(ps.findIndex(p=>p.tab==='one'),1);draw();
  assert.deepEqual(read().picks,before,'a pane can go away before the native tab');
  const first=byId(close('one'),'history-first');
  assert(first,'closing an unimported local agent keeps a resumable history row in its project');
  assert(flat(first).includes('My notes'),'the name given to a single session stays visible');
  assert.equal(presence(first),undefined,'closed history is not marked open');
  assert(byId(flat(byId(draw(),'project-block:/repo')),'history-first'));
  assert(!read().picks.sessions.unrelated,'no folder-wide import');
  side.pointer.placeSession({kind:'tab',id:'pair'},'later',['other','pair']);draw();
  assert(!read().picks.sessions.right,'before native confirmation nothing new is selected');
  close('pair');
  assert.deepEqual(section('later').filter(n=>n?.attrs?.id?.startsWith('history-')).map(n=>n.attrs.id),
    ['history-other','history-left','history-right'],'the split tab gives its section and position to both conversations');
  assert(!read().filedTabs.pair);
  assert.deepEqual(read().order.sessions,['other','left','right']);
  side=mount();
  assert(byId(section('later'),'history-right'),'reloading the sidebar preserves the new section');
  const k={address:'t6',name:'right',state:'live',argv:['agy','--conversation','right'],labels:{[KEY]:'right'}};
  terms.push(k);sp[0].tabs.push({id:'reopened',panes:1});
  ps.push({tab:'reopened',terminal:'t6',pane:'p6',cwd:folder});
  list.push(agentOf('t6','p6','reopened','idle','Right',{name:'AGY',agent:true}));
  assert.equal(presence(byId(section('later'),'history-right')),'Open in Herdr');
  assert.equal(draw().filter(n=>n?.attrs?.id==='history-right').length,1);
  close('reopened');
  assert.equal(presence(byId(section('later'),'history-right')),undefined,'closing again leaves one saved row');
  const latest={...index, running:{last:[5]}};
  execStub=async ()=>({code:0,stdout:JSON.stringify(latest)});
  assert(!side.sessions.sessionOf.t5,'a newly started CLI has not been indexed yet');
  const requestClose = async (id, duringRead) => {
    let task;
    side.sessions.refreshIndex({...cx,spawn:fn=>{task=fn(cx);}},id);
    duringRead?.();
    await task;
  };
  const count=fired('tab.close').length;
  const readOK=execStub;
  Object.assign(terms.find(t=>t.address==='t5'),{turn:0,reported:true});
  execStub=async()=>({code:0,stdout:JSON.stringify(index)});
  await requestClose('last-tab');
  assert.equal(fired('tab.close').length,count,'a resumed agent may report zero turns even with existing history');
  assert.equal(fired('overlay').at(-1)[1].mod,'confirm');
  execStub=async()=>({code:1,stdout:'',stderr:'Temporary read error'});
  await requestClose('last-tab');
  assert.equal(fired('tab.close').length,count,'a failed source read must not silently discard an unselected conversation');
  const warning=fired('overlay').at(-1)[1];
  assert.equal(warning.mod,'confirm');
  assert.deepEqual(warning.props.command,{name:'tab.close',args:{id:'last-tab'}},'an explicit close is still available for this tab only');
  execStub=readOK;
  await requestClose('last-tab',()=>{ps[0].terminal='replacement';});
  assert.equal(fired('tab.close').length,count,'a refresh must not close a replacement terminal');
  ps[0].terminal='t5';
  const beforeCancel=structuredClone(read());
  inputProps={mode:'tab-menu',overlay:'menu',target:{id:'last-tab',space:'a'}};
  const menu = screen();
  byId(flat(menu.render(cx)),'close-session').attrs.on_click({},cx);
  inputProps={};
  assert.equal(fired('codexy-projects.close-session-last-tab').length,1);
  await requestClose('last-tab');draw();
  assert.equal(side.sessions.sessionOf.t5,'last','refresh the identity of a new agent before closing');
  assert.deepEqual(fired('tab.close').at(-1),['tab.close',{id:'last-tab'}]);
  assert.deepEqual(read(),beforeCancel,'cancelling native confirmation keeps the project intact');
  // A hidden window can finish loading its index without rendering a frame before native close.
  side=mount();
  await requestClose();
  close('last-tab');
  const closed=section('desk');
  assert(byId(closed,'closed:/repo') && byId(closed,'history-last') && byId(closed,'history-first'),
    'last tab: the project stays expanded in its own section even when Codex assigned the thread elsewhere');
  byId(closed,'history-last').attrs.on_click({},cx);
  const props=fired('overlay').at(-1)[1].props;
  assert.deepEqual(props.spec.commands[0][1].argv,['codex','resume','last']);
  assert.equal(props.spec.adding[folder],'desk');
  side.clearAll();
  assert(!byId(draw(),'history-first'),'clearing the selection still works');
}

// Restarted tabs can keep the name of a conversation they no longer show.
{
  inputProps={}; state.clear(); store.clear(); inputValue='';
  const cfg=defaults(), cwd='/repo';
  const saved=(n,title)=>({id:String(n).repeat(8)+'-aaaa-4222-8888-00000000000'+n,kind:'codex',title,cwd,project:cwd,at:200,cliCreated:150});
  const digest=saved(1,'Morning digest'), fix=saved(2,'Repair the sidebar'), fresh=saved(3,'Remove demo extension');
  const name=digest.id.replaceAll('-',''), tab='tb'+name, program={key:'codex',name:'Codex',agent:true,icon:'icons/codex.svg'};
  const index={sessions:[digest,fix,fresh],projects:[{folder:cwd,name:'Repo'}],sections:[],links:{},running:{[fix.id]:[11,1]}};
  cfg.picks={projects:{[cwd]:true},sessions:{[digest.id]:true,[fix.id]:true}};
  cfg.sections.push({id:'later',name:'Later'});
  state.set(KEY,cfg);
  sp.splice(0,sp.length,{id:'a',folder:cwd,name:'Repo',tabs:[{id:tab,named:true,name:digest.title,panes:1},{id:'new',named:true,name:'Codex',panes:1}]});
  ps.splice(0,ps.length,...[fix,fresh].map((s,i)=>({tab:i?'new':tab,terminal:'t'+(i+1),pane:'p'+(i+1),cwd,title:s.title+' | Repo',program})));
  list=ps.map(p=>agentOf(p.terminal,p.pane,p.tab,'idle',p.title,program));
  terms=ps.map((p,i)=>({address:p.terminal,pid:i+1,created_ms:100,state:'live',reported:true,turn:2,status:'idle',report:{app:'codex'},
    argv:['zsh','-l'],title:p.title,cwd,foreground:{pid:i+11,argv:['codex','--no-daemon',...(i?[]:['resume',fix.id])]}}));
  Object.assign(terms[0],{name,labels:{[KEY]:digest.id,'herdr.tab':tab}});
  const side = screen();side.shown.add('a');side.sessions.setIndex(index);
  await side.sessions.readRunning(index.running);
  const draw=()=>flat(side.render(cx));
  let tree=draw();
  assert.equal(tree.filter(x=>x===digest.title).length,1,'the old tab name must not impersonate the saved session');
  assert(flat(byId(tree,'ag-t1')).includes(fix.title));
  assert.equal(presence(byId(tree,'history-'+digest.id)),undefined);
  assert.equal(presence(byId(tree,'ag-t1')),'Open in Herdr');
  assert.equal(state.get(KEY+'.bindings').t2.sid,fresh.id,'an idle CLI without a file descriptor can be restored');
  const detail=terms[1].foreground;
  terms[1].foreground=null;
  hcStub=async()=>({code:1});
  await side.sessions.readRunning(index.running);draw();
  assert.equal(side.sessions.sessionOf.t2,fresh.id,'a failed detail read must not discard a verified ID from the same terminal');
  terms[1].foreground=detail;
  SectionTabs.open(tab);
  inputProps={mode:'section-tabs'};
  const strip = screen();
  const stored = store.get('import');store.delete('import');
  assert(flat(byId(flat(strip.render(cx)),'tab-'+tab)).includes(fix.title),'the strip has its own local storage');
  store.set('import',stored);inputProps={};
  toggleActivity();
  assert(flat(byId(draw(),'activity-agent-t1')).includes(fix.title));
  toggleActivity();
  sp[0].tabs[0].name='My manual name';
  assert(flat(byId(draw(),'ag-t1')).includes('My manual name'));
  assert.deepEqual(state.get(KEY+'.linkedTitles'),{});
  sp[0].tabs[0].name=digest.title;
  side.pointer.placeSession({kind:'tab',id:'new'},'later',['new']);draw();
  terms[1].title='';
  await side.sessions.readRunning(index.running);draw();
  sp[0].tabs.pop();terms.pop();ps.pop();list.pop();tree=draw();
  assert(byId(flat(byId(tree,'section-block-later')),'history-'+fresh.id),'keep verified history through a transient lookup gap');
  assert.equal(state.get(KEY).kept[fresh.id].name,undefined);

  const launched=[],sent=[],pending=[];
  const live={...cx,spawn:fn=>pending.push(fn(live)),sleep:async()=>{}};
  const settle=async()=>{while(pending.length)await pending.shift();};
  execStub=async(_cmd,args)=>({code:0,stdout:JSON.stringify(args.at(-1)==='running'?index.running:args[2]==='preview'?[]:index)});
  hcStub=async args=>{
    if(args[0]==='run'){
      launched.push(args);
      const labels=Object.fromEntries(args.flatMap((x,i)=>x==='--label'?[args[i+1].split('=')]:[]));
      const argv=args.slice(args.indexOf('--')+1);
      terms.push({address:'t3',name:args[args.indexOf('--name')+1],state:'live',labels,argv,reported:true,status:'idle',report:{app:'codex'},pid:3,turn:0,cwd});
      ps.push({terminal:'t3',pane:'p3',tab:labels['herdr.tab'],program});
      return {code:0,stdout:'{"address":"t3"}'};
    }
    if(args[0]==='send')sent.push(args);
    const k=terms.find(k=>k.address===args[1]);
    return {code:0,stdout:JSON.stringify({...k,status:{app:'codex',state:'idle'}})};
  };
  byId(tree,'history-'+digest.id).attrs.on_click({},live);
  inputProps={...fired('overlay').at(-1)[1].props,overlay:'chat'};
  const chat = screen(Main, live);await settle();
  assert.equal(launched.length,1);
  assert.notEqual(terms[1].name,name,'the old terminal still reserves this core name');
  assert.notEqual(ps[1].tab,tab,'the new session must get a different native tab too');
  assert.equal(managedId(terms[1]),digest.id);
  assert.equal(chat.owner,3);
  index.running={[fix.id]:[11,1],[fresh.id]:[3]};
  terms[1].title=fresh.title+' | Repo';
  inputValue='do not send to another thread';
  chat.submitTurn(inputProps,live);await settle();
  assert(!sent.length && chat.warning.includes('Not sent'),'check the current owner, not just the process and old arguments');
  inputValue='';inputProps={};ps.pop();terms.pop();
  draw();
  sp[0].tabs=[];ps.length=0;terms=[];list=[];draw();
  assert.equal(state.get(KEY).kept[fix.id].name,undefined,'do not persist an automatic title as a user alias');
}

// Git: from the refs alone. Walking the tree took minutes on a big repo on a slow disk.
{
  const seen = [];
  const answers = {
    'rev-parse --show-toplevel':{code:0,stdout:'/work/app\n',stderr:''},
    'rev-parse --path-format=absolute --git-common-dir':{code:0,stdout:'/work/app/.git\n',stderr:''},
    'symbolic-ref -q --short HEAD':{code:0,stdout:'main\n',stderr:''},
    'rev-list --left-right --count HEAD...@{upstream}':{code:0,stdout:'2\t5\n',stderr:''},
  };
  execStub = async (cmd,args) => { seen.push(args.join(' '));return answers[args.join(' ')] ?? {code:1,stdout:'',stderr:'unexpected'}; };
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
  console.log('Git: refs only, worktrees, detached and no upstream, and no repo passed.');
}
