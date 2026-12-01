import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as model from '../mods/codexy-projects/model.mjs';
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
      else if (key === 'child') data.items.push(args[0]);
      else if (key === 'children') data.items.push(...args[0]);
      else {
        if (key === 'text_color') assert.match(args[0], /^#[\da-f]+$/i);
        data.attrs[key] = args.length === 1 ? args[0] : args;
      }
      return proxy;
    };
  }});
  return proxy;
}
const input = { value:()=>inputValue, on(){}, focus(){}, set_selected_range(){} };
let inputValue = '';
const env = { View:class {}, div:()=>element('div'),svg:path=>element(path),image:path=>element(path),v_flex:()=>element('column'),h_flex:()=>element('row'),
  spaces:()=>sp,panes:()=>ps,agents:()=>list,terminals:()=>terms,focused:()=>({agent:'t1'}),setAgentOrder:order=>calls.push(['order',order]),machines:()=>[{name:null,layout:'ready'}],theme:()=>colors,
  run:(...args)=>calls.push(args),shared:key=>state.has(key)?JSON.parse(JSON.stringify(state.get(key))):undefined,setShared:(key,value)=>state.set(key,value),props:()=>inputProps,
  openOverlay:spec=>calls.push(['overlay',spec]),closeOverlay:id=>calls.push(['close',id]),layout:()=>({id:'sidebar',size:{px:width}}),
  window:()=>({active:true,platform:'macos'}),home:()=>'/home/me',exec:(cmd,...args)=>cmd==='claude'?Promise.resolve(claudeExec):execStub(cmd,...args),hc:(...args)=>hcStub(...args),watchFolder:()=>{},pickFolder:(...args)=>pickStub(...args),notify:spec=>calls.push(['notify',spec]),nextCommand:()=>{},readTextFile:()=>{},appHome:()=>'/home',
  InputState:{new:()=>input},Input:{new:()=>element('input')},
  localStorage:{getItem:key=>store.get(key)??null,setItem:(key,value)=>store.set(key,value),removeItem:key=>store.delete(key)}, ...model };
function load(file, name, extra={}) {
  const source = readFileSync(new URL(file, import.meta.url),'utf8').replace(/^import .*;\n/gm,'').replace(/export default class/g,'class').replace(/export function/g,'function').replace(/export const/g,'const');
  const bindings = {...env,...extra};
  delete bindings.localStorage;
  return Function('localStorage',...Object.keys(bindings), source + `\nreturn ${name};`)(env.localStorage,...Object.values(bindings));
}
const Support = load('../mods/codexy-projects/support.js','Spaces');
const Main = load('../mods/codexy-projects/main.js','ProjectsSidebar',{ProjectSupport:Support});
const cx = {focus_handle:()=>({focus(){}}),timer:{every(){},after(){}},spawn(){},notify(){},stop_propagation(){}};
const flat = node => typeof node === 'object' && node ? [node,...node.items.flatMap(flat)] : [node];
const byId = (nodes, id) => nodes.find(n => n?.attrs?.id === id);
const fired = name => calls.filter(c => c[0] === name);
const view = new Main();view.init({},cx);
state.set('space.colors',{a:'ansi6'});
view.git[JSON.stringify([null,'/repo'])] = {name:'repo',branch:'feature/login',ahead:2,behind:1,repo:JSON.stringify([null,'/repo/.git']),linked:false};

// Nonempty project, no agents: the plain session rows and the empty-state hint.
let nodes = flat(view.render(cx));
assert(nodes.includes('New section'));
assert(nodes.includes('Machines & worktrees'));
assert(nodes.includes('Schedules'), 'the row that opens the schedules mod');
assert(nodes.includes('Fix login'));
assert(nodes.includes('↑2'));
assert(nodes.includes('↓1'));
assert(nodes.some(n=>n?.kind==='icons/codex.svg'));
assert(nodes.some(n=>typeof n==='string'&&n.startsWith('Agents appear under')),'hint when no agent reports yet');
console.log('Project tree: icons, live titles, Git counters and empty hint passed.');

