import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clearImport, leftOut, pickerGroups, filterPicker, pickerIds, pickerLevels, allPicked,
  setPicked, currentPicks, applyPicks, folderChoices,
} from '../mods/codexy-projects/dialogs/selection.mjs';
import {
  initials, defaults, homeSection, inOrder, moved, remembered, landingIndex,
  spaceIndex, sectionFor, removeSection, projectFolder, sessionName, sessionLead, projectSection,
  agentName, kidStatus, subTree, topStatus, duration, RANK, canon,
  rootOf, placeOf,
} from '../mods/codexy-projects/model.mjs';
import { KEY, CLAUDE_ARGS, AGY_ARGS } from '../mods/codexy-projects/profile.mjs';
import { homesOf, keepClosed, withHistory } from '../mods/codexy-projects/sessions/history.mjs';
import { resolveSessions } from '../mods/codexy-projects/sessions/identity.mjs';
import {
  managedId, conversationArgs, reporting, idleCandidate, emptyPrompt, resumeArgv, openProject,
  openSession,
} from '../mods/codexy-projects/sessions/launch.mjs';
import { projectFeed, looseItems, sectionItems, arrange, activityGroups } from '../mods/codexy-projects/sidebar/tree.mjs';
const sessionsHere = (...args) => resolveSessions(...args).here;
const tabOf = (id, index = 1) => ({ id, index, named:false, name:String(index) });
const agent = (address, tab, status, extra = {}) => ({ address, tab, status, space:`s-${tab}`, seq:1, pinned:false, focused:false, ...extra });
const cfg = { ...defaults(), sections:[{id:'projects',name:'Projects'},{id:'work',name:'Work'}], membership:{w:'work'} };
const row = (id, tabs, i, tree = null, repo = null) => ({ w:{ id, tabs }, i, tree, g: repo ? { repo } : null });

test('Persist project membership and prefer user names over program titles', () => {
  const c = defaults(); c.sections.push({ id:'work', name:'Work' }); c.membership.a = 'work';
  assert.equal(sectionFor(c, { id:'a' }), 'work');
  assert.equal(sectionFor(c, { id:'new' }), 'projects');
  assert.equal(sectionFor({ ...c, membership: { a:'missing' } }, { id:'a' }), 'projects');
  const removed = removeSection(c, 'work');
  assert.equal(removed.membership.a, 'projects');
  assert.equal(removed.sections.length, 1);
  const noHome = removeSection(c, 'projects');
  assert.deepEqual(noHome.sections.map(s => s.id), ['work'], 'Projects can go like any other section');
  assert.equal(homeSection(noHome), 'work');
  assert.equal(sectionFor(noHome, { id:'new' }), 'work', 'with it gone, the first section left takes what has no section');
  assert.equal(placeOf({ ...noHome, places:{ '/x':'projects' } }, '/x'), 'work', 'and what was placed in it');
  assert.equal(removeSection(noHome, 'work'), noHome, 'the last section stays: projects need one');
  assert.equal(homeSection(c), 'projects', 'while it exists, Projects is the default');
  assert.equal(sectionFor(JSON.parse(JSON.stringify(c)), {id:'a'}), 'work');
  const space = { folder:'/home', tabs:[{id:'t1'}] };
  assert.equal(projectFolder(space, [{tab:'other',cwd:'/wrong'}, {tab:'t1',cwd:'/repo'}]), '/repo');
  assert.equal(projectFolder(space, []), '/home');
  assert.equal(sessionName({id:'t1',named:true,name:'Fix login'}, []), 'Fix login');
  assert.equal(sessionName({id:'t1',named:false,index:1}, [{tab:'t1',program:{name:'Codex'}}]), 'Codex');

  const codex = { tab:'t1', terminal:'t13', program:{ name:'Codex', key:'codex', agent:true, icon:'icons/codex.svg' }, title:'◉ 修复登录问题' };
  const shell = { tab:'t1', terminal:'t14', focused:true, program:{name:'zsh',key:'zsh'}, title:'/repo' };
  assert.equal(sessionName({id:'t1',named:true,name:'Codex'}, [shell,codex]), '修复登录问题');
  assert.equal(sessionName({id:'t1',named:true,name:'我的任务'}, [codex]), '我的任务');
  assert.equal(sessionLead({id:'t1'}, [shell,codex]).program.icon, 'icons/codex.svg');
  assert.equal(sessionName({id:'t1',named:false,index:1}, [shell]), 'zsh');

  const rows = [{w:{id:'a'},g:{repo:'repo'},tree:null},{w:{id:'child'},g:{repo:'repo'},tree:'└─'}];
  assert.equal(projectSection(c, rows[1], rows), 'work');
  assert.equal(projectSection({...c,membership:{...c.membership,child:'projects'}}, rows[1], rows), 'projects');
});

test('Roll up descendants, pins and held completion when ranking sessions', () => {
  // The Agents panel's rules, now carried by the tree.
  assert.equal(agentName({ title:'◉ Fix login', program:{name:'Codex',key:'codex'}, address:'t1' }), 'Fix login');
  assert.equal(agentName({ title:'/repo/path', program:{name:'Codex',key:'codex'}, address:'t1' }), 'Codex');
  assert.equal(agentName({ title:'', address:'t9' }), 't9');
  const agy = { address:'t9', title:'t9', program:{ name:'Antigravity', key:'antigravity' }, sessionTitle:'Review @mentions' };
  const resumedTitle = "cd -- '/Volumes/Storage/Code/PlayGround' && agy --conversation ";
  assert.equal(agentName(agy), 'Review @mentions', 'an AGY pane in a split or pinned row uses the matched session');
  assert.equal(agentName({...agy, title:resumedTitle}), 'Review @mentions', 'matched AGY session title beats stale shell command titles');
  assert.equal(sessionName({id:'t1',named:true,name:'Antigravity'}, [{tab:'t1',terminal:'t9',program:agy.program,title:resumedTitle,sessionTitle:'Review @mentions'}]), 'Review @mentions');
  assert.equal(agentName({...agy, sessionTitle:undefined, title:'Live name'}), 'Live name');
  assert.equal(agentName({...agy, pane_name:'Custom name'}), 'Custom name');
  const listed = new Map([['p1','working']]);
  assert.equal(kidStatus({address:'k',status:'error'}, listed), 'blocked', 'a sub-agent error counts as blocked');
  assert.equal(kidStatus({address:'k',status:'done'}, listed), 'idle', 'a sub-agent is never done: its parent reports');
  assert.equal(kidStatus({address:'p1',status:'idle'}, listed), 'working', 'agents() wins over the raw word');
  assert.equal(topStatus(['idle','working','done']), 'done');
  assert.equal(topStatus(['working','blocked','done']), 'blocked');
  assert.equal(topStatus([]), null);
  assert.deepEqual([30000, 120000, 7200000, 172800000].map(duration), ['<1m','2m','2h','2d']);
  const family = [
    {address:'kid',parent:'p',state:'live'},{address:'grand',parent:'kid',state:'live'},
    {address:'kid2',parent:'p',state:'live'},{address:'gone',parent:'p',state:'finished'},
  ];
  assert.deepEqual(subTree(family,'p').map(s => [s.t.address, s.lines.join('')]), [['kid','├'],['grand','│└'],['kid2','└']], 'tree lines, live only');

  const tree = arrange({
    config: cfg,
    rows: [row('calm',[tabOf('calm-1')],0), row('hot',[tabOf('hot-1'),tabOf('hot-2',2),tabOf('hot-3',3)],1), row('hot-wt',[tabOf('wt-1')],2,'└─','r'), row('w',[tabOf('w-1')],3)],
    agents: [
      agent('a-calm','calm-1','idle'),
      agent('a1','hot-1','idle'), agent('a2','hot-1','working'),
      agent('a3','hot-2','idle',{pinned:true}),
      agent('a4','wt-1','working'),
      agent('a5','w-1','done'),
    ],
    terminals: [{address:'kid',parent:'a1',state:'live',status:'blocked'}],
    priority: true,
  });
  assert.deepEqual(tree.pinned.map(e => e.a.address), ['a3'], 'pinned agents go to the top');
  const hot = tree.sections[0].projects.find(p => p.row.w.id === 'hot');
  assert.equal(tree.sections[0].projects[0].row.w.id, 'hot', 'priority lifts the urgent project');
  assert.equal(tree.sections[0].projects.at(-1).row.w.id, 'calm');
  assert.deepEqual(hot.sessions.map(s => s.tab.id), ['hot-1','hot-3'], 'a session whose agents are all pinned leaves the project; a shell session stays');
  assert.equal(hot.sessions[0].agents[0].a.address, 'a1', 'a parent takes its most urgent sub-agent\'s rank');
  assert.equal(hot.top, 'blocked', 'rollup includes sub-agents');
  assert.equal(hot.count, 3, 'rollup counts pinned agents too: the project still owns them');
  assert.equal(tree.sections[1].top, 'done');
  assert.deepEqual(tree.byStatus.blocked.map(e => e.a.address), ['a1']);
  assert.deepEqual(tree.byStatus.done.map(e => e.a.address), ['a5']);
  assert.equal(tree.order[0], 'a3', 'agent.next starts at the pinned agents');
  assert.equal(new Set(tree.order).size, tree.order.length, 'no agent twice');
  assert.deepEqual([...tree.order].sort(), ['a-calm','a1','a2','a3','a4','a5'], 'every agent is reachable by agent.next');
  const manual = arrange({ config: cfg, rows:[row('calm',[tabOf('calm-1')],0), row('hot',[tabOf('hot-1')],1)], agents:[agent('x','calm-1','idle'),agent('y','hot-1','blocked')], terminals:[] });
  assert.deepEqual(manual.sections[0].projects.map(p => p.row.w.id), ['calm','hot'], 'manual order stays put');
  const heldDone = arrange({ config: cfg, rows:[row('calm',[tabOf('calm-1')],0)], agents:[agent('x','calm-1','idle')], terminals:[], rank: () => RANK.done });
  assert.deepEqual(heldDone.byStatus.done.map(e => e.a.address), ['x'], 'a viewed done agent keeps Done until left');
  const grouped = arrange({ config: cfg, priority: true, rows:[row('a',[tabOf('a1')],0), row('a-wt',[tabOf('a2')],1,'└─','r'), row('b',[tabOf('b1')],2)], agents:[agent('p','a1','idle'),agent('q','b1','working')], terminals:[] });
  assert.deepEqual(grouped.sections[0].projects.map(p => p.row.w.id), ['b','a','a-wt'], 'a worktree stays under its checkout when projects reorder');
});

