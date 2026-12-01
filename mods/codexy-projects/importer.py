#!/usr/bin/env python3
"""What Codex's and Claude Code's sidebars hold, as JSON on stdout: names, folders, times.

Read-only: neither store is written, auth files aren't opened, messages stay where they are
(a session without a title takes its first prompt as one). `running` prints only who's open.
"""
import collections
import glob
import json
import os
import re
import sqlite3
import subprocess
import sys
import time
from urllib.parse import quote

HOME = os.path.expanduser('~')
CODEX = os.environ.get('CODEX_HOME') or os.path.join(HOME, '.codex')
CLAUDE = os.environ.get('CLAUDE_CONFIG_DIR') or os.path.join(HOME, '.claude')
SCRATCH = ('/tmp/', '/private/', '/var/', os.path.join(HOME, 'Library/Application Support/Claude/scratch-workspaces') + '/')
AUTOMATED = ('<scheduled-task', '<wake ')  # started by a timer or a mention, not by someone asking
TAIL = 262144
UUID = r'[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'


def clean(text):
    return ' '.join((text or '').split())[:120]


def records(chunk):
    for line in chunk.split(b'\n'):
        try:
            record = json.loads(line)
        except ValueError:
            continue  # a chunk starts and ends mid-line
        if isinstance(record, dict):
            yield record


def symlinks(paths):
    """The symlinked folders these paths came through, so a folder reads the same either way."""
    found = {}
    for path in paths:
        at = ''
        for part in path.split('/')[1:]:
            at += '/' + part
            if os.path.islink(at):
                found[at] = os.path.realpath(at)
                break
    return found


def nearest(folder, roots):
    best = None
    for root in roots:
        if (folder == root or folder.startswith(root + '/')) and len(root) > len(best or ''):
            best = root
    return best


def running():
    """Session id -> the open process and its parents, to tell which terminal holds it."""
    parents = {}
    for line in subprocess.run(['ps', '-axo', 'pid=,ppid='], capture_output=True, text=True).stdout.splitlines():
        pid, ppid = line.split()
        parents[int(pid)] = int(ppid)

    def chain(pid):
        out = []
        while pid > 1 and pid in parents and pid not in out:
            out.append(pid)
            pid = parents[pid]
        return out

    found = {}
    for path in glob.glob(os.path.join(CLAUDE, 'sessions', '*.json')):
        try:
            with open(path) as f:
                live = json.load(f)
        except (OSError, ValueError):
            continue
        if live.get('pid') in parents and live.get('sessionId'):
            found[live['sessionId']] = chain(live['pid'])
    try:
        listed = subprocess.run(['lsof', '-c', 'codex', '-Fpn'], capture_output=True, text=True, timeout=10).stdout
    except (OSError, subprocess.TimeoutExpired):
        listed = ''
    pid = None
    for line in listed.splitlines():
        if line.startswith('p'):
            pid = int(line[1:])
        elif match := re.search(rf'rollout-.*({UUID})\.jsonl', line):
            found[match.group(1)] = chain(pid)
    return found


def custom_sections(state):
    """The sidebar's custom sections. Codex now scopes atom state per owner
    (electron-owner-atoms:<hash>); older builds kept one copy for every account."""
    holders = [state.get('electron-persisted-atom-state', {})]
    holders += [atoms for key, atoms in state.items() if key.startswith('electron-owner-atoms:') and isinstance(atoms, dict)]
    best = {}
    for holder in holders:
        by_account = holder.get('sidebar-custom-sections-v3', {})
        if not isinstance(by_account, dict):
            continue
        for side in by_account.values():
            if isinstance(side, dict) and len(side.get('sections', [])) > len(best.get('sections', [])):
                best = side
    return best


