import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const reader = fileURLToPath(new URL('../mods/codexy-projects/desk/inbox.py', import.meta.url));
const check = code => JSON.parse(execFileSync('python3', ['-I', '-c', `
import sys,json,runpy
m=runpy.run_path(sys.argv[1])
api=m['api'].__globals__
def pr(i):
    return dict(id="PR_"+str(i),number=i,url="https://github.com/demo/atlas/pull/"+str(i),
        title="PR "+str(i),isDraft=False,author={"login":"demo"},state="OPEN" if i!=1 else "MERGED",
        headRefOid="abc",updatedAt="2026-11-01",mergedAt="2026-10-31" if i==1 else None)
${code}`, reader]));

test('all authored pages, exact direct and team requests, and overlapping inbox rows', () => {
  const data=check(`
def query(document,**args):
    if document==m["AUTHOR"]:
        second=args.get("after")=="p2"
        page=dict(totalCount=2,nodes=[pr(2 if second else 1)],pageInfo={"hasNextPage":not second,"endCursor":"p2"})
        return {"viewer":{"login":"demo","pullRequests":page}}
    groups={"is:pr is:open user-review-requested:@me":[2,3],"is:pr is:open team-review-requested-user:@me":[3,4]}
    return {"search":dict(issueCount=2,nodes=[pr(i) for i in groups[args['q']]],pageInfo={"hasNextPage":False})}
api["query"]=query
print(json.dumps(m['run'](["list"])))`);
  assert.deepEqual(data.warnings,[]);
  assert.equal(data.rows.length,4);
  assert.equal(data.rows[0].state,'MERGED');
  assert(data.rows[1].mine && data.rows[1].direct);
  assert(data.rows[2].direct && data.rows[2].team && !data.rows[2].mine);
  assert(data.rows[3].team && !data.rows[3].direct);
});

test('only the current head supplies CI; incomplete lookups are visible', () => {
  const data=check(`
def checked(i,sha):
    return dict(pr(i),commits={"nodes":[{"commit":{"oid":sha,"statusCheckRollup":{"state":"SUCCESS"}}}]})
api["api"]=lambda *args: {"data":{"nodes":[checked(1,'abc'),checked(2,'old'),None]}}
print(json.dumps(m["run"](["status","PR_1","PR_2","PR_3"])))`);
  assert.deepEqual(data.rows.map(r=>r.ci),['Passed','Unknown']);
  assert(data.partial);
});

test('no local file or unrelated URL and no mixed-head patches', () => {
  const result=check(`
calls=[]
def fake(path,*args):
    calls.append(path)
    if "files?" in path: return [[{"filename":"file.py","patch":"-old","status":"modified","additions":0,"deletions":1}]]
    return {"head":{"sha":"abc" if len(calls)==1 else "moved"},"changed_files":1}
api["api"]=fake
errors=[]
for args in [["/tmp/github-state.json"],["detail","https://github.com.invalid/org/name/pull/4"],["changes",pr(2)["url"],"abc"]]:
    try: m["run"](args)
    except ValueError as exc: errors.append(str(exc))
print(json.dumps([calls,errors]))`);
  assert.deepEqual(result[0],['repos/demo/atlas/pulls/2','repos/demo/atlas/pulls/2/files?per_page=100','repos/demo/atlas/pulls/2']);
  assert.equal(result[1].length,3);
  assert.match(result[1][2],/changed/);
});

test('GitHub HTML: preserve tables, code, checkboxes and nested details without active embeds', () => {
  const blocks = check(`
raw='''<h2 dir="auto">Description</h2><script>bad()</script>
<table><tr><td>x &amp; y</td></tr></table><input type="checkbox" checked><input type="checkbox">
<details open><summary><img alt="" src="https://example.com/icon">Paths <b>(2)</b></summary><pre>&lt;details&gt;</pre>
<details><summary>Files</summary><p><img alt="diagram" src="https://example.com/a.png">
<a href="javascript:bad()">source</a></p></details></details><p>tail</p>'''
print(json.dumps(m["rich_text"](raw)))`);
  assert.match(blocks[0], /<table>.*x &amp; y.*<\/table>☑ ☐/u);
  const [,outer,tail]=blocks;
  assert.equal(outer.title,'Paths (2)');
  assert(outer.open && !outer.children[1].open);
  assert.equal(outer.children[0],'<pre>&lt;details&gt;</pre>');
  assert.match(outer.children[1].children[0], /diagram ↗/);
  assert.doesNotMatch(JSON.stringify(blocks), /bad\(|<img|<script|<input|javascript:/);
  assert.equal(tail,'<p>tail</p>');
});

test('detail preserves long comments, thread replies and review-only decisions', () => {
  const d=check(`
def group(*rows):return dict(totalCount=len(rows),nodes=rows)
def msg(text):return dict(bodyHTML=text,createdAt='2026-01-01',url=pr(2)['url']+'#c1')
thread=dict(path='main.py',isResolved=True,isOutdated=False,comments=group(msg('<p>First</p>'),msg('<p>Reply</p>')))
row=dict(pr(2),bodyHTML='<p>Body</p>',headRefName='work',baseRefName='main',createdAt='2026-01-01',
         changedFiles=1,additions=0,deletions=1,labels=group(),reviewRequests=group(),latestReviews=group(),
         comments=group(msg('x'*4100+'end')),reviews=group(dict(msg(''),state='APPROVED')),reviewThreads=group(thread))
api['query']=lambda *args,**kwargs:dict(repository=dict(pullRequest=row))
print(json.dumps(m['run'](['detail',row['url']])))`);
  assert.equal(d.messages.length,4);
  assert(d.messages[0].body[0].endsWith('end'));
  assert.equal(d.messages[1].state,'APPROVED');
  assert.equal(d.messages[2].path,'main.py');
  assert.equal(d.messages[3].state,'RESOLVED');
  assert.equal(d.messages[3].body[0],'<p>Reply</p>');
});
