import test from 'node:test';
import assert from 'node:assert/strict';
import { KEY } from '../mods/codexy-projects/profile.mjs';
import { managedId } from '../mods/codexy-projects/sessions/launch.mjs';
import { defaults } from '../mods/codexy-projects/model.mjs';
import { workspace } from './projects-fixture.mjs';

test('Close keeps the conversation in its project or selected section', async () => {
  const { ui, cx, state, store, sp, ps, agentOf, SectionTabs, screen, flat, byId, presence, fired } = workspace();
  ui.inputProps = {}; ui.width = 360; state.clear(); store.clear();
  const folder = '/repo', read = () => state.get(KEY);
  const cfg = defaults();
  cfg.sections.push({id:'desk',name:'Desk'},{id:'later',name:'Later'});
  cfg.membership.a = 'desk';
  cfg.filed = {other:'later'};
  cfg.picks = {projects:{'/elsewhere':true},sessions:{other:true, left:true}};
  cfg.places = {'/elsewhere':'later'};
  state.set(KEY,cfg);
  const saved = (id,kind,project=folder) => ({id,kind,cwd:folder,project,title:'Saved '+id,at:Date.now()-1000});
  const index = {projects:[{folder,name:'Repo'},{folder:'/elsewhere',name:'Other'}],sections:[],links:{},
    sessions:[saved('first','claude'),saved('left','pi'),saved('right','agy'),saved('other','codex'),
      saved('last','codex','/elsewhere'),saved('unrelated','claude')],running:{first:[1],left:[3],right:[4]}};
  sp.splice(0,sp.length,{id:'a',folder,name:'Repo',active:true,tabs:[{id:'one',named:true,name:'My notes',changed_at:Date.now()},{id:'pair',panes:2},{id:'last-tab'},{id:'shell'}]});
  ps.splice(0,ps.length,...['one','shell','pair','pair','last-tab'].map((tab,i)=>({tab,terminal:'t'+(i+1),pane:'p'+(i+1),cwd:folder})));
  ui.terms = ps.map((p,i)=>({address:p.terminal,state:'live',pid:i+1,foreground:{pid:i+1,argv:[['claude','zsh','pi','agy','codex'][i]]}}));
  ui.list = ps.filter(p=>p.tab!=='shell').map(p=>agentOf(p.terminal,p.pane,p.tab,'idle','Live '+p.terminal,{name:'Agent',agent:true}));
  const mount = () => {const v = screen();v.shown.add('a');return v;};
  let side=mount();
  side.sessions.setIndex(index);await side.sessions.readRunning(index.running);
  const draw = () => flat(side.render(cx));
  const section = id => flat(byId(draw(),'section-block-'+id));
  const close = tab => {
    const gone = new Set(ps.filter(p=>p.tab===tab).map(p=>p.terminal));
    ps.splice(0,ps.length,...ps.filter(p=>p.tab!==tab));
    ui.terms=ui.terms.filter(k=>!gone.has(k.address));ui.list=ui.list.filter(a=>a.tab!==tab);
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
  const later = () => byId(draw(),'section-block-later').items.slice(1).map(n=>n.attrs.id);
  const moveBefore = (from,to) => {
    const nodes=draw();
    byId(nodes,from).attrs.on_left_down[1]({},cx);
    byId(nodes,to).attrs.on_mouse_move({local_position:{y:4},bounds:{height:32}},cx);
    byId(nodes,'project-list').attrs.on_mouse_up[1]({},cx);
  };
  moveBefore('session-pair','project-block:/elsewhere');
  moveBefore('history-other','session-block-pair');
  assert.deepEqual(later(),['history-other','session-block-pair','project-block:/elsewhere']);
  assert(!read().picks.sessions.right,'before native confirmation nothing new is selected');
  close('pair');
  const kept = ['history-other','history-left','history-right','project-block:/elsewhere'];
  assert.deepEqual(later(),kept,'both conversations take the split tab’s position before the project');
  assert(!read().filedTabs.pair);
  side=mount();
  assert.deepEqual(later(),kept,'reloading the sidebar preserves the new section and position');
  const k={address:'t6',name:'right',state:'live',argv:['agy','--conversation','right'],labels:{[KEY]:'right'}};
  ui.terms.push(k);sp[0].tabs.push({id:'reopened',panes:1});
  ps.push({tab:'reopened',terminal:'t6',pane:'p6',cwd:folder});
  ui.list.push(agentOf('t6','p6','reopened','idle','Right',{name:'AGY',agent:true}));
  assert.equal(presence(byId(section('later'),'history-right')),'Open in Herdr');
  assert.deepEqual(later(),kept,'reopening a saved conversation keeps it before the project');
  assert.equal(draw().filter(n=>n?.attrs?.id==='history-right').length,1);
  const reopened = byId(draw(),'history-right');
  const agent = byId(flat(reopened),'ag-t6');
  agent.attrs.on_hover(true,cx);
  reopened.attrs.on_hover?.(true,cx);
  const tools = flat(byId(draw(),'ag-t6'));
  for (const id of ['pin-t6','visibility-t6','options-t6']) {
    assert(byId(tools,id)?.attrs.on_click, id+' stays clickable on a reopened row');
  }
  agent.attrs.on_hover(false,cx);
  assert(!byId(draw(),'options-t6'));
  close('reopened');
  assert.deepEqual(later(),kept);
  assert.equal(presence(byId(section('later'),'history-right')),undefined,'closing again leaves one saved row');
  const latest={...index, running:{last:[5]}};
  ui.execStub=async ()=>({code:0,stdout:JSON.stringify(latest)});
  assert(!side.sessions.sessionOf.t5,'a newly started CLI has not been indexed yet');
  const requestClose = async (id, duringRead) => {
    let task;
    side.sessions.refreshIndex({...cx,spawn:fn=>{task=fn(cx);}},id);
    duringRead?.();
    await task;
  };
  const count=fired('tab.close').length;
  const readOK=ui.execStub;
  Object.assign(ui.terms.find(t=>t.address==='t5'),{turn:0,reported:true});
  ui.execStub=async()=>({code:0,stdout:JSON.stringify(index)});
  await requestClose('last-tab');
  assert.equal(fired('tab.close').length,count,'a resumed agent may report zero turns even with existing history');
  assert.equal(fired('overlay').at(-1)[1].mod,'confirm');
  ui.execStub=async()=>({code:1,stdout:'',stderr:'Temporary read error'});
  await requestClose('last-tab');
  assert.equal(fired('tab.close').length,count,'a failed source read must not silently discard an unselected conversation');
  const warning=fired('overlay').at(-1)[1];
  assert.equal(warning.mod,'confirm');
  assert.deepEqual(warning.props.command,{name:'tab.close',args:{id:'last-tab'}},'an explicit close is still available for this tab only');
  ui.execStub=readOK;
  await requestClose('last-tab',()=>{ps[0].terminal='replacement';});
  assert.equal(fired('tab.close').length,count,'a refresh must not close a replacement terminal');
  ps[0].terminal='t5';
  const beforeCancel=structuredClone(read());
  ui.inputProps={mode:'tab-menu',overlay:'menu',target:{id:'last-tab',space:'a'}};
  const menu = screen();
  byId(flat(menu.render(cx)),'close-session').attrs.on_click({},cx);
  ui.inputProps={};
  assert.equal(fired('codexy-projects.close-session-last-tab').length,1);
  await requestClose('last-tab');draw();
  assert.equal(side.sessions.sessionOf.t5,'last','refresh the identity of a new agent before closing');
  assert.equal(fired('tab.close').length,count);
  assert.deepEqual(fired('overlay').at(-1)[1].props.command,{name:'tab.close',args:{id:'last-tab'}});
  assert.equal(fired('overlay').at(-1)[1].props.title,'Close session?');
  assert.deepEqual(read(),beforeCancel,'cancelling the session confirmation keeps the project intact');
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
});

test('A restarted tab follows its current thread without reusing its launch identity', async () => {
  const { ui, cx, state, store, sp, ps, agentOf, Main, SectionTabs, toggleActivity, screen, flat, byId, presence, fired } = workspace();
  ui.inputProps={}; state.clear(); store.clear(); ui.inputValue='';
  const cfg=defaults(), cwd='/repo';
  const saved=(n,title)=>({id:String(n).repeat(8)+'-aaaa-4222-8888-00000000000'+n,kind:'codex',title,cwd,project:cwd,at:Date.now(),cliCreated:150});
  const digest=saved(1,'Morning digest'), fix=saved(2,'Repair the sidebar'), fresh=saved(3,'Remove demo extension');
  const name=digest.id.replaceAll('-',''), tab='tb'+name, program={key:'codex',name:'Codex',agent:true,icon:'icons/codex.svg'};
  const index={sessions:[digest,fix,fresh],projects:[{folder:cwd,name:'Repo'}],sections:[],links:{},running:{[fix.id]:[11,1]}};
  cfg.picks={projects:{[cwd]:true},sessions:{[digest.id]:true,[fix.id]:true}};
  cfg.sections.push({id:'later',name:'Later'});
  state.set(KEY,cfg);
  sp.splice(0,sp.length,{id:'a',folder:cwd,name:'Repo',tabs:[{id:tab,named:true,name:digest.title,panes:1},{id:'new',named:true,name:'Codex',panes:1}]});
  ps.splice(0,ps.length,...[fix,fresh].map((s,i)=>({tab:i?'new':tab,terminal:'t'+(i+1),pane:'p'+(i+1),cwd,title:s.title+' | Repo',program})));
  ui.list=ps.map(p=>agentOf(p.terminal,p.pane,p.tab,'idle',p.title,program));
  ui.terms=ps.map((p,i)=>({address:p.terminal,pid:i+1,created_ms:100,state:'live',reported:true,turn:2,status:'idle',report:{app:'codex'},
    argv:['zsh','-l'],title:p.title,cwd,foreground:{pid:i+11,argv:['codex','--no-daemon',...(i?[]:['resume',fix.id])]}}));
  Object.assign(ui.terms[0],{name,labels:{[KEY]:digest.id,'herdr.tab':tab}});
  const side = screen();side.shown.add('a');side.sessions.setIndex(index);
  await side.sessions.readRunning(index.running);
  const draw=()=>flat(side.render(cx));
  let tree=draw();
  assert.equal(tree.filter(x=>x===digest.title).length,1,'the old tab name must not impersonate the saved session');
  assert(flat(byId(tree,'ag-t1')).includes(fix.title));
  assert.equal(presence(byId(tree,'history-'+digest.id)),undefined);
  assert.equal(presence(byId(tree,'ag-t1')),'Open in Herdr');
  assert.equal(state.get(KEY+'.bindings').t2.sid,fresh.id,'an idle CLI without a file descriptor can be restored');
  const detail=ui.terms[1].foreground;
  ui.terms[1].foreground=null;
  ui.hcStub=async()=>({code:1});
  await side.sessions.readRunning(index.running);draw();
  assert.equal(side.sessions.sessionOf.t2,fresh.id,'a failed detail read must not discard a verified ID from the same terminal');
  ui.terms[1].foreground=detail;
  SectionTabs.open(tab);
  ui.inputProps={mode:'section-tabs'};
  const strip = screen();
  const stored = store.get('import');store.delete('import');
  assert(flat(byId(flat(strip.render(cx)),'tab-'+tab)).includes(fix.title),'the strip has its own local storage');
  store.set('import',stored);ui.inputProps={};
  toggleActivity();
  assert(flat(byId(draw(),'activity-agent-t1')).includes(fix.title));
  toggleActivity();
  sp[0].tabs[0].name='My manual name';
  assert(flat(byId(draw(),'ag-t1')).includes('My manual name'));
  assert.deepEqual(state.get(KEY+'.linkedTitles'),{});
  sp[0].tabs[0].name=digest.title;
  tree=draw();
  byId(tree,'ag-t2').attrs.on_left_down[1]({},cx);
  byId(tree,'section-later').attrs.on_mouse_move({local_position:{y:10},bounds:{height:28}},cx);
  byId(tree,'project-list').attrs.on_mouse_up[1]({},cx);
  draw();
  ui.terms[1].title='';
  await side.sessions.readRunning(index.running);draw();
  sp[0].tabs.pop();ui.terms.pop();ps.pop();ui.list.pop();tree=draw();
  assert(byId(flat(byId(tree,'section-block-later')),'history-'+fresh.id),'keep verified history through a transient lookup gap');
  assert.equal(state.get(KEY).kept[fresh.id].name,undefined);

  const launched=[],sent=[],pending=[];
  const live={...cx,spawn:fn=>pending.push(fn(live)),sleep:async()=>{}};
  const settle=async()=>{while(pending.length)await pending.shift();};
  ui.execStub=async(_cmd,args)=>({code:0,stdout:JSON.stringify(args.at(-1)==='running'?index.running:args[2]==='preview'?[]:index)});
  ui.hcStub=async args=>{
    if(args[0]==='run'){
      launched.push(args);
      const labels=Object.fromEntries(args.flatMap((x,i)=>x==='--label'?[args[i+1].split('=')]:[]));
      const argv=args.slice(args.indexOf('--')+1);
      ui.terms.push({address:'t3',name:args[args.indexOf('--name')+1],state:'live',labels,argv,reported:true,status:'idle',report:{app:'codex'},pid:3,turn:0,cwd});
      ps.push({terminal:'t3',pane:'p3',tab:labels['herdr.tab'],program});
      return {code:0,stdout:'{"address":"t3"}'};
    }
    if(args[0]==='send')sent.push(args);
    const k=ui.terms.find(k=>k.address===args[1]);
    return {code:0,stdout:JSON.stringify({...k,status:{app:'codex',state:'idle'}})};
  };
  byId(tree,'history-'+digest.id).attrs.on_click({},live);
  ui.inputProps={...fired('overlay').at(-1)[1].props,overlay:'chat'};
  const chat = screen(Main, live);await settle();
  assert.equal(launched.length,1);
  assert.notEqual(ui.terms[1].name,name,'the old terminal still reserves this core name');
  assert.notEqual(ps[1].tab,tab,'the new session must get a different native tab too');
  assert.equal(managedId(ui.terms[1]),digest.id);
  assert.equal(chat.owner,3);
  index.running={[fix.id]:[11,1],[fresh.id]:[3]};
  ui.terms[1].title=fresh.title+' | Repo';
  ui.inputValue='do not send to another thread';
  chat.submitTurn(ui.inputProps,live);await settle();
  assert(!sent.length && chat.warning.includes('Not sent'),'check the current owner, not just the process and old arguments');
  ui.inputValue='';ui.inputProps={};ps.pop();ui.terms.pop();
  draw();
  sp[0].tabs=[];ps.length=0;ui.terms=[];ui.list=[];draw();
  assert.equal(state.get(KEY).kept[fix.id].name,undefined,'do not persist an automatic title as a user alias');
});

test('A known attachment stays open without a status report, in both sidebar views', () => {
  const { view, ui, cx, flat, byId, presence, toggleActivity } = workspace();
  view.sessions.setIndex({projects:[], sessions:[{id:'attached',kind:'claude'}], running:{}});
  ui.terms = [{address:'t2',pid:8,state:'live'}];
  view.sessions.sessionOf.t2 = 'attached';
  const check = key => assert.equal(presence(byId(flat(view.render(cx)),key)), 'Open in Herdr',key);
  check('session-shell');
  toggleActivity();
  check('activity-tab-shell');
});

test('Switching to Activity cancels a drag without committing its drop', () => {
  const { cx, view, flat, byId, toggleActivity } = workspace();
  const nodes = flat(view.render(cx));
  byId(nodes,'project-a').attrs.on_mouse_down[1]({},cx);
  toggleActivity();
  assert(byId(flat(view.render(cx)),'activity-list'));
  assert.equal(view.pointer.held,null);
});

test('A reused terminal address does not inherit the previous conversation', async () => {
  const { ui, cx, state, view } = workspace();
  const term = {address:'t1',state:'live',pid:5,created_ms:10,foreground:{pid:5,argv:['codex']}};
  ui.terms = [term];
  view.sessions.setIndex({projects:[], sessions:[{id:'one',kind:'codex'}],running:{one:[5]}});
  await view.sessions.readRunning({one:[5]});
  view.render(cx);
  assert.equal(state.get(KEY+'.sessions').t1,'one');
  ui.terms = [{...term,pid:7,created_ms:11,foreground:{pid:7,argv:['zsh']}}];
  view.render(cx);
  assert.equal(state.get(KEY+'.sessions').t1,undefined);
  assert.equal(view.sessions.here.one,undefined);
});

for (const protection of ['historyPins','unread','unread during lookup','removed from import during lookup']) {
  test('Idle release respects '+protection, async () => {
    const { ui, cx, view, state, agentOf, ps } = workspace();
    const k = {address:'t1',pid:42,state:'live',turn:1,reported:true,status:'idle',report:{app:'codex'},
      name:'saved',argv:['codex','resume','saved'],labels:{[KEY]:'saved'}};
    ui.terms = [k];
    ui.list = [agentOf('t1','p1','tab','idle','Saved',ps[0].program,{since:1})];
    const index = {projects:[],sessions:[{id:'saved',kind:'codex'}],running:{saved:[42]}};
    const cfg = {...defaults(),picks:{projects:{},sessions:{saved:true}}};
    if (!protection.includes('during')) cfg[protection] = {saved:true};
    state.set(KEY,cfg);
    view.sessions.setIndex(index);
    view.render(cx);
    const killed = [], jobs = [];
    ui.execStub = async () => ({code:0, stdout:JSON.stringify(index)});
    ui.hcStub = async ([command,id]) => {
      if (command === 'kill') killed.push(id);
      if (command === 'read') {
        if (protection === 'unread during lookup') cfg.unread = {saved:true};
        if (protection.startsWith('removed')) delete cfg.picks.sessions.saved;
        state.set(KEY,cfg);
        return {code:0,stdout:JSON.stringify({complete:true,text:'› '})};
      }
      return {code:0,stdout:JSON.stringify({...k,rm:true,foreground:{pid:k.pid},status:{app:'codex',state:'idle'}})};
    };
    const clock = {...cx,spawn:fn=>jobs.push(fn(cx))};
    view.sessions.idleSweep(clock,0);
    view.sessions.idleSweep(clock,30*60000);
    await Promise.all(jobs);
    assert.deepEqual(killed,[]);
  });
}

test('The last terminal can exit before its pane; the original project and its conversation survive', async () => {
  const {ui,cx,sp,ps,view,flat,byId,fired,fullList,screen,state,presence} = workspace();
  ui.list = fullList().slice(0,1);
  sp[0].tabs.length = ps.length = 1;
  ui.terms = [{address:'t1',pid:11,state:'live',foreground:{pid:12,argv:['codex']}}];
  const saved = {id:'only',title:'Last session',kind:'codex',cwd:'/repo',project:null,at:Date.now()};
  const index = {projects:[],sessions:[saved],running:{only:[12]},links:{}};
  view.sessions.setIndex(index);
  await view.sessions.readRunning(index.running);
  const draw = (side=view) => flat(side.render(cx));
  view.checkNew(cx); view.checkNew(cx); draw();
  assert.deepEqual(fired('tab.new'),[['tab.new',{space:'a',name:'Project',mod:KEY,props:{mode:'project-home',project:'a'},focus:false}]]);
  sp[0].tabs.push({id:'home',active:false,panes:1});
  ps.push({tab:'home',pane:'page',terminal:null,mod:KEY});
  view.checkNew(cx);
  assert(!byId(draw(),'session-block-home'));
  assert.deepEqual(fired('tab.settle').at(-1),['tab.settle',{id:'home'}]);
  ui.list=[]; ui.terms=[];
  await view.sessions.readRunning({});
  draw();
  sp[0].tabs.shift(); ps.shift(); sp[0].tabs[0].active=true;
  const tree=draw();
  assert(byId(tree,'project-a'));
  assert(!byId(tree,'closed:/repo'));
  assert.equal(fired('tab.new').length,1);
  assert.equal(fired('space.close').length,0);
  const restored=draw(screen());
  const block=flat(byId(restored,'project-block:/repo'));
  const history=byId(block,'history-only');
  assert(history);
  assert.equal(presence(history),undefined);
  assert.equal(state.get(KEY).picks.sessions.only,true);
  history.attrs.on_click({},cx);
  assert.deepEqual(fired('overlay').at(-1)[1].props.spec.commands[1],['tab.new',{space:'a',folder:'/repo',name:saved.title,argv:['codex','resume','only']}]);
  ui.inputProps={mode:'project-home',project:'a'};
  const page=draw(screen());
  assert(page.includes('Project A'));
  byId(page,'project-new-session').attrs.on_click({},cx);
  assert.equal(fired('overlay').at(-1)[1].props.project,'a');
});

test('Closing one pane or returning to the shell saves only the departed conversation', async () => {
  const {ui,cx,sp,ps,view,flat,byId,state} = workspace();
  sp[0].tabs = [sp[0].tabs[2]];
  ps.splice(0,2);
  const sessions = ['left','right'].map(id=>({id,title:id,kind:'codex',cwd:'/repo',at:Date.now()}));
  ui.terms = ps.map((p,i)=>({address:p.terminal,pid:i+10,created_ms:20,state:'live',foreground:{pid:i+20,argv:['codex']}}));
  const running={left:[20],right:[21]};
  view.sessions.setIndex({projects:[],sessions,running});
  await view.sessions.readRunning(running);
  view.render(cx);
  ps.shift(); ui.terms.shift(); sp[0].tabs[0].panes=1;
  const first=flat(view.render(cx));
  assert(byId(first,'history-left'));
  assert(!state.get(KEY).picks.sessions.right);
  ps[0].program={shell:true,name:'zsh'};
  ui.terms[0].foreground={pid:11,argv:['zsh']};
  await view.sessions.readRunning({});
  const last=flat(view.render(cx));
  assert(byId(last,'history-right'));
  assert(byId(last,'session-split'),'the original shell stays usable');
  assert.equal(byId(last,'project-block:/repo').items.filter(x=>x.attrs.id==='history-left').length,1);
});