test('Activity groups by local day with running agents first', () => {
  const now = +new Date(2026, 2, 9, 0, 15), yesterday = +new Date(2026, 2, 8, 0, 10);
  const history = [
    { id:'old', at:yesterday - 11*60000 }, { id:'midnight', at:now - 15*60000, project:'/a' },
    { id:'pinned', pinned:true, at:yesterday }, { id:'last', at:yesterday, project:'/b' },
    { id:'archived', archived:true, at:now }, { id:'live', at:now }, { id:'unpicked', at:now },
  ];
  const index = { projects:[{folder:'/a'},{folder:'/b'}], sessions:history };
  const config = { ...defaults(), folded:{projects:true}, filedTabs:{two:'projects'},
    picks:{ projects:{'/b':true}, sessions:Object.fromEntries(history.slice(0,-1).map(s=>[s.id,true])) } };
  const rows = [row('a',[tabOf('one'),tabOf('two')],0),row('c',[tabOf('three')],1)];
  const agents = [agent('p','one','working',{pinned:true,since:now}), agent('d','one','done',{since:yesterday}),
    agent('w','two','working',{since:now-100}), agent('b','three','idle',{since:yesterday})];
  const terminals = [{address:'k',parent:'b',state:'live',status:'blocked'}];
  const feed = arrange({ config, rows, agents, terminals },
    { index, folderOf:w=>'/'+w.id, inHerdr:id=>id==='live' });
  const groups = activityGroups(feed,{now,ps:[],terminals});
  assert.deepEqual(groups.map(g=>[g.label,...g.items.map(i=>i.entry?.a.address || i.past.id)]),[
    ['Priority','b','d','p','pinned'],['Today','w','midnight'],['Yesterday','last'],['Earlier','old']
  ],'across projects: urgent helpers, unread, pins, filed tabs and only visible imports; dates use local midnight');

  const running = agent('long','two','working',{since:now-5000});
  agents.push(running, agent('recent','one','idle',{since:now-10}),
    agent('overnight','three','working',{since:yesterday-1000}), agent('later','two','idle',{since:yesterday}));
  const dates = () => activityGroups(arrange({config,rows,agents,terminals}),{now,ps:[],terminals})
    .map(g=>[g.label,...g.items.map(i=>i.entry.a.address)]);
  assert.deepEqual(dates(),[
    ['Priority','b','d','p'], ['Today','w','long','recent'], ['Yesterday','overnight','later']
  ],'running sessions lead their own date group, newest first, without changing Priority');
  running.status = 'idle';
  assert.deepEqual(dates()[1],['Today','w','recent','long'],'stopped sessions return to time order');
});

test('Launch dedicated resume terminals and protect interactive prompts', () => {
  const id = '12345678-aaaa-4000-8000-123456789012', name = id.replaceAll('-','');
  const session = {id,kind:'agy',cwd:'/some folder',title:'Continue'};
  const cmd = conversationArgs(session,'space','tab');
  assert.deepEqual(cmd.slice(-4), ['--','agy','--conversation',id]);
  assert.equal(cmd[cmd.indexOf('--name')+1], name);
  assert.throws(()=>conversationArgs({...session,id:'--help'},'a','b'));
  const k = {address:'t1', name, labels:{[KEY]:id}, argv:cmd.slice(-3), state:'live', status:'idle', reported:true, report:{app:'antigravity'}};
  const a = {address:'t1',tab:'tab',status:'idle'};
  assert.equal(managedId(k),id);
  assert.deepEqual(sessionsHere({other:[10]},[{...k,pid:10}],[{id:'other'}]),{},'another managed tab is not a matching daemon');
  assert.deepEqual(sessionsHere({other:[10]},[{address:'t1',pid:10,foreground:{argv:['codex','resume','first']}}],[{id:'other'}]),{});
  for (const diff of [{labels:{}},{address:'remote/t1'},{state:'done'},{argv:['zsh']},{name:'another'}]) {
    assert(!managedId({...k,...diff}));
  }
  assert(reporting(k) && !reporting({...k,report:{app:'claude-code'}}));
  assert(idleCandidate(k,a,[k],{tab:'other'}));
  for (const diff of [{focused:true},{pinned:true},{status:'working'},{status:'blocked'},{status:'done'}]) {
    assert(!idleCandidate(k,{...a,...diff},[k],{}));
  }
  assert(!idleCandidate(k,a,[k,{state:'live',parent:'t1'}],{}));
  assert(!idleCandidate(k,a,[k],{tab:'tab'}));
  assert(!idleCandidate({...k,selection:{}},a,[k],{}));
  assert(emptyPrompt('Welcome\n› ') && emptyPrompt('❯ \n─────────\nmodel'));
  for (const screen of ['shell $', '› still typing', '❯\nsecond line', '❯\n──────\n❯ drafted']) assert(!emptyPrompt(screen));

  const config = {...defaults(),picks:{projects:{'/some folder':true},sessions:{[id]:true}},filed:{[id]:'projects'}};
  const rows = [{w:{id:'space',name:'Example',tabs:[{id:'tab',name:session.title,named:true}]}}];
  const index = {projects:[{folder:session.cwd,name:"Example"}],sessions:[{...session,project:session.cwd,at:10}]};
  const view = live => arrange({config,rows:live ? rows : [],agents:live ? [a] : [],terminals:[k]},
    {index,folderOf:()=>session.cwd,inHerdr:()=>live,bound:live ? {t1:id} : {}});
  assert.deepEqual(pickerLevels(filterPicker(pickerGroups({...index,sections:[]}), 'AGY')).sessions,[id]);
  const open = view(true);
  assert.equal(open.sections[0].projects[0].sessions.length,0,'the managed terminal never adds a second row');
  assert.equal(open.sections[0].loose[0].live.session.tab.id,'tab','same filed position while running');
  assert.equal(view(false).sections[0].loose[0].id,id,'same position after release');
  const rowsInActivity = activityGroups(open,{now:Date.now(),ps:[],terminals:[{...k,turn:0}]}).flatMap(g=>g.items);
  assert.equal(rowsInActivity.length,1);
  assert.equal(rowsInActivity[0].at,10,'browsing without sending does not bump activity');
});

