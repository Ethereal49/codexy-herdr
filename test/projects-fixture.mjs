import assert from 'node:assert/strict';
import { loadMod } from './herdr.mjs';

export function workspace() {
  const calls = [], state = new Map(), store = new Map();
  const ui = {
    inputProps:{}, inputValue:'', width:360, list:[], terms:[],
    execStub(){}, hcStub(){}, pickStub(){},
    claudeExec:{ code:0, stdout:'[]', stderr:'' },
  };
  const colors = new Proxy({}, { get: () => '#aabbcc' });
  const sp = [{ id:'a', name:'Project A', machine:null, folder:'/repo', active:true, tabs:[{id:'tab',named:false,index:1,active:true,status:'working'},{id:'shell',named:true,name:'Notes',index:2,active:false,status:null},{id:'split',named:false,index:3,active:false,status:'blocked'}] }];
  for (const tab of sp[0].tabs) tab.changed_at = Date.now() - 60000;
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
  const input = { value:()=>ui.inputValue, set_value:s=>{ui.inputValue=s;}, on(){}, focus(){}, set_selected_range(){} };
  const env = { View:class {}, div:()=>element('div'),svg:path=>element(path),image:path=>element(path),v_flex:()=>element('column'),h_flex:()=>element('row'),
    spaces:()=>sp,panes:()=>ps,agents:()=>ui.list,terminals:()=>ui.terms,knownAgents:async()=>[],focused:()=>ui.focus ?? {agent:'t1'},setAgentOrder:order=>calls.push(['order',order]),machines:()=>[{name:null,layout:'ready'}],theme:()=>colors,
    terminalRows:(_address,from,count)=>({total:ui.rows.length,rows:ui.rows.slice(from,from+count)}),
    run:(...args)=>calls.push(args),shared:key=>state.has(key)?JSON.parse(JSON.stringify(state.get(key))):undefined,setShared:(key,value)=>state.set(key,value),props:()=>ui.inputProps,
    openOverlay:spec=>calls.push(['overlay',spec]),closeOverlay:id=>calls.push(['close',id]),layout:()=>ui.layout ?? {id:'sidebar',size:{px:ui.width}},
    settings:()=>({zoom:1}),TextView:{html:(id,text)=>element('html').id(id).child(text)},
    window:()=>({active:true,platform:'macos'}),home:()=>'/home/me',exec:(cmd,...args)=>cmd==='claude'?Promise.resolve(ui.claudeExec):ui.execStub(cmd,...args),hc:(...args)=>ui.hcStub(...args),watchFolder:()=>{},pickFolder:(...args)=>ui.pickStub(...args),notify:spec=>calls.push(['notify',spec]),nextCommand:()=>{},readTextFile:()=>{},appHome:()=>'/home',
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
  const cx = {new:Cls=>new Cls(),focus_handle:()=>({focus(){}}),timer:{every(){},after(){}},spawn(){},sleep:()=>Promise.resolve(),notify(){},stop_propagation(){},write_to_clipboard:text=>calls.push(['clipboard',text])};
  const flat = node => typeof node === 'object' && node ? [node,...node.items.flatMap(flat)] : [node];
  const byId = (nodes, id) => nodes.find(n => n?.attrs?.id === id);
  const presence = row => flat(row).find(n => ['Open in Herdr', 'Open in another app'].includes(n?.attrs?.tooltip))?.attrs.tooltip;
  const fired = name => calls.filter(c => c[0] === name);
  const view = screen();
  state.set('space.colors',{a:'ansi6'});
  view.git[JSON.stringify([null,'/repo'])] = {name:'repo',branch:'feature/login',ahead:2,behind:1,repo:JSON.stringify([null,'/repo/.git']),linked:false};
  function workspaceMenu() {
    const saved=ui.inputProps;
    ui.inputProps={mode:'workspace-menu',overlay:'ws'};
    const menu = screen();
    const items=flat(menu.render(cx));ui.inputProps=saved;
    return items;
  }
  return { ui, cx, calls, state, store, colors, sp, ps, agentOf, fullList, env, projects, Main, SectionTabs, toggleActivity, sessionLines, activityRows, mark, addProject, screen, flat, byId, presence, fired, view, workspaceMenu };
}
