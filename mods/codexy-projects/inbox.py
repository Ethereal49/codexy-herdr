"""Read GitHub using the signed-in gh account. Use only GraphQL queries and REST GETs."""
import json
import re
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from html import escape
from html.parser import HTMLParser

PR = re.compile(r"https://github\.com/([A-Za-z0-9_-][\w.-]*)/([A-Za-z0-9_-][\w.-]*)/pull/([1-9]\d*)", re.ASCII)
PAGE = "pageInfo { hasNextPage endCursor }"
BASIC = "id url number title state isDraft updatedAt mergedAt headRefOid author { login }"
FIELDS = BASIC + """
  mergeable reviewDecision
  commits(last:1) { nodes { commit { oid statusCheckRollup { state } } } }
"""
AUTHOR = """query($after:String) { viewer { login pullRequests(first:100,after:$after,
  orderBy:{field:UPDATED_AT,direction:DESC}) { %s totalCount nodes { %s } } } }""" % (PAGE, BASIC)
REVIEW = """query($q:String!,$after:String) { search(type:ISSUE,query:$q,first:50,after:$after) {
  %s issueCount nodes { ... on PullRequest { %s } } } }""" % (PAGE, BASIC)
STATUS = """query($ids:[ID!]!) { nodes(ids:$ids) { ... on PullRequest { %s comments { totalCount } reviews { totalCount } } } }""" % FIELDS
DETAIL = """query($owner:String!,$repo:String!,$number:Int!) { repository(owner:$owner,name:$repo) {
  pullRequest(number:$number) {
    %s bodyHTML headRefName baseRefName createdAt additions deletions changedFiles
    labels(first:50) { totalCount nodes { name color } }
    reviewRequests(first:50) { totalCount nodes { requestedReviewer {
      ... on User { login } ... on Bot { login } ... on Team { name } ... on Mannequin { login }
    } } }
    latestReviews(first:50) { totalCount nodes { author { login } state } }
    comments(last:30) { totalCount nodes { author { login } bodyHTML createdAt url } }
    reviews(last:30) { totalCount nodes { author { login } bodyHTML createdAt url state } }
    reviewThreads(last:50) { totalCount nodes { isResolved isOutdated path
        comments(last:10) { totalCount nodes { author { login } bodyHTML createdAt url } } } }
    commits(last:1) { nodes { commit { oid statusCheckRollup { state contexts(first:100) {
      totalCount nodes { ... on CheckRun { name status conclusion } ... on StatusContext { context state } }
    } } } } }
  }
} }""" % FIELDS


def api(*args):
    try:
        p = subprocess.run(["gh", "api", "--hostname", "github.com", *args], capture_output=True,
                           text=True, timeout=40)
    except FileNotFoundError:
        raise ValueError("Install GitHub CLI (gh) and run gh auth login.")
    if p.returncode:
        error = p.stderr.lower()
        if "rate limit" in error:
            raise ValueError("GitHub rate limit reached. Retry later.")
        if any(word in error for word in ("401", "auth login", "bad credentials")):
            raise ValueError("Sign in to github.com with gh auth login.")
        if "403" in error or "404" in error or "could not resolve" in error:
            raise ValueError("GitHub denied access or could not find this resource.")
        raise ValueError("GitHub request failed. Check your connection and gh auth status.")
    return json.loads(p.stdout)


def query(document, **values):
    args = ["graphql", "-f", "query=" + document]
    for name, value in values.items():
        if value is not None:
            args += ["-F" if isinstance(value, int) else "-f", f"{name}={value}"]
    payload = api(*args)
    if payload.get("errors"):
        raise ValueError("GitHub returned incomplete results. Retry or check permissions.")
    return payload["data"]


def node_list(obj, key):
    return (obj.get(key) or {}).get("nodes") or []


def login(obj):
    return (obj.get("author") or {}).get("login") or "ghost"


def rollup(pr):
    commits = node_list(pr, "commits")
    commit = commits[0]["commit"] if commits else {}
    if not pr.get("headRefOid") or commit.get("oid") != pr["headRefOid"]:
        return {}
    return commit.get("statusCheckRollup") or {}


def row(pr):
    url = pr["url"]
    match = PR.fullmatch(url)
    if not match:
        raise ValueError("Unexpected GitHub pull request URL.")
    return dict(id=pr["id"], url=url, repo=match[1]+"/"+match[2], number=pr["number"], title=pr["title"],
                state=pr["state"], draft=pr["isDraft"], author=login(pr), updated=pr["updatedAt"],
                merged=pr["mergedAt"], head=pr["headRefOid"], conflict=pr.get("mergeable") == "CONFLICTING",
                review=pr.get("reviewDecision"), discussion=sum(pr.get(k, {}).get("totalCount", 0) for k in ("comments", "reviews")),
                ci={"SUCCESS": "Passed", "FAILURE": "Failed", "ERROR": "Failed", "PENDING": "Running",
                    "EXPECTED": "Expected"}.get(rollup(pr).get("state"), "Unknown"))