test('Claude history and direct opens share the profile without losing existing terminals', t => {
  const s = {id:'old',kind:'claude',cwd:'/repo',project:'/repo',title:'Saved'};
  const managed = argv => managedId({address:'t1',state:'live',name:s.id,labels:{[KEY]:s.id},argv});
  const plain = ['claude','--resume',s.id];
  const configured = ['claude','--permission-mode','plan','--resume',s.id];
  assert.equal(managed(configured),null);
  CLAUDE_ARGS.push('--permission-mode','plan');
  t.after(() => CLAUDE_ARGS.splice(-2));

  const cmd = conversationArgs(s,'space','tab');
  assert.deepEqual(cmd.slice(cmd.indexOf('--')+1),configured);
  assert.deepEqual(openSession(s,{homes:new Map([[s.project,'space']])}).commands.at(-1)[1].argv,configured);
  assert.equal(managed(configured),s.id);
  assert.equal(managed(plain),s.id);
  assert.equal(managed([...configured,'extra']),null);
  assert.equal(managed([...configured.slice(0,-1),'other']),null);
  assert.equal(managed(['claude','--permission-mode','default','--resume',s.id]),null);
  assert.deepEqual(resumeArgv({...s,kind:'codex'}),['codex','resume',s.id]);
  assert.equal(managed(['codex',...CLAUDE_ARGS,'resume',s.id]),null);

  const agy = {id:'old',kind:'agy',cwd:'/repo',project:'/repo',title:'Saved AGY'};
  const agyPlain = ['agy','--conversation',agy.id];
  const agyConfigured = ['agy','--dangerously-skip-permissions','--conversation',agy.id];
  assert.equal(managed(agyConfigured),null);
  AGY_ARGS.push('--dangerously-skip-permissions');
  t.after(() => AGY_ARGS.splice(-1));

  const agyCmd = conversationArgs(agy,'space','tab');
  assert.deepEqual(agyCmd.slice(agyCmd.indexOf('--')+1),agyConfigured);
  assert.deepEqual(openSession(agy,{homes:new Map([[agy.project,'space']])}).commands.at(-1)[1].argv,agyConfigured);
  assert.equal(managed(agyConfigured),agy.id);
  assert.equal(managed(agyPlain),agy.id);
  assert.deepEqual(resumeArgv({...agy,kind:'codex'}),['codex','resume',agy.id]);
  assert.equal(managed(['codex',...AGY_ARGS,'resume',agy.id]),null);
});

test('Live agents stay reachable when their saved project is archived or no longer listed', () => {
  const config = {...defaults(),picks:{projects:{'/old':true},sessions:{saved:true}},archived:{projects:{'/old':true}}};
  const rows = [row('a',[tabOf('tab')],0)], agents = [agent('t1','tab','working',{since:1000})];
  for (const projects of [[{folder:'/old'}],[]]) {
    const index = {projects,sessions:[{id:'saved',project:'/old',at:1}]};
    const tree = arrange({config,rows,agents,terminals:[]},{index,folderOf:()=>'/a',bound:{t1:'saved'}});
    assert.deepEqual(tree.order,['t1']);
    const feed = activityGroups(tree,{now:2000,ps:[],terminals:[]});
    assert.deepEqual(feed.flatMap(g=>g.items.map(i=>i.entry?.a.address)),['t1']);
  }
});