// The Agents panel's functions, in the tree.
list = fullList();
terms = [{address:'kid',parent:'t1',state:'live',status:'working',name:'review-worker',program:ps[0].program},{address:'grand',parent:'kid',state:'live',status:'error',name:'helper',program:ps[2].program}];
nodes = flat(view.render(cx));
assert(!nodes.includes('Agents'),'no separate Agents panel heading');
assert.deepEqual(fired('order').at(-1)[1],['t1','t3','t4'],'agent.next follows the tree');
assert(byId(nodes,'ag-t1'),'a lone agent is its session row');
assert(byId(nodes,'session-split')&&byId(nodes,'ag-t3')&&byId(nodes,'ag-t4'),'several agents in a session get a row each');
assert(byId(nodes,'session-shell'),'a shell session stays a plain row');
// A session a terminal only attaches to: Herdr reports no agent, so the row takes Claude's state.
view.sessionOf = { t2:'sAttached' };view.states = { sAttached:'working' };
assert(flat(byId(flat(view.render(cx)),'session-shell')).some(n=>n?.kind==='mods/workspace-chrome/spinner.svg'),'an attached session still shows it is working');
view.states = { sAttached:'blocked' };
assert(flat(byId(flat(view.render(cx)),'session-shell')).includes('Needs you'),'and when it wants something');
view.sessionOf = {};view.states = {};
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
assert(byId(nodes,'pin-t1'));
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
const sortMenu = new Main();sortMenu.init({},cx);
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
assert.equal(view.drag,null);
assert.equal(state.get('codexy-projects').membership.a,undefined,'pressed and released: nothing moves');
assert.equal(fired('space.move').length,moves);
press(dragNodes,'project-a');
byId(dragNodes,'project-block:b').attrs.on_mouse_move(upper,cx);
byId(dragNodes,'codexy-projects').attrs.on_hover(false,cx);
assert.equal(view.drag,null,'leaving the sidebar cancels a drag');
assert.equal(view.drop,null);
press(dragNodes,'project-a');
byId(dragNodes,'project-block:b').attrs.on_mouse_move(upper,cx);
byId(dragNodes,'project-block:a').attrs.on_mouse_move(upper,cx);
assert.equal(view.drop,null,'back over itself: nowhere to go');
byId(dragNodes,'codexy-projects').attrs.on_mouse_up[1]({},cx);
assert.equal(view.drag,null,'released outside the list: over');
dragNodes = flat(view.render(cx));
byId(dragNodes,'project-a').attrs.on_click({},cx);
assert.equal(fired('space.select').at(-1)[1].id,'a','a click still selects');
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
assert.equal(view.drop,null,'a section over itself goes nowhere');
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
assert.equal(view.drop,null,'a live session stays in its project');
release(dragNodes);
sp.pop();
// Or straight into a section, out of any project: the row moves, the tab stays in its space.
state.set('codexy-projects',{...state.get('codexy-projects'),membership:{b:'work'},order:{}});
dragNodes = flat(view.render(cx));
const tabMovesBefore = fired('tab.move').length;
press(dragNodes,'ag-t1');
byId(dragNodes,'section-work').attrs.on_mouse_move(upper,cx);
assert.equal(view.drop.key,'head:work','the heading lights up');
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
assert.equal(view.drop,null,'another project doesn\'t take it');
byId(dragNodes,'project-block:a').attrs.on_mouse_move(upper,cx);
release(dragNodes);
assert.equal(state.get('codexy-projects').filedTabs.tab,undefined,'its own project takes it back');
dragNodes = flat(view.render(cx));
assert(byId(flat(byId(dragNodes,'project-block:a')),'ag-t1'));
press(dragNodes,'session-shell');
byId(dragNodes,'session-block-split').attrs.on_mouse_move(upper,cx);
assert.equal(view.drop,null,'filed, it has no place among its project\'s rows but the project itself');
byId(dragNodes,'codexy-projects').attrs.on_mouse_up[1]({},cx);
// Priority: a section still takes it, but the order there isn't the pointer's.
state.set('codexy-projects',{...state.get('codexy-projects'),sort:'priority'});
dragNodes = flat(view.render(cx));
press(dragNodes,'ag-t1');
byId(dragNodes,'session-block-shell').attrs.on_mouse_move(upper,cx);
assert.equal(view.drop,null,'no line among ranked sessions');
byId(dragNodes,'section-work').attrs.on_mouse_move(upper,cx);
release(dragNodes);
assert.equal(state.get('codexy-projects').filedTabs.tab,'work','the heading still takes it');
// The section gone, they go home.
inputProps = {mode:'section-menu',section:'work',name:'Work',overlay:'sm'};
const withFiled = new Main();withFiled.init({},cx);
byId(flat(withFiled.render(cx)),'remove-section').attrs.on_click({},cx);
inputProps = {};
dragNodes = flat(view.render(cx));
assert(byId(flat(byId(dragNodes,'project-block:a')),'ag-t1'),'its section removed, it\'s back in its project');
state.set('codexy-projects',{...state.get('codexy-projects'),sort:'manual',sections:[{id:'projects',name:'Projects'},{id:'work',name:'Work'}],membership:{b:'work'},filedTabs:{},order:{}});