def read_codex(skipped, raw_paths):
    """Codex's sections, projects and threads. Its sections hold projects and threads alike."""
    path = os.path.join(CODEX, '.codex-global-state.json')
    if not os.path.exists(path):
        return [], [], []
    with open(path, encoding='utf-8') as f:
        state = json.load(f)
    side = custom_sections(state)
    order = [key.split(':', 1)[1] for key in side.get('sectionOrder', []) if key.startswith('custom:')]
    collapsed = {key.split(':')[-1] for key in side.get('collapsedSectionIds', [])}
    place = lambda s: order.index(s['id']) if s['id'] in order else len(order)

    sections, project_section, thread_section, rank = [], {}, {}, {}
    for s in sorted(side.get('sections', []), key=place):
        sid = f"codex-{s['id']}"
        sections.append({'id': sid, 'name': s['name'], 'folded': s['id'] in collapsed})
        for key in s.get('itemKeys', []):
            parts = key.split(':')
            if parts[1:2] == ['project']:
                project_section.setdefault(parts[2], sid)
                rank.setdefault(parts[2], len(rank))
            elif parts[1:2] == ['thread']:
                thread_section.setdefault(parts[-1], sid)

    known = state.get('local-projects', {})
    for pid in state.get('project-order', []):
        rank.setdefault(pid, len(rank))
    projects, folder_of, roots = [], {}, {}
    for pid, p in sorted(known.items(), key=lambda kv: rank.get(kv[0], len(rank))):
        raw_paths.extend(p.get('rootPaths', []))
        real = [os.path.realpath(r) for r in p.get('rootPaths', [])]
        if not real or not os.path.isdir(real[0]):
            skipped['project folder gone'] += 1
            continue
        folder_of[pid] = real[0]
        for r in real:
            roots[r] = real[0]
        projects.append({'folder': real[0], 'name': p.get('name') or os.path.basename(real[0]), 'section': project_section.get(pid)})

    assigned = state.get('thread-project-assignments', {})
    pinned = set(state.get('pinned-thread-ids', []))
    sessions = []
    db_path = os.path.join(CODEX, 'state_5.sqlite')
    if not os.path.exists(db_path):
        return sections, projects, sessions
    db = sqlite3.connect(f'file:{quote(db_path)}?mode=ro', uri=True)
    try:
        children = {row[0] for row in db.execute('select child_thread_id from thread_spawn_edges')}
        rows = db.execute('select id, rollout_path, cwd, name, title, preview, source, thread_source, archived, is_pinned, recency_at_ms, updated_at_ms from threads').fetchall()
    finally:
        db.close()
    for tid, rollout, cwd, name, title, preview, source, origin, archived, is_pinned, recency, updated in rows:
        if origin in ('subagent', 'guardian_review') or tid in children or str(source).startswith('{"subagent'):
            skipped['sub-agent'] += 1
        elif origin == 'automation':
            skipped['automation'] += 1
        elif not (preview or '').strip():
            skipped['empty'] += 1
        elif not (rollout and (os.path.exists(rollout) or os.path.exists(rollout + '.zst'))) or not cwd or not os.path.isdir(cwd):
            skipped['folder or file gone'] += 1  # old rollouts get compressed in place
        else:
            raw_paths.append(cwd)
            real = os.path.realpath(cwd)
            project = folder_of.get(assigned.get(tid, {}).get('projectId')) or roots.get(nearest(real, roots))
            sessions.append({'id': tid, 'kind': 'codex', 'title': clean(name or title or preview), 'cwd': real, 'at': recency or updated or 0,
                             'project': project, 'section': thread_section.get(tid), 'pinned': bool(is_pinned) or tid in pinned, 'archived': bool(archived)})
    return sections, projects, sessions


def first_prompt(path):
    """A transcript's opening: where it ran, how it was started, and what the person first said."""
    seen = {'cwd': None, 'entrypoint': None, 'sidechain': False, 'prompt': None}
    with open(path, 'rb') as f:
        for _ in range(4000):
            line = f.readline(1048576)
            if not line or f.tell() > 4194304:
                break
            for r in records(line):
                seen['cwd'] = seen['cwd'] or r.get('cwd')
                seen['entrypoint'] = seen['entrypoint'] or r.get('entrypoint')
                seen['sidechain'] = seen['sidechain'] or bool(r.get('isSidechain'))
                if r.get('type') == 'user' and not r.get('isMeta') and seen['prompt'] is None:
                    content = (r.get('message') or {}).get('content')
                    if isinstance(content, list):
                        content = next((c.get('text') for c in content if isinstance(c, dict) and c.get('type') == 'text'), None)
                    seen['prompt'] = content if isinstance(content, str) else None
            if seen['cwd'] and seen['prompt'] is not None:
                break
    return seen