test('Merge and filter the import, place history, archive and resolve live owners', () => {
  const LINKS = { '/link': '/real' };
  assert.equal(canon('/link/app/x', LINKS), '/real/app/x', 'a symlinked folder reads as its real path');
  assert.equal(canon('/linked', LINKS), '/linked', 'only whole path parts');
  assert.equal(rootOf('/real/kaggle/one/src', ['/real/kaggle', '/real/kaggle/one', '/real/x']), '/real/kaggle/one', 'the nearest project wins');
  assert.equal(rootOf('/real/kagglefoo', ['/real/kaggle']), null);
  assert.deepEqual(resumeArgv({ kind:'codex', id:'c' }), ['codex','resume','c']);
  assert.deepEqual(resumeArgv({ kind:'claude', id:'k' }), ['claude','--resume','k']);
  assert.deepEqual(resumeArgv({ kind:'pi', id:'p' }), ['pi','--session','p']);
  assert.equal(managedId({address:'t10',state:'live',name:'p',labels:{[KEY]:'p'},argv:['pi','--session','p']}),'p');

  const index = {
    links: LINKS,
    sections: [{ id:'codex-a', name:'比赛', folded:false }, { id:'codex-b', name:'Later', folded:true }, { id:'codex-c', name:'Work', folded:false }],
    projects: [{ folder:'/real/app', name:'App', section:'codex-a' }, { folder:'/real/api', name:'Api', section:'codex-a' }, { folder:'/real/mine', name:'Mine', section:'codex-b' }, { folder:'/real/bare', name:'Bare', section:null }],
    sessions: [
      { id:'s1', kind:'codex', title:'Old', cwd:'/real/app', at:1, project:'/real/app', section:null, pinned:false, archived:false },
      { id:'s2', kind:'claude', title:'New', cwd:'/real/app/sub', at:9, project:'/real/app', section:null, pinned:false, archived:false },
      { id:'s3', kind:'codex', title:'Pinned', cwd:'/real/app', at:0, project:'/real/app', section:null, pinned:true, archived:false },
      { id:'s4', kind:'codex', title:'Filed', cwd:'/real/api', at:5, project:'/real/api', section:'codex-b', pinned:false, archived:false },
      { id:'s5', kind:'claude', title:'At home', cwd:'/home', at:4, project:null, section:null, pinned:false, archived:false },
      { id:'s6', kind:'codex', title:'Mine', cwd:'/real/mine', at:3, project:'/real/mine', section:null, pinned:false, archived:false },
      { id:'s7', kind:'codex', title:'Shelved', cwd:'/real/app', at:2, project:'/real/app', section:null, pinned:false, archived:true },
    ],
    skipped: { 'sub-agent': 3, automation: 2 },
  };

  // The dialog's list: Codex's structure, every session once.
  const picker = pickerGroups(index);
  assert.deepEqual(picker.groups.map(g => g.section?.name ?? null), ['比赛','Later','Work',null], 'a group for what has no section, last');
  assert.deepEqual(picker.groups[0].projects.map(p => [p.name, p.sessions.map(s => s.id)]), [['App',['s2','s1','s3']], ['Api',[]]], 'newest first; a filed thread isn\'t under its project too');
  assert.deepEqual(picker.groups[1].loose.map(s => s.id), ['s4']);
  assert.deepEqual(picker.groups[1].projects.map(p => p.name), ['Mine']);
  assert.deepEqual(picker.groups[3].projects.map(p => p.name), ['Bare']);
  assert.deepEqual(picker.groups[3].loose.map(s => s.id), ['s5']);
  assert.deepEqual(picker.archived.map(s => s.id), ['s7'], 'archived in Codex: on their own');
  const listed = pickerLevels(picker);
  assert.deepEqual([...listed.sessions, ...listed.archived].sort(), index.sessions.map(s => s.id).sort(), 'every session is listed exactly once');
  assert.deepEqual(listed.projects.length, index.projects.length);

  const found = filterPicker(picker, 'NEW');
  assert.deepEqual(pickerLevels(filterPicker(picker, 'CLAUDE')).sessions.sort(), ['s2','s5']);
  assert.deepEqual(found.groups.map(g => g.section?.name), ['比赛'], 'groups without a match leave');
  assert.deepEqual(found.groups[0].projects.map(p => p.sessions.map(s => s.id)), [['s2']]);
  assert.deepEqual(filterPicker(picker, '比赛').groups[0].projects[0].sessions.length, 3, 'a matching section keeps what\'s under it');
  assert.deepEqual(filterPicker(picker, 'app').groups[0].projects.map(p => [p.name, p.sessions.length]), [['App',3]], 'and so does a matching project');
  assert.deepEqual(filterPicker(picker, 'shelved').archived.map(s => s.id), ['s7']);
  assert.equal(filterPicker(picker, '  '), picker);

  const none = { sections:{}, projects:{}, sessions:{} };
  const appRow = picker.groups[0].projects[0];
  assert.deepEqual(pickerIds(appRow), { projects:['/real/app'], sessions:['s2','s1','s3'] });
  assert.deepEqual(pickerIds(picker.groups[1]), { sections:['codex-b'], projects:['/real/mine'], sessions:['s6','s4'] });
  const ticked = setPicked(none, pickerIds(appRow), true);
  assert.deepEqual(none, { sections:{}, projects:{}, sessions:{} }, 'the old choice is untouched');
  assert(allPicked(ticked, pickerIds(appRow)));
  assert(!allPicked(setPicked(ticked, { sessions:['s1'] }, false), pickerIds(appRow)), 'one out, no longer all');
  assert.deepEqual(setPicked(ticked, pickerIds(appRow), false), none, 'off again leaves no trace');
  assert.equal(leftOut(index), 'Not listed: 3 sub-agent, 2 automation.');
  assert.equal(leftOut({ skipped:{} }), '');

  // All of it, as the old full import was.
  const mine = { ...defaults(), sections:[{id:'projects',name:'Projects'},{id:'hand',name:'Work'}], membership:{ filed:'hand' }, folders:{} };
  const every = setPicked(none, { sections:listed.sections, projects:listed.projects, sessions:[...listed.sessions, ...listed.archived] }, true);
  const merged = applyPicks(mine, index, every, [{ id:'loose', folder:'/link/app/sub' }, { id:'filed', folder:'/real/mine' }, { id:'other', folder:'/elsewhere' }]);
  assert.deepEqual(merged.sections.map(s => s.name), ['Projects','Work','比赛','Later'], 'Codex sections follow, a same-named one merges');
  assert.equal(merged.imports['codex-c'], 'hand');
  assert.equal(merged.folded['codex-b'], true, 'Codex\'s folded sections stay folded');
  assert.equal(merged.membership.loose, 'codex-a', 'an open project joins its Codex section');
  assert.equal(merged.membership.filed, 'hand', 'one filed by hand stays');
  assert.equal(merged.places['/real/mine'], 'hand', 'and is remembered there');
  assert.equal(merged.membership.other, undefined);
  assert.equal(mine.sections.length, 2, 'the old config is untouched');
  const again = applyPicks(merged, index, every, []);
  assert.deepEqual(again.sections, merged.sections, 'importing twice adds nothing');
  assert.deepEqual(again.places, merged.places);
  assert.deepEqual(currentPicks(again), { sections:every.sections, projects:every.projects, sessions:every.sessions }, 'the dialog reopens on the last choice');

  const moved = { ...merged, places:{ ...merged.places, '/real/bare':'hand' } };
  assert.equal(applyPicks(moved, index, every, []).places['/real/bare'], 'hand', 'applying again keeps a later move');
  const cleared = clearImport(merged);
  assert.deepEqual(cleared.sections.map(s => s.name), ['Projects','Work'], 'removing takes only what the import added');
  assert.equal(cleared.membership.loose, 'projects');
  assert.equal(cleared.membership.filed, 'hand');
  assert.equal(cleared.imports, undefined);
  assert.equal(cleared.picks, undefined);
  assert.equal(placeOf(cleared, '/real/app'), 'projects');
  assert.deepEqual(clearImport({ ...merged, archived:{ sessions:{ s1:true, s2:false } } }).picks, { projects:{}, sessions:{ s1:true } }, 'what you archived yourself stays archived');
  assert.equal(removeSection(merged, 'codex-a').sections.some(s => s.id === 'codex-a'), false);
  assert.equal(placeOf(removeSection(merged, 'codex-a'), '/real/app'), 'projects', 'a removed section\'s closed projects go home too');

  // Unticking takes back only that.
  const fewer = setPicked(every, { sections:['codex-a'] }, false);
  const noContest = applyPicks(merged, index, fewer, []);
  assert.deepEqual(noContest.sections.map(s => s.name), ['Projects','Work','Later'], 'an unticked section leaves');
  assert.equal(noContest.membership.loose, 'projects', 'and what was in it goes home');
  assert.equal(placeOf(noContest, '/real/api'), 'projects', 'closed ones too');
  const handOnly = applyPicks(merged, index, setPicked(every, { sections:['codex-c'] }, false), []);
  assert(handOnly.sections.some(s => s.id === 'hand'), 'a section of your own stays when its namesake is unticked');

  const folders = { app:'/link/app', wt:'/real/app/.worktrees/x' };
  const open = [{ w:{ id:'wt', tabs:[] }, tree:'└─', i:0 }, { w:{ id:'app', tabs:[] }, tree:null, i:1 }];
  const history = (config, inHerdr) => arrange({ config, rows:open, agents:[], terminals:[] }, { index, folderOf:s => folders[s.id], inHerdr });
  const treeNow = history(merged);
  const sectionNamed = (tree, name) => tree.sections.find(e => e.section.name === name);
  const contest = sectionNamed(treeNow, '比赛');
  assert.deepEqual(contest.closed.map(p => p.name), ['Api'], 'an open project isn\'t also listed closed');
  const app = treeNow.sections.flatMap(e => e.projects).find(p => p.row.w.id === 'app');
  assert.deepEqual(app.history.map(s => s.id), ['s3','s2','s1'], 'the checkout, not its worktree, holds history: pinned, then newest');
  assert.deepEqual(treeNow.sections.flatMap(e => e.projects).find(p => p.row.w.id === 'wt').history, []);
  assert.deepEqual(sectionNamed(treeNow, 'Later').loose.map(s => s.id), ['s4'], 'a thread filed in a section stays there');
  assert.deepEqual(contest.closed[0].sessions, [], 'and isn\'t repeated under its project');
  assert.deepEqual(sectionNamed(treeNow, 'Projects').loose.map(s => s.id), ['s5'], 'no project, no section: the default section');
  assert.deepEqual(sectionNamed(treeNow, 'Projects').closed.map(p => p.name), ['Bare']);
  assert.deepEqual(sectionNamed(treeNow, 'Work').closed.map(p => p.name), ['Mine'], 'a closed project keeps its place');
  assert.deepEqual(history(merged, id => id === 's2').sections.flatMap(e => e.projects).find(p => p.row.w.id === 'app').history.map(s => s.id), ['s3','s1'], 'a session running here is a live row instead');
  const noLater = removeSection(merged, 'codex-b');
  assert.deepEqual(sectionNamed(history(noLater), '比赛').closed[0].sessions.map(s => s.id), ['s4'], 'its section removed, a thread falls back to its project');
  assert.equal(withHistory(treeNow, { config:merged, index:null, rows:open, folderOf:() => '' }), treeNow, 'no index yet, nothing added');

  // Each level stands alone.
  const onlyThese = picks => history(applyPicks(mine, index, setPicked(none, picks, true), []));
  const nothing = history(mine);
  assert.deepEqual(nothing.sections.map(e => [e.closed, e.loose]), [[[],[]], [[],[]]], 'nothing ticked, nothing added');
  assert.deepEqual(nothing.archived, { projects:[], sessions:[] });
  assert.deepEqual(nothing.sections.flatMap(e => e.projects).find(p => p.row.w.id === 'app').history, [], 'not even under an open project');
  const sectionOnly = onlyThese({ sections:['codex-a'] });
  assert.deepEqual(sectionNamed(sectionOnly, '比赛').closed, [], 'a section alone brings only itself');
  const projectOnly = onlyThese({ projects:['/real/api'] });
  assert.deepEqual(sectionNamed(projectOnly, 'Projects').closed.map(p => [p.name, p.sessions]), [['Api',[]]], 'a project without its section goes to Projects, without its sessions');
  assert.equal(sectionNamed(projectOnly, '比赛'), undefined);
  const sessionOnly = onlyThese({ sessions:['s6'] });
  assert.deepEqual(sectionNamed(sessionOnly, 'Projects').loose.map(s => s.id), ['s6'], 'a session without its project stays reachable');
  assert.deepEqual(sectionNamed(sessionOnly, 'Projects').closed, []);
  const underOpen = onlyThese({ sessions:['s2'] }).sections.flatMap(e => e.projects).find(p => p.row.w.id === 'app');
  assert.deepEqual(underOpen.history.map(s => s.id), ['s2'], 'under its project if that project is open, ticked or not');
  assert.deepEqual(applyPicks(mine, index, setPicked(none, { projects:['/real/app'] }, true), [{ id:'x', folder:'/real/app' }]).membership.x, 'projects', 'a ticked project stays in Projects without its section');
  assert.deepEqual(applyPicks(mine, index, setPicked(none, { sections:['codex-a'] }, true), [{ id:'x', folder:'/real/app' }]).membership.x, undefined, 'an unticked project\'s space isn\'t moved');

  // Archive: this tree's own, on top of what Codex already archived.
  assert.deepEqual(treeNow.archived.sessions.map(s => s.id), ['s7'], 'archived in Codex and ticked: in the archive');
  assert(!app.history.some(s => s.id === 's7'), 'not under its project');
  const untickedShelf = history(applyPicks(mine, index, setPicked(every, { sessions:['s7'] }, false), []));
  assert.deepEqual(untickedShelf.archived.sessions, [], 'not ticked, not listed');
  const withArchive = archived => history({ ...merged, archived });
  const shelved = withArchive({ sessions:{ s1:true } });
  assert.deepEqual(shelved.archived.sessions.map(s => s.id), ['s7','s1'], 'archived here joins them, newest first');
  assert(!shelved.sections.flatMap(e => e.projects).find(p => p.row.w.id === 'app').history.some(s => s.id === 's1'));
  assert.deepEqual(withArchive({ sessions:{ s7:false } }).archived.sessions, [], 'unarchived here comes back');
  assert(withArchive({ sessions:{ s7:false } }).sections.flatMap(e => e.projects).find(p => p.row.w.id === 'app').history.some(s => s.id === 's7'));
  const projectShelved = withArchive({ projects:{ '/real/api':true } });
  assert.deepEqual(sectionNamed(projectShelved, '比赛').closed, [], 'an archived project leaves its section');
  assert.deepEqual(projectShelved.archived.projects.map(p => p.name), ['Api'], 'for the archive');
  assert.deepEqual(history(merged, id => id === 's7').archived.sessions, [], 'running here, it\'s a live row');
  assert.deepEqual(withArchive({ sessions:{} }).archived.sessions.map(s => s.id), ['s7'], 'no mark of ours: archived in Codex until Codex says otherwise');

  const homes = homesOf(open, index, s => folders[s.id]);
  assert.deepEqual(openSession(index.sessions[1], { config:merged, index, homes }).commands, [
    ['space.select', { id:'app' }],
    ['tab.new', { space:'app', folder:'/real/app/sub', name:'New', argv:['claude','--resume','s2'] }],
  ], 'project open: a tab, in the folder the session ran in');
  const closedOpen = openSession(index.sessions[3], { config:merged, index, homes });
  assert.deepEqual(closedOpen.commands, [['space.new', { name:'Api', folder:'/real/api', tab:'Filed', argv:['codex','resume','s4'], machine:'' }]], 'project closed: a space named for it');
  assert.deepEqual(closedOpen.adding, { '/real/api':'codex-a' }, 'that joins the project\'s section');
  assert.deepEqual(openSession(index.sessions[4], { config:merged, index, homes }).commands[0][1].name, 'home', 'no project: named for the folder');
  assert.deepEqual(openProject(index.projects[1], merged), { adding:{ '/real/api':'codex-a' }, commands:[['space.new', { name:'Api', folder:'/real/api', machine:'' }]] });
  assert.equal(openSession({ ...index.sessions[1], title:'x'.repeat(200) }, { config:merged, index, homes }).commands[1][1].name.length, 60, 'a long title doesn\'t make a long tab');

  const codexHere = { argv:['codex'] };
  const here = sessionsHere({ s1:[5,6], s4:[99], s6:[70] }, [
    { address:'t1', pid:5, cwd:'/real/app' },
    { address:'t2', pid:8, foreground:{ pid:9, argv:['claude','--resume','s2'] }, cwd:'/real/app/sub' },
    { address:'t3', pid:11, cwd:'/real/mine', title:'Mine | mine', foreground:codexHere },
    { address:'t4', pid:12, cwd:'/real/api', title:'⠼ Fil... | api', foreground:codexHere },
  ], index.sessions);
  assert.deepEqual(here, { s1:'t1', s2:'t2', s4:'t4', s6:'t3' }, 'by process, by resume command, by title and folder, through a spinner and a cut-off title');
  assert.deepEqual(sessionsHere({}, [{ address:'t4', cwd:'/real/api', title:'Filed | api', pid:1, foreground:codexHere }], index.sessions), {}, 'a title alone proves nothing unless the session is open somewhere');
  assert.deepEqual(sessionsHere({ s4:[99] }, [{ address:'t4', cwd:'/real/api', title:'Filed | api', pid:1, foreground:{ argv:['zsh'] } }], index.sessions), {}, 'and a shell that happens to have that title isn\'t it');
  // `claude attach` takes the 8-char id, not the whole one.
  {
    const id = '00000020-0000-4000-8000-000000000020';
    const claude = [{ id, kind:'claude', title:'Attached', cwd:'/p', at:1 }];
    const attached = [{ address:'t1', pid:2, cwd:'/p', title:'Attached', foreground:{ pid:3, argv:['claude','attach','00000020'] } }];
    assert.deepEqual(sessionsHere({ [id]:[9] }, attached, claude), { [id]:'t1' }, 'the attach client names the session by its short id');
    const other = [{ address:'t1', pid:2, cwd:'/p', title:'Attached', foreground:{ argv:['claude','attach','00000021'] } }];
    assert.deepEqual(sessionsHere({ [id]:[9] }, other, claude), {}, 'and a similar id stays unmatched');
  }

  // Codex's CLI shares one process, under the first terminal. Holding a session doesn't mean showing it.
  {
    const daemon = [100,10,1];
    const codex = [{ id:'a', kind:'codex', title:'A', cwd:'/p', at:3 },{ id:'b', kind:'codex', title:'B', cwd:'/p', at:2 },{ id:'c', kind:'codex', title:'C', cwd:'/p', at:1 },{ id:'d', kind:'codex', title:'D', cwd:'/other', at:4 }];
    const resumed = (address, pid, fg, id, title) => ({ address, pid, cwd:'/p', title, foreground:{ pid:fg, argv:['codex','resume',id] } });
    const three = [resumed('t1',1,10,'a','A'),resumed('t2',2,20,'b','B'),resumed('t3',3,30,'c','C')];
    assert.deepEqual(sessionsHere({ a:daemon, b:daemon, c:daemon }, three, codex), { a:'t1', b:'t2', c:'t3' }, 'each session in the terminal that resumed it');
    assert.deepEqual(sessionsHere({ a:daemon, b:daemon, c:daemon, d:daemon }, three, codex), { a:'t1', b:'t2', c:'t3' }, 'held by that process but shown nowhere: not here');
    const fresh = [{ address:'t1', pid:1, cwd:'/p', title:'A', foreground:{ pid:10, argv:['codex'] } },{ address:'t2', pid:2, cwd:'/p', title:'B', foreground:{ pid:20, argv:['codex'] } }];
    assert.deepEqual(sessionsHere({ a:daemon, b:daemon }, fresh, codex), { a:'t1', b:'t2' }, 'fresh ones by their titles');
    const native = {address:'t5',pid:50,cwd:'/p',title:'A | repo',status:{app:'codex'},argv:['zsh','-c','codex']};
    const idle = {...native,reported:true,turn:6,created_ms:100,foreground:{pid:51,argv:['codex','--no-daemon']}};
    const local = [{...codex[0],cliCreated:120}, {...codex[1],cliCreated:130}];
    const host = {...idle,foreground:{pid:10,argv:['codex']}};
    const client = {...resumed('t2',2,20,'b','B | repo'),reported:true};
    assert.deepEqual(sessionsHere({b:daemon},[host,client],local),{a:'t5',b:'t2'},
      'the last open file in a shared daemon can belong to a different terminal');
    assert.deepEqual(sessionsHere({b:daemon},[host,client],codex),{b:'t2'},
      'a conflicting title rules out the daemon even when the host cannot be identified');
    assert.deepEqual(sessionsHere({},[idle],local),{a:'t5'},'an idle CLI can close its rollout before its tab closes');
    assert.deepEqual(sessionsHere({},[{...idle,cwd:'/link'}],local,{links:{'/link':'/p'}}),{a:'t5'});
    for (const diff of [{reported:false},{turn:0},{title:'A… | repo'},{title:'A'},{cwd:'/wrong'},{created_ms:150}]) {
      assert.deepEqual(sessionsHere({},[{...idle,...diff}],local),{},'do not turn a stale or partial title into an ID');
    }
    assert.deepEqual(sessionsHere({},[idle],[...local,{...local[0],id:'copy'}]),{},'never guess between identical titles');
    assert.deepEqual(sessionsHere({},[idle,{...idle,address:'t6',pid:60}],local),{},'nor between two terminals');
    const switched = {...idle,foreground:{pid:51,argv:['codex','--no-daemon','resume','b']}};
    assert.deepEqual(sessionsHere({a:[51,50]},[switched],local),{a:'t5'},'a switch supersedes the launch ID');
    assert.deepEqual(sessionsHere({},[switched],local),{a:'t5'},'switching to a new idle CLI thread supersedes the launch ID too');
    assert.deepEqual(sessionsHere({},[switched],codex),{},'a current title contradicting the launch is not evidence for either old thread');
    assert.deepEqual(sessionsHere({},[switched],[local[1]]),{},'a new conversation may not be indexed yet');
    assert.deepEqual(sessionsHere({},[{...switched,title:'Another… | repo'}],codex),{},
      'a truncated but conflicting title is not proof of the launch ID');
    assert.deepEqual(sessionsHere({},[{...switched,title:'B… | repo'}],codex),{b:'t5'});
    assert.deepEqual(sessionsHere({a:[]},[idle],local),{},'multiple file owners are not proof of a unique foreground process');
    assert.deepEqual(sessionsHere({a:[51,50]},[switched],[local[1]]),{},'the old launch cannot reclaim the terminal when the new ID is missing');
    const previous = {t5:{kind:'codex',pid:50,fg:51,created_ms:100,sid:'a',cwd:'/p'}};
    assert.deepEqual(sessionsHere({},[{...switched,title:''}],local,{previous}),{a:'t5'},'a brief gap cannot resurrect the launch ID');
    for (const diff of [{pid:99},{created_ms:101},{foreground:{pid:77,argv:['codex']}},{status:null,foreground:{name:'zsh',pid:50}}]) {
      assert.deepEqual(sessionsHere({},[{...idle,title:'',...diff}],local,{previous}),{},'old proof must not cross processes or a normal exit');
    }
    assert.deepEqual(sessionsHere({a:[51,50]},[{...idle,title:'B | repo'}],local),{a:'t5'},'a private process beats a stale title');
    const attached = {...native,foreground:{pid:51,argv:['claude','--resume','old']},status:{app:'claude-code'}};
    assert.deepEqual(sessionsHere({new:[51,50]},[attached],[{id:'old',kind:'claude'},{id:'new',kind:'claude'}]),{new:'t5'});
    assert.deepEqual(sessionsHere({a:daemon,b:daemon},[native],codex),{a:'t5'},'a reported Codex CLI can lack a foreground field');
    assert.deepEqual(sessionsHere({a:daemon,b:daemon},[native],[codex[0],{...codex[1],title:'A'}]),{},
      'identical titles in a shared daemon do not identify the session to retain');
    assert.deepEqual(sessionsHere({a:daemon,b:daemon},[native,{...native,address:'t6',pid:60}],codex),{},
      'one title shared by two terminals does not identify which terminal to close');
    const explicit='00000000-0000-4000-8000-000000000001';
    assert.deepEqual(sessionsHere({},[{...native,argv:['codex','resume','--model','demo',explicit]}],[{...codex[0],id:explicit}]),
      {[explicit]:'t5'},'Codex can have options before the session ID');
    assert.deepEqual(sessionsHere({},[{address:'t5',argv:['pi','--session','a']}],[{id:'a',kind:'pi'}]),{a:'t5'},
      'a directly launched CLI can name its session without a foreground child');
    assert.deepEqual(sessionsHere({},[{address:'t5',foreground:{argv:['echo','a']}}],codex),{},
      'an arbitrary command mentioning an ID is not a resumed conversation');
    assert.deepEqual(sessionsHere({},[{address:'t5',foreground:{argv:['echo','codex','resume','a']}}],codex),{},
      'an arbitrary command mentioning the CLI is not a resumed conversation either');
    assert.deepEqual(sessionsHere({},[{address:'t5',foreground:{argv:['node','/tools/codex','resume','a']}}],codex),{a:'t5'});
    for (const kind of ['pi','agy']) {
      const terminal = {address:'t6',pid:12,foreground:{pid:13,argv:resumeArgv({id:'old',kind})}};
      const rows = [{id:'old',kind},{id:'current',kind}];
      assert.deepEqual(sessionsHere({current:[13,12]},[terminal],rows),{current:'t6'},'a live session can supersede its launch ID');
      assert.deepEqual(sessionsHere({current:[13,12],old:[13,12]},[terminal],rows),{},'no guess between two open sessions');
      assert.deepEqual(sessionsHere({current:[13,12]},[terminal],[rows[0]]),{},'opening the old ID must not jump to the new session');
    }
    assert.deepEqual(sessionsHere({ a:daemon, d:daemon }, fresh, [codex[3]]), {}, 'a shared process alone cannot identify the clicked session');
    assert.deepEqual(sessionsHere({ a:daemon }, [{ address:'t1', pid:1, cwd:'/p', foreground:{ pid:10, argv:['codex'] } }], codex), { a:'t1' }, 'with nothing surer, who holds it');
    const claude = [{ id:'x', kind:'claude', title:'T', cwd:'/p', at:5 },{ id:'y', kind:'claude', title:'T', cwd:'/p', at:9 }];
    assert.deepEqual(sessionsHere({ x:[50,1], y:[70,60,50,1] }, [{ address:'t1', pid:1, cwd:'/p', foreground:{ pid:50, argv:['claude'] } }], claude), { x:'t1' }, 'a session started inside another isn\'t the one the terminal shows');
  }

  // Add project's list: no disk needed for what's known, open ones last.
  const known = index.projects.slice(0, 2).map(p => ({ folder:p.folder, name:p.name }));
  assert.deepEqual(folderChoices({ known, open:['/real/app'], beside:['/real/app','/real/new'] }).map(c => [c.name, c.parent, c.open]),
    [['Api','/real',false], ['new','/real',false], ['App','/real',true]], 'each once, by its known name');
  assert.deepEqual(folderChoices({ known, open:[], query:'API' }).map(c => c.name), ['Api'], 'filtered');
  assert.deepEqual(folderChoices({ known, open:[], query:'/real/app' }).map(c => c.name), ['App'], 'by path too');
  const nested = [{ folder:'/code/tools/inner', name:'inner' }, { folder:'/code/my-tools', name:'my-tools' }, { folder:'/code/tools', name:'tools' }];
  assert.deepEqual(folderChoices({ known:nested, open:[], query:'tool' }).map(c => c.name), ['tools','my-tools','inner'], 'the folder named for the query first, since Enter takes the first row');
  assert.deepEqual(folderChoices({ known:nested, open:['/code/tools'], query:'tool' }).map(c => c.name), ['my-tools','inner','tools'], 'open ones still last');
  assert.deepEqual(folderChoices({ known:nested, open:[] }).map(c => c.name), ['inner','my-tools','tools'], 'no query, no reordering');
});