// Priority sets the order: drags only file.
state.set('codexy-projects',{...state.get('codexy-projects'),sort:'priority'});
dragNodes = flat(view.render(cx));
press(dragNodes,'session-split');
byId(dragNodes,'session-block-tab').attrs.on_mouse_move(upper,cx);
assert.equal(view.drop,null,'priority: sessions keep their rank');
release(dragNodes);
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
let sectionMenu = new Main();sectionMenu.init({},cx);
let sectionItems = flat(sectionMenu.render(cx));
assert(sectionItems.includes('Its projects go to Work.'),'it says where they go');
byId(sectionItems,'remove-section').attrs.on_click({},cx);
assert.deepEqual(state.get('codexy-projects').sections.map(s=>s.id),['work'],'Projects can go');
inputProps = {mode:'section-menu',section:'work',name:'Work',overlay:'sm'};
sectionMenu = new Main();sectionMenu.init({},cx);
sectionItems = flat(sectionMenu.render(cx));
assert(!byId(sectionItems,'remove-section'),'the last section can\'t');
assert(sectionItems.some(n=>typeof n==='string'&&n.startsWith('The last section stays')),'and says why');
inputProps = {};
dragNodes = flat(view.render(cx));
assert(byId(dragNodes,'section-work')&&byId(dragNodes,'project-a'),'with Projects gone, its projects show in the section left');
byId(dragNodes,'global-add-project').attrs.on_click({},cx);
assert.equal(fired('overlay').at(-1)[1].props.section,'work','and new ones go there');
state.set('codexy-projects',{...state.get('codexy-projects'),sections:[{id:'projects',name:'Projects'},{id:'work',name:'Work'}]});

// Menus: project menu with keyboard; section dialog validates its name.
inputProps = {mode:'project-menu',project:'a',overlay:'menu'};
const popup = new Main();popup.init({},cx);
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
const dialog = new Main();dialog.init({},cx);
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