def collect(search=None):
    cursor, viewer, rows = None, None, {}
    while True:
        if search:
            page = query(REVIEW, q="is:pr is:open " + search, after=cursor)["search"]
            total = page["issueCount"]
        else:
            account = query(AUTHOR, after=cursor)["viewer"]
            if viewer and viewer != account["login"]:
                raise ValueError("GitHub account changed. Refresh the inbox.")
            viewer, page = account["login"], account["pullRequests"]
            total = page["totalCount"]
        for pr in page["nodes"]:
            if pr:
                rows[pr["url"]] = row(pr)
        if not page["pageInfo"]["hasNextPage"]:
            return viewer, rows, len(rows) < total
        cursor = page["pageInfo"]["endCursor"]


def inbox():
    warnings = []
    with ThreadPoolExecutor(max_workers=3) as pool:
        authored = pool.submit(collect)
        requests = [
            ("direct", "Personal", pool.submit(collect, "user-review-requested:@me")),
            ("team", "Team", pool.submit(collect, "team-review-requested-user:@me")),
        ]
        viewer, rows, partial = authored.result()
        if partial:
            warnings.append("Some authored PRs are missing")
        for item in rows.values():
            item["mine"] = True
        for flag, label, future in requests:
            try:
                _, reviewed, partial = future.result()
            except (ValueError, subprocess.TimeoutExpired):
                warnings.append(label + " requests unavailable")
                continue
            if partial:
                warnings.append(label + " requests incomplete")
            for url, item in reviewed.items():
                rows.setdefault(url, item)[flag] = True
    return dict(viewer=viewer, at=datetime.now(timezone.utc).isoformat(), warnings=warnings,
                rows=sorted(rows.values(), key=lambda r: r["updated"], reverse=True))


def statuses(ids):
    if not all(re.fullmatch(r"[A-Za-z0-9_=+-]+", i) for i in ids):
        raise ValueError("Invalid pull request ID.")

    def batch(start):
        args = [arg for i in ids[start:start+12] for arg in ("-f", "ids[]=" + i)]
        try:
            data = api("graphql", "-f", "query=" + STATUS, *args)
            return [row(r) for r in data["data"]["nodes"] if r]
        except (ValueError, subprocess.TimeoutExpired):
            return []
    with ThreadPoolExecutor(max_workers=4) as pool:
        rows = [r for page in pool.map(batch, range(0, len(ids), 12)) for r in page]
    return dict(rows=rows, partial=len(rows) != len(ids))


class GitHubBody(HTMLParser):
    """Keep GitHub's formatting but not its widgets, attributes or remote embeds."""
    tags = set("p h1 h2 h3 h4 h5 h6 blockquote ul ol li pre code strong b em i del s a table thead tbody tr th td sup sub".split())
    aliases = {"kbd": "code", "strike": "del", "summary": "strong"}

    def __init__(self):
        super().__init__()
        self.blocks = []
        self.parents = []
        self.parts = []
        self.stack = []
        self.summary = None
        self.skip = None

    def flush(self):
        text = "".join(self.parts) + "".join(f"</{tag}>" for tag, _ in reversed(self.stack))
        if re.sub(r"<[^>]*>", "", text).strip() or "<hr>" in text:
            self.blocks.append(text.strip())
        self.parts = [start for _, start in self.stack]

    def handle_data(self, text):
        if self.skip:
            return
        if self.summary is not None:
            self.summary.append(text)
        else:
            self.parts.append(escape(text, quote=False))

    def handle_starttag(self, tag, attrs):
        if self.skip:
            return
        a = dict(attrs)
        if tag in ("script", "style", "svg"):
            self.skip = tag
        elif tag == "details":
            self.flush()
            section = dict(title="Details", open="open" in a, children=[])
            self.blocks.append(section)
            self.parents.append((self.blocks, self.stack))
            self.blocks, self.stack, self.parts = section["children"], [], []
        elif tag == "summary" and self.parents:
            self.summary = []
        elif tag == "img":
            if self.summary is not None and not a.get("alt"):
                return
            label = a.get("alt") or a.get("title") or "Image"
            src = a.get("src") or ""
            if self.summary is not None or any(t == "a" for t, _ in self.stack) or not src.startswith("https://"):
                self.handle_data(label)
            else:
                self.parts.append(f'<a href="{escape(src)}">{escape(label)} ↗</a>')
        elif self.summary is not None:
            if tag == "br":
                self.summary.append(" ")
        elif tag == "input" and a.get("type") == "checkbox":
            self.handle_data("☑ " if "checked" in a else "☐ ")
        elif tag in ("br", "hr"):
            self.parts.append(f"<{tag}>")
        elif tag in self.tags or tag in self.aliases:
            tag = self.aliases.get(tag, tag)
            href = a.get("href") or ""
            attr = f' href="{escape(href)}"' if tag == "a" and href.startswith("https://") else ""
            start = f"<{tag}{attr}>"
            self.stack.append((tag, start))
            self.parts.append(start)

    def handle_endtag(self, tag):
        if self.skip:
            if tag == self.skip:
                self.skip = None
        elif tag == "summary" and self.summary is not None:
            title = " ".join("".join(self.summary).split())
            self.parents[-1][0][-1]["title"] = title or "Details"
            self.summary = None
        elif tag == "details" and self.parents:
            self.flush()
            self.blocks, self.stack = self.parents.pop()
            self.parts = [start for _, start in self.stack]
        elif self.summary is None and self.stack and self.stack[-1][0] == self.aliases.get(tag, tag):
            self.parts.append(f"</{self.stack.pop()[0]}>")