test('conflicting Pi launch IDs cannot mark the wrong history row as open', () => {
  const rows = ['left', 'right'].map(id => ({id, kind:'pi'}));
  const pi = {address:'t1', pid:45, argv:['pi','--session','left','--session','right']};
  assert.deepEqual(resolveSessions({}, [pi], rows).here, {});
  assert.deepEqual(resolveSessions({right:[45]}, [pi], rows).here, {right:'t1'});
});

test('Closing a CLI-only tab retains the chosen project and section', () => {
  const config=defaults(), folder='/cli/only', tab='tab', space='space';
  config.sections.push({id:'work',name:'Work'});
  config.imports={source:'work'};
  config.order={projects:['earlier',space]};
  const session={id:'local',title:'Before',cwd:folder,kind:'codex',at:1,section:'source',project:null};
  const index={projects:[],sessions:[session,{...session,id:'other'}]};
  const closed={tab,space,folder,section:'projects',ids:['local'],at:42};
  const tree=()=>arrange({config,rows:[],agents:[],terminals:[]},{index});
  assert(keepClosed(config,index,closed));
  assert.deepEqual(config.order.projects,['earlier',folder]);
  const home=tree().sections[0].closed[0];
  assert.equal(home.folder,folder,'preserve a local project even without a desktop assignment');
  assert.deepEqual(home.sessions.map(s=>s.id),['local'],'closing one session does not import its siblings');
  assert.equal(tree().sections[1].loose.length,0,'the local project wins over an unselected thread in a synced section');
  const saved=home.sessions[0];
  assert.equal(saved.at,1,'closing a tab is not a new message');
  assert.equal(projectFeed([],[{id:'newer',at:20},saved],{},1).rows[0].key,'local','retain the live row’s recency when paginating');
  assert.equal(openSession(saved,{config,index,homes:new Map()}).adding[folder],'projects');
  assert.equal(homesOf([{w:{id:space}}],index,()=>folder,config).get(folder),space,'opening the project absorbs its history');
  const filed={...defaults(),filedTabs:{tab:'projects'},folded:{projects:true},order:{projects:[space,'session:tab']}};
  assert(keepClosed(filed,index,closed));
  assert.deepEqual(filed.picks.projects,{},'a filed tab needs no empty closed project');
  const mixed=arrange({config:filed,rows:[row(space,[],0)],agents:[],terminals:[]},{index,folderOf:()=>folder});
  assert.deepEqual(mixed.items.get('projects').map(i=>i.key),[folder,'session:local'],'a CLI project keeps its place above its saved session');
  assert(filed.folded.projects);
  assert.equal(clearImport(filed).kept,undefined);
  assert.equal(keepClosed({...defaults(),archived:{sessions:{local:true}}},index,closed),false,'never unarchive on native close');
});

