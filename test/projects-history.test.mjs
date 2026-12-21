import test from 'node:test';
import assert from 'node:assert/strict';
import { KEY } from '../mods/codexy-projects/profile.mjs';
import { defaults, homeSection } from '../mods/codexy-projects/model.mjs';
import { workspace } from './projects-fixture.mjs';

test('Import and browse projects, open, resume, archive and file sessions', async t => {
  const { ui, cx, calls, state, store, colors, sp, ps, agentOf, fullList, Main, SectionTabs, toggleActivity, activityRows, addProject, screen, flat, byId, presence, fired, workspaceMenu } = workspace();
  ui.width = 360; ui.inputProps = {}; ui.inputValue = ''; ui.list = fullList(); ui.terms = [];
  state.set('sidebar.width',319);
  state.set('codexy-projects',{...defaults(),folders:{a:'/link/repo'},agentsInTree:true});
  const index = {
    at:1, links:{'/link':'/real'},
    sections:[{id:'codex-s',name:'比赛',folded:false},{id:'codex-f',name:'Folded',folded:true}],
    projects:[{folder:'/real/repo',name:'Repo',section:'codex-s'},{folder:'/real/closed',name:'Closed',section:'codex-s'},{folder:'/real/empty',name:'Empty',section:null}],
    sessions:[
      ...Array.from({length:7},(_,n)=>({id:`h${n}`,kind:n%2?'claude':'codex',title:`History ${n}`,cwd:'/real/repo/sub',at:n ? 1000-n : Date.now(),project:'/real/repo',section:null,pinned:false})),
      {id:'c1',kind:'codex',title:'In closed',cwd:'/real/closed',at:Date.now(),project:'/real/closed',section:null,pinned:true},
      {id:'l1',kind:'claude',title:'Filed loose',cwd:'/real/closed',at:800,project:'/real/closed',section:'codex-s',pinned:false},
    ],
    skipped:{'sub-agent':3},running:{},
  };
  let running = {}, details = {t1:{address:'t1',pid:1},t3:{address:'t3',pid:3},t4:{address:'t4',pid:4}};
  const asked = [];
  ui.execStub = async (cmd,args) => {
    asked.push([cmd,...args]);
    return {code:0,stderr:'',stdout:JSON.stringify(args.at(-1)==='running'?running:index)};
  };
  ui.hcStub = async args => ({stdout:JSON.stringify(details[args[1]]),code:0});
  const pending = [];
  const live = {...cx,spawn:fn=>{pending.push(fn(live));},sleep:async()=>{}};
  const settle = async () => { while (pending.length) await pending.shift(); };
  ui.terms = Object.values(details).map(d=>({...d,state:'live'}));

  // Before: the way in, and nothing else changes.
  const fresh = screen();
  fresh.sessions.refreshIndex(live);
  await settle();
  assert.deepEqual(asked[0].slice(0,2),['python3','-I'],'the store is read with the isolated interpreter');
  assert(asked[0][2].endsWith('mods/codexy-projects/importer.py'));
  fresh.git[JSON.stringify([null,'/repo'])] = {name:'repo',branch:'b',repo:'r',linked:false};
  let tree = flat(fresh.render(cx));
  let config;

  await t.test('Picking a section, a project or a session does not import its siblings', async () => {
    assert(!byId(tree,'history:a')&&!byId(tree,'closed:/real/closed')&&!tree.includes('比赛'),'reading the index brings nothing in');
    assert(!byId(tree,'section-archived'),'nothing to archive yet');
    byId(workspaceMenu(),'import-sessions').attrs.on_click({},live);
    assert.deepEqual(fired('overlay').at(-1)[1].props,{mode:'import'},'the way in asks first');
    assert.equal(state.get('codexy-projects').imports,undefined,'and changes nothing by itself');

    // The dialog: nothing ticked, each level on its own.
    ui.inputProps = {mode:'import',overlay:'i'};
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
    ui.inputValue = 'History 1';redraw();
    assert(byId(dialog,'pick-h1')&&!byId(dialog,'pick-h0'),'finds a session');
    byId(dialog,'chip-sessions').attrs.on_click({},cx);redraw();
    assert.deepEqual(picking.picks.sessions,{h1:true},'a chip takes only what\'s listed');
    ui.inputValue = 'no such thing';redraw();
    assert(dialog.includes('Nothing matches.'));
    ui.inputValue = '';redraw();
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
    config = state.get('codexy-projects');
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
    ui.execStub = async () => ({code:1,stderr:'Traceback\nboom',stdout:''});
    const broken = screen(Main, live);await settle();
    assert(flat(broken.render(cx)).some(n=>typeof n==='string'&&/Could not read Codex, Claude, AGY and Pi.*boom/.test(n)),'a failed read says why');
    ui.execStub = async (cmd,args) => { asked.push([cmd,...args]);return {code:0,stderr:'',stdout:JSON.stringify(args.at(-1)==='running'?running:args[2]==='resolve'?{...fresh.sessions.index,running}:index)}; };
    ui.inputProps = {};

    tree = flat(fresh.render(cx));
    assert(byId(workspaceMenu(),'import-sessions'),'the workspace menu keeps Import: more can come in any time');
    assert(tree.includes('比赛'));
  });

  const launches = [], sent = [];
  const regularExec = ui.execStub;
  const conversationExec = async (cmd,args) => args[2] === 'preview' ? {code:0,stdout:'[{"role":"user","text":"recent turn"}]'} : regularExec(cmd,args);
  ui.execStub = conversationExec;
  const regularHc = ui.hcStub;
  let stateAtSend = 'idle';
  ui.hcStub = async args => {
    if (args[0]==='run') {
      launches.push(args);
      const argv = args.slice(args.indexOf('--')+1), id = argv.at(-1);
      const term = {address:'t2', reported:true, state:'live', pid:10, status:'idle', report:{app:argv[0]}, labels:{[KEY]:id}, argv, name:id};
      ui.terms.push(term);
      return {code:0,stdout:JSON.stringify({address:'t2'})};
    }
    if (args[1]==='t2') return {code:0,stdout:JSON.stringify({...ui.terms.at(-1),status:{state:stateAtSend,app:ui.terms.at(-1).argv[0]}})};
    if (args[0]==='send') { sent.push(args); return {code:0,stdout:'{"started":true}'}; }
    return regularHc(args);
  };
  const openChat = (nodes,row,draft='') => {
    ui.inputValue = '';
    byId(nodes,row).attrs.on_click({},live);
    ui.inputProps = {...fired('overlay').at(-1)[1].props,overlay:'chat'};
    assert.equal(ui.inputProps.mode,'conversation');
    const chat = screen(Main, live);
    assert(flat(chat.render(cx)).some(n=>n?.kind==='textarea'),'compose on the first frame');
    if (draft) {
      ui.inputValue = draft;
      chat.submitTurn(ui.inputProps,live);
      chat.submitTurn(ui.inputProps,live);
      assert.equal(chat.queued,true);
    }
    return chat;
  };
  const leaveChat = () => {
    ui.terms = ui.terms.filter(k=>k.address!=='t2');
    ui.inputProps = {}; ui.inputValue='';
  };

  await t.test('Activity and rail use the same open sessions without changing tree order', async () => {
    const original = structuredClone(state.get(KEY));
    const activityButton=()=>{ ui.inputProps={mode:'brand'};const result=byId(flat(screen().render(cx)),'toggle-activity');ui.inputProps={};return result; };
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
    const wideWidth = ui.width;
    ui.width = 138;
    assert(hasIcon(byId(flat(fresh.render(cx)),'rail-t2'),'claude'),'the rail identifies the attached agent too');
    ui.width = wideWidth;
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
    assert(!launches.at(-1).includes(ui.inputValue));
    assert.equal(sent.length,1,'double submit during startup sends once');
    assert.deepEqual(sent[0],['send','--json','--if','idle','t2','--',ui.inputValue]);
    assert(!JSON.stringify([...state]).includes(ui.inputValue) && !JSON.stringify([...store]).includes(ui.inputValue));
    assert(flat(chat.render(cx)).includes('recent turn'));
    leaveChat();
    await fresh.sessions.readRunning(running);
    ui.width = 138;
    assert(byId(flat(fresh.render(cx)),'projects-rail'));
    toggleActivity();
    assert.equal(fired('layout.resize').at(-1)[1].px,319);
    ui.width = 270;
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
    ui.width = 360;
    activityButton().attrs.on_click({},cx);
    assert.deepEqual(state.get(KEY),original,'the round trip preserves tree order and folds');
    tree = flat(fresh.render(cx));
    assert(byId(tree,'project-list'));
  });

  await t.test('Closed and open projects share a single paged list', () => {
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
    assert.equal(countSessions(),4,'only the three recent tabs and one recent saved conversation');
    const extra = Array.from({length:53},(_,i)=>({...index.sessions[0],id:'new-'+i,title:'New '+i,at:2000+i}));
    fresh.sessions.index.sessions.push(...extra);
    for (const s of extra) state.get(KEY).picks.sessions[s.id]=true;
    tree = flat(fresh.render(cx));
    assert(!byId(tree,'history-new-52'));
    for (const [total,label] of [[4,'Show 1 more of 59'],[5,'Show 5 more of 58'],[10,'Show 10 more of 53'],[20,'Show 20 more of 43'],[40,'Show 23 more']]) {
      assert.equal(countSessions(),total);
      const more=byId(tree,'more-history:a');
      assert(flat(more).includes(label));
      more.attrs.on_click({},cx);
      tree=flat(fresh.render(cx));
      assert(byId(tree,'history-new-52'),'the most recent older session appears on the first click');
    }
    assert.equal(countSessions(),63);
    assert(!byId(tree,'more-history:a'));
    byId(tree,'project-a').attrs.on_click({},cx);
    byId(flat(fresh.render(cx)),'project-a').attrs.on_click({},cx);
    tree=flat(fresh.render(cx));
    assert.equal(countSessions(),4,'reopening returns to recent sessions only');
    fresh.sessions.index.sessions.splice(-extra.length);
    for (const s of extra) delete state.get(KEY).picks.sessions[s.id];
    tree = flat(fresh.render(cx));
    byId(tree,'more-history:a').attrs.on_click({},cx);
    tree = flat(fresh.render(cx));
    assert.equal(countSessions(),5);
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
  });

  await t.test('Drag between projects, live rows and saved history', () => {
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
    const projectOrder = state.get(KEY).order.sessions;
    hold(tree,'history-h2');
    byId(tree,'section-projects').attrs.on_mouse_move(up,cx);
    drop(tree);
    assert.equal(state.get('codexy-projects').filed.h2,'projects');
    tree = flat(fresh.render(cx));
    const looseHere = byId(tree,'history-h2');
    assert(looseHere,'it shows in the section');
    hold(tree,'history-h2');
    byId(tree,'project-block:/real/repo').attrs.on_mouse_move({...up,local_position:{y:16}},cx);
    drop(tree);
    assert.equal(state.get('codexy-projects').filed.h2,undefined,'dropped on its own project, it goes home');
    // Live sessions mix with a section's past ones.
    tree = flat(fresh.render(cx));
    hold(tree,'ag-t1');
    byId(tree,'history-l1').attrs.on_mouse_move(up,cx);
    drop(tree);
    assert.equal(state.get('codexy-projects').filedTabs.tab,'codex-s','a live session joins them');
    assert.deepEqual(state.get(KEY).order.sessions,projectOrder,'filing does not rewrite project order');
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
    drop(tree);
    tree = flat(fresh.render(cx));
    const direct = () => byId(flat(fresh.render(cx)),'section-block-codex-s').items.slice(1).map(n=>n.attrs.id);
    assert.deepEqual(direct().slice(-3),['history-h0','project-block:/real/closed','history-l1'],'beside the closed project, not inside');
    // A section takes sessions among its own.
    hold(tree,'history-h0');
    byId(tree,'history-l1').attrs.on_mouse_move(up,cx);
    drop(tree);
    assert.equal(state.get('codexy-projects').filed.h0,'codex-s','dropped among a section\'s sessions, it joins them');
    assert.deepEqual(direct().slice(-2),['history-h0','history-l1']);
    state.set('codexy-projects',before);
  });

  await t.test('Open by ID or focus the existing owner; do not send into a prompt', async () => {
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
    ui.inputProps = {...warn.props,overlay:'w'};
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
    ui.execStub = async () => { throw new Error('no python'); };
    const before = fired('tab.new').length;
    const failed = openChat(tree,'history-h5');
    await settle();
    assert(failed.warning && byId(flat(failed.render(cx)),'retry')); leaveChat();
    assert.equal(fired('tab.new').length,before);
    assert.equal(launches.length,starts);
    ui.execStub = conversationExec;
    const previousHc = ui.hcStub;
    {
      const beforeTerms = ui.terms, saved = fresh.sessions.index.sessions.find(s=>s.id==='h0'), kind = saved.kind;
      saved.kind = 'agy';
      ui.terms = [
        {address:'t1',state:'live',pid:1,foreground:{pid:11,argv:['agy']}},
        {address:'t3',state:'live',pid:3,foreground:{pid:33,argv:['claude','--resume','h1']}},
        {address:'t4',state:'live',pid:4},
        {address:'worker',state:'live',parent:'t1',pid:7}
      ];
      const reads = [];
      ui.hcStub = async args => {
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
      ui.terms = beforeTerms; saved.kind = kind; running = {};
    }
    ui.execStub = regularExec;
    ui.hcStub = async args => args[1] === 't1' ? {code:1} : previousHc(args);
    const pendingRead = fresh.sessions.readRunning({h2:[3]});
    const [closedTerm] = ui.terms.splice(0, 1);
    await pendingRead;
    assert.equal(fresh.sessions.here.h2, 't3', 'closing one terminal during refresh does not hide the others');
    ui.terms.unshift(closedTerm);
    ui.hcStub = previousHc;
    await fresh.sessions.readRunning({});
  });

  await t.test('Archive and reopen a closed project and individual sessions', async () => {
    // The menus.
    ui.inputProps = {mode:'closed-menu',overlay:'m',project:{folder:'/real/closed',name:'Closed'}};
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
    ui.inputProps = {};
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
    ui.hcStub = regularHc;
    assert.equal(state.get('codexy-projects').archived.sessions.c1,undefined,'back in use');
    assert.deepEqual(launches.at(-1).slice(-3),['codex','resume','c1']);
    config = state.get('codexy-projects');delete config.adding;state.set('codexy-projects',config);
    fresh.pointer.hovered = null;
  });

  await t.test('Only idle, empty, dedicated terminals can be released', async () => {
    const old = {list:ui.list, terms:ui.terms, hcStub:ui.hcStub}, released = [], prior = fired('pane.close').length;
    const t = {address:'t1',pid:123,turn:1,name:'h0',labels:{[KEY]:'h0'},argv:['codex','resume','h0'],
      state:'live',reported:true,status:'idle',report:{app:'codex'}};
    ui.terms = [t];
    ui.list = [agentOf('t1','p1','tab','idle','History 0',ps[0].program,{since:1})];
    assert.equal(presence(byId(flat(fresh.render(cx)), 'history-h0')), 'Open in Herdr', 'a resumed session at its saved position is open');
    let screen = '› draft', runningTurn = 1, foreground = 123;
    ui.hcStub = async args=>{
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
    ({list:ui.list, terms:ui.terms, hcStub:ui.hcStub}=old);
  });

  await t.test('Archive idle agents without closing a workspace or selecting it', async () => {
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
  });

  await t.test('Refresh new agents and read Claude background state', async () => {
    // A new agent is looked for a few times, not forever.
    asked.length = 0;
    ui.execStub = async (cmd,args) => { asked.push(args);return {code:0,stderr:'',stdout:JSON.stringify(args.at(-1)==='running'?running:index)}; };
    fresh.sessions.indexedAt = Date.now();
    for (let n = 0; n < 5; n++) fresh.sessions.refreshIfDue(live);
    await settle();
    const reads = asked.filter(a=>a.at(-1)!=='running').length;
    assert.equal(reads,3,'three tries each');
    fresh.sessions.indexedAt = 0;fresh.sessions.refreshIfDue(live);await settle();
    assert.equal(asked.filter(a=>a.at(-1)!=='running').length,4,'then only the slow refresh');

    // A background session a terminal only attaches to: Claude's own list carries its state.
    ui.claudeExec = {code:0,stderr:'',stdout:JSON.stringify([
      {id:'c1',sessionId:'c1-full',kind:'background',state:'working'},
      {id:'c2',sessionId:'c2-full',kind:'background',state:'blocked'},
      {id:'c3',sessionId:'c3-full',kind:'background',state:'idle'},
      {id:'c4',sessionId:'c4-full',kind:'interactive',status:'busy'},
      {id:'c5',kind:'background',state:'working'},
    ])};
    assert.deepEqual(await fresh.sessions.readStates(), { 'c1-full':'working', 'c2-full':'blocked', 'c3-full':'idle' },
      'working, blocked and idle belong to a session; a bare busy and a missing id do not');
    ui.claudeExec = {code:1,stderr:'claude: no such help',stdout:''};
    assert.deepEqual(await fresh.sessions.readStates(), {}, 'a CLI that fails is no state at all');
    ui.claudeExec = {code:0,stdout:'[]',stderr:''};
  });

  await t.test('Add or move a project and remove imported sections', async () => {
    // Add project: open at once on what's known, then what's nearby as it's read.
    tree = flat(fresh.render(cx));
    addProject(homeSection(state.get(KEY)), fresh.sessions.index);
    const add = fired('overlay').at(-1)[1];
    assert.equal(add.props.mode,'add-project');
    assert.equal(add.props.section,'projects');
    assert.deepEqual(add.props.known[0],{folder:'/real/repo',name:'Repo'});
    let releaseLs;
    ui.execStub = cmd => cmd==='ls' ? new Promise(done=>{ releaseLs = () => done({code:0,stderr:'',stdout:'nearby/\nrepo/\nnote.txt\n'}); }) : {code:0,stderr:'',stdout:'{}'};
    ui.inputProps = {...add.props,overlay:'a'};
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
    ui.inputValue = 'clos';
    addNodes = flat(adding.render(cx));
    assert(byId(addNodes,'add-/real/closed')&&!byId(addNodes,'add-/real/nearby'),'typing filters');
    adding.chooseFirst();
    assert.equal(fired('space.new').at(-1)[1].folder,'/real/closed','Enter takes the first');
    config = state.get('codexy-projects');delete config.adding;state.set('codexy-projects',config);
    ui.inputValue = '';
    addNodes = flat(adding.render(cx));
    // Anything else goes through the system panel, run by the sidebar since a closed dialog's tasks stop.
    const picked = [];
    ui.pickStub = async spec => { picked.push(spec);return '/elsewhere/other'; };
    byId(addNodes,'add-browse').attrs.on_click({},cx);
    assert.equal(picked.length,0,'the dialog doesn\'t open it itself');
    assert.equal(fired('codexy-projects.browse').length,1);
    ui.inputProps = {};
    const chosen = state.get('codexy-projects');chosen.browsing='codex-s';state.set('codexy-projects',chosen);
    fresh.browse(live);
    assert.equal(fresh.choosingFolder,true);
    await settle();
    assert.equal(fresh.choosingFolder,false);
    assert.equal(picked.length,1);
    assert.equal(state.get('codexy-projects').adding['/elsewhere/other'],'codex-s');
    assert.equal(state.get('codexy-projects').browsing,undefined,'the section is used once');
    config = state.get('codexy-projects');delete config.adding;config.membership.a='codex-s';state.set('codexy-projects',config);
    ui.pickStub = async () => null;
    fresh.browse(live);await settle();
    assert.equal(fired('space.new').at(-1)[1].folder,'/elsewhere/other','a cancelled panel adds nothing');
    ui.execStub = async (cmd,args) => ({code:0,stderr:'',stdout:JSON.stringify(args.at(-1)==='running'?running:index)});

    // An open project moved by hand keeps that place when it closes.
    config = state.get('codexy-projects');config.membership.a='projects';state.set('codexy-projects',config);
    fresh.render(cx);
    assert.equal(state.get('codexy-projects').places['/real/repo'],'projects');

    ui.inputProps = {mode:'sort',overlay:'s'};
    const sortPopup = screen();
    const menu = flat(sortPopup.render(cx));
    byId(menu,'import-choose').attrs.on_click({},cx);
    assert.equal(calls.filter(c=>c[0]==='codexy-projects.import').length,1,'the popup asks the sidebar for the dialog');
    byId(menu,'clear-import').attrs.on_click({},cx);
    assert.equal(calls.filter(c=>c[0]==='codexy-projects.clear-import').length,1);
    ui.inputProps = {};
    fresh.clearAll();
    tree = flat(fresh.render(cx));
    assert(byId(workspaceMenu(),'import-sessions'),'removed: Import is still in the menu');
    assert(!byId(tree,'history:a'));
    assert(!tree.includes('比赛'),'imported sections leave');
  });
});