def read_title(path, size):
    """The newest title in a transcript. Titles are re-recorded as it grows, so the tail has it."""
    with open(path, 'rb') as f:
        f.seek(max(0, size - TAIL))
        custom, ai = None, None
        for r in records(f.read()):
            if r.get('type') == 'custom-title':
                custom = r.get('customTitle') or custom
            elif r.get('type') == 'ai-title':
                ai = r.get('aiTitle') or ai
    return custom or ai


def read_claude(skipped, raw_paths):
    sessions, seen = [], set()
    # The same transcript can sit behind a symlinked project folder; its real path counts once.
    for path in sorted(glob.glob(os.path.join(CLAUDE, 'projects', '*', '*.jsonl'))):
        real_file = os.path.realpath(path)
        if real_file in seen:
            continue
        seen.add(real_file)
        sid = os.path.basename(path)[:-len('.jsonl')]
        if not re.fullmatch(UUID, sid):
            skipped['sub-agent'] += 1
            continue
        size = os.path.getsize(path)
        head = first_prompt(path)
        prompt, cwd = head['prompt'], head['cwd']
        if head['sidechain']:
            skipped['sub-agent'] += 1
        elif not cwd or prompt is None:
            skipped['empty'] += 1
        elif head['entrypoint'] == 'sdk-cli' or prompt.startswith(AUTOMATED):
            skipped['automation'] += 1
        elif not os.path.isdir(cwd):
            skipped['folder or file gone'] += 1
        elif (os.path.realpath(cwd) + '/').startswith(SCRATCH):
            skipped['scratch folder'] += 1
        else:
            raw_paths.append(cwd)
            said = '' if prompt.lstrip().startswith('<') else prompt
            sessions.append({'id': sid, 'kind': 'claude', 'title': clean(read_title(path, size) or said) or 'Untitled session',
                             'cwd': os.path.realpath(cwd), 'at': int(os.path.getmtime(path) * 1000), 'project': None, 'section': None, 'pinned': False, 'archived': False})
    return sessions


def build():
    skipped, raw_paths = collections.Counter(), []
    sections, projects, sessions = read_codex(skipped, raw_paths)
    claude = read_claude(skipped, raw_paths)
    roots = [p['folder'] for p in projects]
    # Claude has no projects of its own: a folder Codex doesn't know becomes one, home doesn't.
    for s in sorted(claude, key=lambda s: len(s['cwd'])):
        root = nearest(s['cwd'], roots)
        if not root and s['cwd'] != os.path.realpath(HOME):
            root = s['cwd']
            roots.append(root)
            projects.append({'folder': root, 'name': os.path.basename(root), 'section': None})
        s['project'] = root
    return {'at': int(time.time() * 1000), 'links': symlinks(set(raw_paths)), 'sections': sections, 'projects': projects,
            'sessions': sessions + claude, 'skipped': dict(skipped), 'running': running()}


def resume_candidates(kind, pid, cwd, title):
    if kind == 'claude' and pid.isascii() and pid.isdigit():
        with open(os.path.join(CLAUDE, 'sessions', pid + '.json'), encoding='utf-8') as f:
            return [json.load(f).get('sessionId')]
    if kind == 'codex':
        path = os.path.join(CODEX, 'state_5.sqlite')
        with sqlite3.connect(f'file:{quote(path)}?mode=ro', uri=True, timeout=1) as db:
            return [r[0] for r in db.execute(
                'select id from threads where cwd=? and archived=0 '
                'order by case when name=? then 0 else 1 end, updated_at_ms desc limit 20',
                (cwd, title.split(' | ', 1)[0].strip()),
            )]
    return []


def transcript_cwd(sid):
    for path in glob.glob(os.path.join(CLAUDE, 'projects', '*', glob.escape(sid) + '.jsonl')):
        with open(path, 'rb') as f:
            for record in records(f.read(TAIL)):
                if isinstance(record.get('cwd'), str):
                    return record['cwd']
    return None


if __name__ == '__main__':
    sys.stdout.reconfigure(encoding='utf-8')
    args = sys.argv[1:]
    if args == ['running']:
        result = running()
    elif len(args) == 5 and args[0] == 'resume-candidates':
        try:
            result = resume_candidates(*args[1:])
        except (OSError, sqlite3.Error, ValueError):
            result = []
    elif len(args) == 2 and args[0] == 'transcript-cwd':
        result = transcript_cwd(args[1])
    else:
        result = build()
    json.dump(result, sys.stdout, ensure_ascii=False)