test('Keep the drag order and a valid default section', () => {
  assert.deepEqual(moved(['a','b','c'],'a','c',true),['b','c','a']);
  assert.deepEqual(moved(['a','b','c'],'c','a',false),['c','a','b']);
  assert.deepEqual(moved(['a','b','c'],'b','c',false),['a','b','c'],'before its next one: where it was');
  assert.deepEqual(moved(['a','b'],'x','b',false),['a','x','b'],'from another list');
  assert.deepEqual(moved(['a','b'],'b',null),['b','a'],'no target: the top');
  assert.deepEqual(remembered(['x','a','y','b'],['b','a']),['x','y','b','a'],'other lists keep their order');
  assert.deepEqual(inOrder(['n1','a','n2','b'],['b','a']),['b','a','n1','n2'],'what was never dragged follows, as it was');
  assert.deepEqual(inOrder([{ id:1 },{ id:2 }],[2],x => x.id).map(x => x.id),[2,1]);

  // space.move and tab.move take the place it ends up in.
  assert.equal(landingIndex(['a','b','c'],'a',3),3,'to the end');
  assert.equal(landingIndex(['a','b','c'],'c',0),1,'to the front');
  assert.equal(landingIndex(['a','b','c'],'a',2),2,'between the others');
  const s = (id, machine = null) => ({ id, machine });
  const all = [s('a'),s('b'),s('c'),s('d')];
  assert.equal(spaceIndex(all,'a',[s('b'),s('a'),s('c')]),2,'in front of the next one in its section');
  assert.equal(spaceIndex(all,'d',[s('a'),s('d'),s('b')]),2);
  assert.equal(spaceIndex(all,'a',[s('c'),s('a')]),3,'last: behind the one before it');
  assert.equal(spaceIndex(all,'a',[s('a')]),null,'alone in its section: spaces stay put');
  assert.equal(spaceIndex([...all,s('r','m')],'r',[s('a'),s('r','m')]),null,'spaces stay in their machine');

  // A section's list: open and closed mixed, open ones in their spaces' order.
  const open = (id, tree = null, repo = id) => ({ row:{ w:{ id }, tree, g:{ repo } }, count:0, top:null });
  const entry = { projects:[open('a'),open('wt','└─','a'),open('b')], closed:[{ folder:'/c' },{ folder:'/d' }] };
  const keyOf = row => row.w.id;
  const shape = items => items.map(i => i.group ? i.group.map(p => p.row.w.id).join('+') : i.closed.folder);
  assert.deepEqual(shape(sectionItems(entry,keyOf,[])),['a+wt','b','/c','/d'],'never dragged: open first');
  assert.deepEqual(shape(sectionItems(entry,keyOf,['a','/d','b','/c'])),['a+wt','/d','b','/c'],'a worktree stays with its checkout');
  assert.deepEqual(shape(sectionItems(entry,keyOf,['b','/d','a','/c'])),['b','/d','a+wt','/c'],'manual order works across open and closed projects');
  assert.deepEqual(shape(sectionItems({ projects:[open('a')] },keyOf,['a'])),['a'],'no index yet: no closed ones');
  assert.deepEqual(shape(sectionItems({ projects:[open('a'),open('other','└─','z')] },keyOf,[])),['a','other'],'a worktree away from its checkout stands alone');

  // Sessions: the saved order, and a section can take one from anywhere.
  const index = { links:{}, sections:[{ id:'codex-s', name:'S' }], projects:[{ folder:'/p', name:'P', section:'codex-s' }],
    sessions:[{ id:'x', at:3, pinned:false, project:'/p', section:null },{ id:'y', at:2, pinned:false, project:'/p', section:null },{ id:'z', at:1, pinned:false, project:'/q', section:null }] };
  const config = { ...defaults(), sections:[{ id:'projects', name:'Projects' },{ id:'work', name:'Work' }], picks:{ projects:{ '/p':true }, sessions:{ x:true, y:true, z:true } } };
  const built = extra => withHistory({ sections:config.sections.map(section => ({ section, projects:[] })) }, { config:{ ...config, ...extra }, index, rows:[], folderOf:() => '' });
  const named = (tree, id) => tree.sections.find(e => e.section.id === id);
  assert.deepEqual(named(built({}),'projects').closed[0].sessions.map(s => s.id),['x','y'],'newest first until dragged');
  assert.deepEqual(named(built({ order:{ sessions:['y','x'] } }),'projects').closed[0].sessions.map(s => s.id),['y','x']);
  const moved1 = built({ filed:{ x:'work' } });
  assert.deepEqual(named(moved1,'work').loose.map(s => s.id),['x'],'a session dropped on a section sits there');
  assert.deepEqual(named(moved1,'projects').closed[0].sessions.map(s => s.id),['y'],'and leaves its project');
  assert.deepEqual(named(built({ filed:{ x:'gone' } }),'projects').closed[0].sessions.map(s => s.id),['x','y'],'its section removed, it goes back');
  assert.deepEqual(named(built({ filed:{ z:'work' }, order:{ sessions:[] } }),'work').loose.map(s => s.id),['z']);
  assert.deepEqual(named(built({}),'projects').loose.map(s => s.id),['z'],'no project on the list: the default section');
  const noProjects = { ...config, sections:[{ id:'work', name:'Work' }] };
  const homeless = withHistory({ sections:[{ section:noProjects.sections[0], projects:[] }] }, { config:noProjects, index, rows:[], folderOf:() => '' });
  assert.deepEqual(homeless.sections[0].loose.map(s => s.id),['z'],'Projects removed: the default section is the one left');
  assert.deepEqual(homeless.sections[0].closed.map(p => p.folder),['/p']);

  // Removing the sections the import made can't leave none.
  const imported = { ...defaults(), sections:[{ id:'codex-s', name:'S', imported:true }], imports:{ 'codex-s':'codex-s' } };
  assert.deepEqual(applyPicks(imported, index, { sections:{}, projects:{}, sessions:{} }).sections.map(s => s.id),['projects'],'a tree always has a section');
  assert.deepEqual(clearImport(imported).sections.map(s => s.id),['projects']);
  assert.equal(clearImport({ ...imported, filed:{ x:'codex-s' } }).filed,undefined,'removing the import forgets where its sessions were dropped');
});