def rich_text(html):
    parser = GitHubBody()
    parser.feed(html)
    parser.close()
    parser.skip = None
    while parser.parents:
        parser.handle_endtag("details")
    parser.flush()
    return parser.blocks


def details(match):
    pr = query(DETAIL, owner=match[1], repo=match[2], number=int(match[3]))["repository"]["pullRequest"]
    if not pr:
        raise ValueError("Pull request not found.")
    reviewers, messages, checks = {}, [], []
    for r in node_list(pr, "latestReviews"):
        reviewers[login(r)] = r["state"]
    for r in node_list(pr, "reviewRequests"):
        who = r.get("requestedReviewer") or {}
        name = who.get("login") or who.get("name")
        if name:
            reviewers[name] = "REQUESTED"

    def comment(c, thread=None):
        blocks = rich_text(c["bodyHTML"])
        state = c.get("state")
        if thread:
            state = "RESOLVED" if thread["isResolved"] else "OUTDATED" if thread["isOutdated"] else None
        if blocks or state in ("APPROVED", "CHANGES_REQUESTED"):
            messages.append(dict(author=login(c), body=blocks, at=c["createdAt"], url=c["url"],
                                 path=thread["path"] if thread else None, state=state))

    for c in node_list(pr, "comments") + node_list(pr, "reviews"):
        comment(c)
    for thread in node_list(pr, "reviewThreads"):
        for c in node_list(thread, "comments"):
            comment(c, thread)
    roll = rollup(pr)
    for r in node_list(roll, "contexts"):
        checks.append(dict(name=r.get("name") or r.get("context"), state=r.get("state") or r.get("conclusion") or r.get("status")))
    connections = [pr[k] for k in ("comments", "reviews", "reviewThreads", "reviewRequests", "latestReviews", "labels")]
    connections.extend(t["comments"] for t in node_list(pr, "reviewThreads"))
    if roll.get("contexts"):
        connections.append(roll["contexts"])
    partial = any(k["totalCount"] > len(k["nodes"]) for k in connections)
    unavailable = sum(not r.get("requestedReviewer") for r in node_list(pr, "reviewRequests"))
    return dict(**row(pr), body=rich_text(pr["bodyHTML"]), branch=pr["headRefName"], base=pr["baseRefName"], created=pr["createdAt"],
                additions=pr["additions"], deletions=pr["deletions"], files=pr["changedFiles"],
                reviewers=reviewers, labels=node_list(pr, "labels"), checks=checks, partial=partial, unavailable=unavailable,
                messages=sorted(messages, key=lambda c: c["at"]))


def changes(match, expected):
    endpoint = f"repos/{match[1]}/{match[2]}/pulls/{match[3]}"

    def check():
        pr = api(endpoint)
        if not expected or pr["head"]["sha"] != expected:
            raise ValueError("The PR changed. Refresh before viewing changes.")
        return pr["changed_files"]
    count = check()
    pages = api(endpoint + "/files?per_page=100", "--paginate", "--slurp")
    check()
    files, budget = [], 1200000
    for page in pages:
        for f in page:
            patch = f.get("patch") or ""
            if len(patch) > budget:
                patch = ""
            budget -= len(patch)
            files.append(dict(name=f["filename"], before=f.get("previous_filename"), status=f["status"],
                              additions=f["additions"], deletions=f["deletions"], patch=patch))
    return dict(files=files, partial=count != len(files))


def run(args):
    if args == ["list"]:
        return inbox()
    if args and args[0] == "status":
        return statuses(args[1:])
    if len(args) in (2, 3):
        match = PR.fullmatch(args[1])
        if match and args[0] == "detail" and len(args) == 2:
            return details(match)
        if match and args[0] == "changes" and len(args) == 3:
            return changes(match, args[2])
    raise ValueError("Enter a GitHub PR URL.")


if __name__ == "__main__":
    try:
        result = run(sys.argv[1:])
    except (OSError, subprocess.TimeoutExpired):
        result = {"error": "Could not contact GitHub. Check your connection and retry."}
    except json.JSONDecodeError:
        result = {"error": "GitHub returned an unreadable response."}
    except ValueError as exc:
        result = {"error": str(exc)}
    print(json.dumps(result, ensure_ascii=False))