// Rail: number list from the clone, agents, and the way back out on macOS.
width=76;state.set('sidebar.width',319);
nodes = flat(view.render(cx));
assert(byId(nodes,'space-a'),'project rail');
assert(byId(nodes,'rail-t3'),'agents stay on the rail');
byId(nodes,'rail-t3').attrs.on_click({},cx);
assert.equal(fired('pane.focus').at(-1)[1].pane,'p3');
byId(nodes,'rail-expand').attrs.on_click({},cx);
assert.deepEqual(fired('layout.resize').at(-1)[1],{id:'sidebar',px:319},'the rail can always unfold');
assert.deepEqual(fired('order').at(-1)[1].length,3,'agent order is still set on the rail');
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
  state.set('codexy-projects',{...model.defaults(),folders:{a:'/link/repo'},agentsInTree:true});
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
  const fresh = new Main();fresh.init({},cx);
  fresh.refreshIndex(live);
  await settle();
  assert.deepEqual(asked[0].slice(0,2),['python3','-I'],'the store is read with the isolated interpreter');
  assert(asked[0][2].endsWith('mods/codexy-projects/importer.py'));
  fresh.git[JSON.stringify([null,'/repo'])] = {name:'repo',branch:'b',repo:'r',linked:false};
  let tree = flat(fresh.render(cx));
  assert(!byId(tree,'history:a')&&!byId(tree,'closed:/real/closed')&&!tree.includes('比赛'),'reading the index brings nothing in');
  assert(!byId(tree,'section-archived'),'nothing to archive yet');
  byId(tree,'import-sessions').attrs.on_click({},live);
  assert.deepEqual(fired('overlay').at(-1)[1].props,{mode:'import'},'the way in asks first');
  assert.equal(state.get('codexy-projects').imports,undefined,'and changes nothing by itself');

  // The dialog: nothing ticked, each level on its own.
  inputProps = {mode:'import',overlay:'i'};
  asked.length = 0;
  const picking = new Main();picking.init({},live);
  let dialog = flat(picking.render(cx));
  assert(dialog.includes('Reading Codex and Claude…'),'opens before the index is read');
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
  const reopened = new Main();reopened.init({},live);await settle();
  assert.deepEqual(reopened.picks.sections,{'codex-s':true});
  assert.equal(Object.keys(reopened.picks.sessions).length,9);
  assert(flat(reopened.render(cx)).find(n=>n?.attrs?.id==='picker-apply').items.includes('Apply'));
  // The store unreadable: the dialog says so.
  execStub = async () => ({code:1,stderr:'Traceback\nboom',stdout:''});
  const broken = new Main();broken.init({},live);await settle();
  assert(flat(broken.render(cx)).some(n=>typeof n==='string'&&/Could not read Codex and Claude.*boom/.test(n)),'a failed read says why');
  execStub = async (cmd,args) => { asked.push([cmd,...args]);return {code:0,stderr:'',stdout:JSON.stringify(args.at(-1)==='running'?running:index)}; };
  inputProps = {};

  tree = flat(fresh.render(cx));
  assert(byId(tree,'import-sessions'),'the import row stays: more can come in any time');
  assert(tree.includes('比赛'));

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
  // An open project keeps its history folded, so its agents stay in view.
  assert(byId(tree,'history:a'),'history folds under the open project');
  assert(!byId(tree,'history-h0'));
  byId(tree,'history:a').attrs.on_click({},cx);
  tree = flat(fresh.render(cx));
  assert(byId(tree,'history-h4')&&!byId(tree,'history-h5'),'five first');
  assert(tree.includes('Show 2 more'));
  byId(tree,'more-history:a').attrs.on_click({},cx);
  tree = flat(fresh.render(cx));
  assert(byId(tree,'history-h6')&&!byId(tree,'more-history:a'),'the rest on request');
  assert(tree.some(n=>n?.kind==='icons/claude.svg')&&tree.some(n=>n?.kind==='icons/codex.svg'),'each with its own icon');

  // Closed projects and sessions drag too.
  {
    const up = {local_position:{x:5,y:5},bounds:{x:0,y:0,width:300,height:30}}, down = {local_position:{x:5,y:25},bounds:{x:0,y:0,width:300,height:30}};
    const before = JSON.parse(JSON.stringify(state.get('codexy-projects')));
    const hold = (nodes, id) => byId(nodes,id).attrs.on_mouse_down[1]({},cx);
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
    // Within History.
    tree = flat(fresh.render(cx));
    hold(tree,'history-h0');
    byId(tree,'history-h1').attrs.on_mouse_move(down,cx);
    tree = flat(fresh.render(cx));
    assert(byId(tree,'history-h1').items.some(n=>n?.attrs?.absolute!==undefined&&n.attrs.bottom===0),'the line under the row');
    drop(tree);
    assert.deepEqual(state.get('codexy-projects').order.sessions.slice(0,3),['h1','h0','h2'],'sessions in a project reorder');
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
    assert.equal(fresh.drop,null,'another project doesn\'t take it');
    drop(tree);
    // A section takes sessions among its own.
    hold(tree,'history-h0');
    byId(tree,'history-l1').attrs.on_mouse_move(up,cx);
    drop(tree);
    assert.equal(state.get('codexy-projects').filed.h0,'codex-s','dropped among a section\'s sessions, it joins them');
    assert.deepEqual(state.get('codexy-projects').order.sessions.slice(-2),['h0','l1']);
    state.set('codexy-projects',before);
  }

  // Resuming: a tab in the open project, in the folder it ran in.
  byId(tree,'history-h1').attrs.on_click({},live);
  await settle();
  assert.deepEqual(fired('tab.new').at(-1)[1],{space:'a',folder:'/real/repo/sub',name:'History 1',argv:['claude','--resume','h1']});
  assert.equal(fired('space.select').at(-1)[1].id,'a');
  byId(tree,'history-h0').attrs.on_click({},live);
  await settle();
  assert.deepEqual(fired('tab.new').at(-1)[1].argv,['codex','resume','h0']);
  // Project closed: a new space that joins its section.
  byId(tree,'history-c1').attrs.on_click({},live);
  await settle();
  assert.deepEqual(fired('space.new').at(-1)[1],{name:'Closed',folder:'/real/closed',tab:'In closed',argv:['codex','resume','c1'],machine:''});
  assert.equal(state.get('codexy-projects').adding['/real/closed'],'codex-s');
  config = state.get('codexy-projects');delete config.adding;state.set('codexy-projects',config);

  // Never a second copy: running here goes to that terminal and leaves the list.
  const tabs = fired('tab.new').length;
  running = {h2:[1,77]};
  byId(tree,'history-h2').attrs.on_click({},live);
  await settle();
  assert.equal(fired('pane.focus').at(-1)[1].terminal,'t1','already here: focus it');
  assert.equal(fired('tab.new').length,tabs,'and start nothing');
  tree = flat(fresh.render(cx));
  assert(!byId(tree,'history-h2'),'a session running here is a live row instead');
  // Running elsewhere: say so, and let the person decide.
  running = {h3:[500]};
  byId(tree,'history-h3').attrs.on_click({},live);
  await settle();
  const warn = fired('overlay').at(-1)[1];
  assert.equal(warn.props.mode,'open-elsewhere');
  assert.equal(fired('tab.new').length,tabs,'nothing starts without an answer');
  tree = flat(fresh.render(cx));
  assert(byId(tree,'history-h2'),'it came back once it stopped running here');
  assert(tree.includes('History 3'),'a session open elsewhere stays listed');
  inputProps = {...warn.props,overlay:'w'};
  const askPopup = new Main();askPopup.init({},cx);
  let askNodes = flat(askPopup.render(cx));
  assert(askNodes.includes('Open in another app'));
  byId(askNodes,'resume-cancel').attrs.on_click({},cx);
  assert.equal(fired('tab.new').length,tabs,'cancel starts nothing');
  byId(askNodes,'resume-anyway').attrs.on_click({},cx);
  assert.deepEqual(fired('tab.new').at(-1)[1].argv,['claude','--resume','h3'],'anyway does');
  assert.equal(fired('close').at(-1)[1],'w');
  running = {};
  // A failed check doesn't stop a resume.
  execStub = async () => { throw new Error('no python'); };
  const before = fired('tab.new').length;
  byId(tree,'history-h5').attrs.on_click({},live);
  await settle();
  assert.equal(fired('tab.new').length,before+1);
  execStub = async (cmd,args) => ({code:0,stderr:'',stdout:JSON.stringify(args.at(-1)==='running'?running:index)});

  // The menus.
  inputProps = {mode:'closed-menu',overlay:'m',project:{folder:'/real/closed',name:'Closed'}};
  const closedPopup = new Main();closedPopup.init({},cx);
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
  byId(tree,'history-c1').attrs.on_click({},live);
  await settle();
  assert.equal(state.get('codexy-projects').archived.sessions.c1,undefined,'back in use');
  assert.deepEqual(fired('space.new').at(-1)[1].argv,['codex','resume','c1']);
  config = state.get('codexy-projects');delete config.adding;state.set('codexy-projects',config);
  fresh.hovered = null;

  // An idle agent that's a known session can be archived, which ends it. One at work can't.
  fresh.here = {h6:'t4',h4:'t1'};fresh.sessionOf = {t4:'h6',t1:'h4'};fresh.running = {h6:[4],h4:[1]};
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
  assert(!fresh.here.h6&&!fresh.sessionOf.t4&&!fresh.running.h6,'and it counts as closed at once');
  assert(state.get('codexy-projects').picks.sessions.h6,'it\'s kept, ticked or not');
  // The last pane of a space can't close, and the project shouldn't: a shell stays behind it.
  const allPanes = [...ps], order = () => calls.slice(mark).map(c=>c[0]).filter(n=>/^(tab|pane|space)\./.test(n));
  ps.length = 0;ps.push(allPanes[3]);
  fresh.here = {h6:'t4'};fresh.sessionOf = {t4:'h6'};fresh.running = {h6:[4]};
  let mark = calls.length;
  fresh.archiveLive({address:'t4',pane:'p4',tab:'split'});
  assert.deepEqual(order(),['tab.new','pane.close'],'a tab first, or the close fails');
  assert.deepEqual(calls.slice(mark)[0][1],{space:'a',folder:'/repo'});
  // In a space you aren't looking at, you stay where you are.
  sp[0].active = false;sp.push({id:'b',name:'B',machine:null,folder:'/b',active:true,tabs:[]});
  fresh.here = {h6:'t4'};fresh.sessionOf = {t4:'h6'};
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
    details = { t1:codexIn('t1',1,10,'h1'), t3:codexIn('t3',3,30,'h2'), t4:codexIn('t4',4,40,'h3') };
    await fresh.readRunning({ h1:held, h2:held, h3:held });
    assert.deepEqual(fresh.sessionOf,{ t1:'h1', t3:'h2', t4:'h3' },'every terminal knows its session');
    agentRow('t4').attrs.on_hover(true,cx);
    byId(flat(fresh.render(cx)),'archive-t4').attrs.on_click({},cx);
    const shelf = state.get('codexy-projects').archived.sessions;
    assert(shelf.h3&&!shelf.h1&&!shelf.h2,'and archives that one, not the first terminal\'s');
    agentRow('t4')?.attrs.on_hover(false,cx);
    details = wereDetails;
    state.set('codexy-projects',before);
  }
  fresh.here = {};fresh.sessionOf = {};fresh.running = {};fresh.hovered = null;

  // A new agent is looked for a few times, not forever.
  asked.length = 0;
  execStub = async (cmd,args) => { asked.push(args);return {code:0,stderr:'',stdout:JSON.stringify(args.at(-1)==='running'?running:index)}; };
  fresh.indexedAt = Date.now();
  for (let n = 0; n < 5; n++) fresh.refreshIfDue(live);
  await settle();
  const reads = asked.filter(a=>a.at(-1)!=='running').length;
  assert.equal(reads,3,'three tries each');
  fresh.indexedAt = 0;fresh.refreshIfDue(live);await settle();
  assert.equal(asked.filter(a=>a.at(-1)!=='running').length,4,'then only the slow refresh');

  // A background session a terminal only attaches to: Claude's own list carries its state.
  claudeExec = {code:0,stderr:'',stdout:JSON.stringify([
    {id:'c1',sessionId:'c1-full',kind:'background',state:'working'},
    {id:'c2',sessionId:'c2-full',kind:'background',state:'blocked'},
    {id:'c3',sessionId:'c3-full',kind:'background',state:'idle'},
    {id:'c4',sessionId:'c4-full',kind:'interactive',status:'busy'},
    {id:'c5',kind:'background',state:'working'},
  ])};
  assert.deepEqual(await fresh.readStates(), { 'c1-full':'working', 'c2-full':'blocked', 'c3-full':'idle' },
    'working, blocked and idle belong to a session; a bare busy and a missing id do not');
  claudeExec = {code:1,stderr:'claude: no such help',stdout:''};
  assert.deepEqual(await fresh.readStates(), {}, 'a CLI that fails is no state at all');
  claudeExec = {code:0,stdout:'[]',stderr:''};

  // Add project: open at once on what's known, then what's nearby as it's read.
  tree = flat(fresh.render(cx));
  byId(tree,'global-add-project').attrs.on_click({},cx);
  const add = fired('overlay').at(-1)[1];
  assert.equal(add.props.mode,'add-project');
  assert.equal(add.props.section,'projects');
  assert.deepEqual(add.props.known[0],{folder:'/real/repo',name:'Repo'});
  let releaseLs;
  execStub = (cmd,args) => cmd==='ls' ? new Promise(done=>{ releaseLs = () => done({code:0,stderr:'',stdout:'nearby/\nrepo/\nnote.txt\n'}); }) : {code:0,stderr:'',stdout:'{}'};
  inputProps = {...add.props,overlay:'a'};
  const pendingLs = [];
  const adding = new Main();adding.init({},{...cx,spawn:fn=>{pendingLs.push(fn({notify(){}}));}});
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
  const sortPopup = new Main();sortPopup.init({},cx);
  menu = flat(sortPopup.render(cx));
  byId(menu,'import-choose').attrs.on_click({},cx);
  assert.equal(calls.filter(c=>c[0]==='codexy-projects.import').length,1,'the popup asks the sidebar for the dialog');
  byId(menu,'clear-import').attrs.on_click({},cx);
  assert.equal(calls.filter(c=>c[0]==='codexy-projects.clear-import').length,1);
  inputProps = {};
  fresh.clearAll();
  tree = flat(fresh.render(cx));
  assert(byId(tree,'import-sessions'),'removed: the import row is still there');
  assert(!byId(tree,'history:a'));
  assert(!tree.includes('比赛'),'imported sections leave');
  console.log('Import dialog, Add project, archive, closed projects, history, resume, live and elsewhere sessions, menus and removal passed.');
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
  const key = JSON.stringify([null,'/work/app']), git = new Main();git.init({},cx);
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