test('Filing a session moves its row, not the native tab', () => {
  const tabs = [{ id:'t1', index:1, named:false },{ id:'t2', index:2, named:false },{ id:'t3', index:3, named:false }];
  const space = { w:{ id:'w', tabs }, i:0, tree:null, g:null };
  const ag = (address, tab, status) => ({ address, tab, status, space:'w', seq:1, pinned:false, focused:false });
  const agents = [ag('a1','t1','working'),ag('a2','t2','blocked'),ag('a3','t3','idle')];
  const config = { ...defaults(), sections:[{ id:'projects', name:'Projects' },{ id:'work', name:'Work' }], filedTabs:{ t2:'work', t3:'work' } };
  const built = (c, extra = {}) => arrange({ config:c, rows:[space], agents, terminals:[], ...extra });
  const named = (tree, id) => tree.sections.find(e => e.section.id === id);
  const tree = built(config);
  const home = named(tree,'projects').projects[0];
  assert.deepEqual(home.sessions.map(s => s.tab.id),['t1'],'it leaves its project');
  assert.equal(home.count,1,'and the project\'s count');
  assert.equal(home.top,'working','and its state');
  assert.deepEqual(named(tree,'projects').tabs,[]);
  const work = named(tree,'work');
  assert.deepEqual(work.tabs.map(x => [x.space.id,x.session.tab.id]),[['w','t2'],['w','t3']],'its section lists it, with the space it runs in');
  assert.equal(work.count,2,'a folded section counts it');
  assert.equal(work.top,'blocked','and speaks for it');
  assert.deepEqual(tree.order,['a1','a2','a3'],'agent.next goes where the row is');
  assert.deepEqual(tree.byStatus.blocked.map(e => e.a.address),['a2']);
  assert.deepEqual(named(built({ ...config, order:{ sessions:['t3','t2'] } }),'work').tabs.map(x => x.session.tab.id),['t3','t2'],'in the order dragged');
  assert.deepEqual(built({ ...config, order:{ sessions:['t3','t2'] } }).order,['a1','a3','a2'],'agent.next too');
  assert.deepEqual(named(built(config,{ priority:true }),'work').tabs.map(x => x.session.tab.id),['t2','t3'],'priority: most urgent first');
  const noWork = built(removeSection(config,'work'));
  assert.deepEqual(named(noWork,'projects').projects[0].sessions.map(s => s.tab.id),['t1','t2','t3'],'its section removed, it goes back to its project');
  assert.deepEqual(built(clearImport(config)).sections.find(e => e.section.id === 'work').tabs.length,2,'removing the import leaves what was filed by hand');

  const entry = { tabs:[{ session:{ tab:{ id:'t2' } } }], loose:[{ id:'s1' },{ id:'s2' }] };
  assert.deepEqual(looseItems(entry,[]).map(i => i.key),['t2','s1','s2'],'live first until dragged');
  assert.deepEqual(looseItems(entry,['s2','t2','s1']).map(i => i.key),['s2','t2','s1'],'then mixed');
  assert.deepEqual(looseItems({ tabs:[] },[]),[],'nothing yet');
});

test('The first project page includes active tabs and respects explicit order', () => {
  const tabs = [2, 17, 20].map(at=>({tab:{id:'tab'+at},at}));
  const saved = Array.from({length:12},(_,i)=>({id:'old'+i,at:i,pinned:i===0}));
  const now = 3 * 86400000 + 9;
  const recent = projectFeed(tabs,saved,{now,at:s=>s.at,order:['old0','old9','tab17']});
  assert.deepEqual(recent.rows.map(r=>r.key),['old9','tab17','tab20','old11','old10']);
  assert.equal(recent.more,10);
  assert.deepEqual(projectFeed([],saved,{now:now+3}),{rows:[],more:12});
  assert.deepEqual(['study-abroad-web','ThumbGlance','新项目'].map(initials),['SA','TG','新项']);
});

test('The first project page reaches the last session active in the past 72 hours', () => {
  const now = Date.UTC(2026, 0, 10, 12), cutoff = now - 72 * 60 * 60 * 1000;
  const tabs = [{tab:{id:'live'}, at:now}];
  const saved = [
    {id:'pin', at:1, localPin:true},
    {id:'resumed', at:1, live:{session:{at:now-1}}},
    {id:'closed', at:1, recent:now-2},
    {id:'today', at:now-3}, {id:'yesterday', at:now-86400000},
    {id:'boundary', at:cutoff}, {id:'older', at:cutoff-1},
  ];
  const page = projectFeed(tabs, saved, {now, at:s=>s.at});
  assert.deepEqual(page.rows.map(r=>r.key), ['live','resumed','closed','today','yesterday','boundary']);
  assert.equal(page.more, 2);
  const quiet = projectFeed([], saved.slice(3), {now});
  assert.deepEqual(quiet.rows.map(r=>r.key), ['today','yesterday','boundary']);
  assert.equal(quiet.more, 1);
});
