#!/usr/bin/env python3
"""Read-only session index. Only the preview request reads recent turns for display.
The index never includes transcripts, credentials or tool output.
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
from contextlib import closing
from urllib.parse import quote, unquote, urlsplit

HOME = os.path.expanduser('~')
CODEX = os.environ.get('CODEX_HOME') or os.path.join(HOME, '.codex')
CLAUDE = os.environ.get('CLAUDE_CONFIG_DIR') or os.path.join(HOME, '.claude')
PI = os.path.join(os.environ.get('PI_CODING_AGENT_DIR') or os.path.join(HOME, '.pi', 'agent'), 'sessions')
AGY = os.path.join(HOME, '.gemini', 'antigravity-cli')
PRESENCE = os.path.join(AGY, 'presence')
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


def pi_owners():
    """Pi closes its transcript between writes. Herdr keeps its OSC 7577 owner and session ID."""
    state = os.environ.get('XDG_STATE_HOME') or os.path.join(HOME, '.local', 'state')
    session = os.environ.get('HC_SESSION') or 'default'
    if not os.path.isdir(PI) or not re.fullmatch(r'[\w-]+', session):
        return
    try:
        with open(os.path.join(state, 'herdr-core', session, 'terminals.json')) as f:
            terminals = json.load(f)['terminals'].values()
    except (OSError, ValueError, KeyError, TypeError, AttributeError):
        return
    for t in terminals:
        try:
            if t.get('state') != 'live' or (t.get('status') or {}).get('app') != 'pi':
                continue
            words = (t.get('resume') or {}).get('words', {})
            if len(words) != 1:
                continue
            record = next(iter(words.values()))['record']
            argv = record['argv']
            if (record.get('gone_since') is None and isinstance(record['owner']['pid'], int)
                    and isinstance(argv, list) and len(argv) >= 3 and os.path.basename(argv[0]) == 'pi'
                    and argv[1] == '--session' and argv.count('--session') == 1 and re.fullmatch(UUID, argv[2])):
                yield argv[2], record['owner']['pid'], t['pid']
        except (KeyError, TypeError, AttributeError):
            continue


def codex_owners(listed):
    """Look up the thread by its rollout path. The UUID in a filename can be a different session ID."""
    files = collections.defaultdict(set)
    pid = None
    for line in listed.splitlines():
        if line.startswith('p'):
            pid = int(line[1:])
        elif pid and line.startswith('n/') and line.endswith('.jsonl'):
            files[line[1:]].add(pid)
    path = os.path.join(CODEX, 'state_5.sqlite')
    if not files or not os.path.isfile(path):
        return
    with closing(sqlite3.connect(f'file:{quote(path)}?mode=ro', uri=True, timeout=1)) as db:
        for sid, rollout in db.execute('select id, rollout_path from threads'):
            owners = files.get(rollout)
            if owners:
                yield sid, next(iter(owners)) if len(owners) == 1 else None


def running(strict=False):
    """Session id -> the open process and its parents, to tell which terminal holds it."""
    parents = {}
    for line in subprocess.run(['ps', '-axo', 'pid=,ppid='], check=True, capture_output=True, text=True).stdout.splitlines():
        pid, ppid = line.split()
        parents[int(pid)] = int(ppid)

    def chain(pid):
        out = []
        while pid > 1 and pid in parents and pid not in out:
            out.append(pid)
            pid = parents[pid]
        return out

    found = {}
    for sid, owner, terminal in pi_owners():
        pids = chain(owner)
        if terminal in pids:
            found[sid] = pids
    for path in glob.glob(os.path.join(CLAUDE, 'sessions', '*.json')):
        try:
            with open(path) as f:
                live = json.load(f)
        except (OSError, ValueError):
            continue
        if live.get('pid') in parents and live.get('sessionId'):
            found[live['sessionId']] = chain(live['pid'])
    try:
        result = subprocess.run(['lsof', '-nP', '-c', 'codex', '-Fpn'], capture_output=True, text=True, timeout=10)
        if strict and result.returncode and (result.returncode != 1 or result.stderr):
            result.check_returncode()
        for sid, pid in codex_owners(result.stdout):
            found[sid] = chain(pid) if pid else []
    except (OSError, subprocess.TimeoutExpired, sqlite3.Error):
        if strict:
            raise
    try:
        for pid, ids in agy_locks().items():
            for sid in ids:
                found[sid] = chain(int(pid))
    except (OSError, subprocess.SubprocessError):
        if strict:
            raise
    return found


def agy_locks(pids=None):
    locks = collections.defaultdict(set)
    if not os.path.isdir(PRESENCE):
        return locks
    match_pids = ['-a', '-p', ','.join(pids)] if pids else []
    result = subprocess.run(['lsof', '-nP', *match_pids, '-Fpn', '+d', PRESENCE],
                            capture_output=True, text=True, timeout=3)
    if result.returncode and (result.returncode != 1 or result.stderr):
        result.check_returncode()
    pid = None
    for line in result.stdout.splitlines():
        if line.startswith('p'):
            pid = line[1:]
        elif pid and (not pids or pid in pids) and (match := re.fullmatch(rf'n{re.escape(PRESENCE)}/({UUID})\.lock', line)):
            locks[pid].add(match[1])
    return locks


def agy_db():
    path = os.path.join(AGY, 'conversation_summaries.db')
    # macOS can leave an empty WAL and a stale -shm. Even mode=ro rebuilds that index.
    try:
        live_wal = os.path.exists(path + '-shm') and os.path.getsize(path + '-wal') > 0
    except FileNotFoundError:
        live_wal = False
    mode = 'mode=ro' if live_wal else 'mode=ro&immutable=1'
    return closing(sqlite3.connect(f'file:{quote(path)}?{mode}', uri=True, timeout=0.2))


def agy_sessions(pids):
    """Only a single open presence lock identifies the foreground conversation."""
    pids = [p for p in pids if p.isascii() and p.isdigit()]
    if not pids:
        return {}
    return {pid: next(iter(ids)) for pid, ids in agy_locks(pids).items() if len(ids) == 1}


def agy_titles(pids):
    try:
        sessions = agy_sessions(pids)
        if not sessions:
            return {}
        with agy_db() as db:
            titles = {}
            for pid, sid in sessions.items():
                row = db.execute('select title from conversation_summaries where conversation_id=?', (sid,)).fetchone()
                if row and (title := clean(row[0])):
                    titles[pid] = title
            return titles
    except (OSError, subprocess.SubprocessError, sqlite3.Error):
        return {}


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
    try:
        with open(path, encoding='utf-8') as f:
            state = json.load(f)
    except FileNotFoundError:
        state = {}  # The CLI can have threads without the desktop app.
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
        created = 'created_at_ms' if any(col[1] == 'created_at_ms' for col in db.execute('pragma table_info(threads)')) else 'null'
        rows = db.execute('select id, rollout_path, cwd, name, title, preview, source, thread_source, archived, is_pinned, '
                          f'recency_at_ms, updated_at_ms, {created} from threads').fetchall()
    finally:
        db.close()
    for tid, rollout, cwd, name, title, preview, source, origin, archived, is_pinned, recency, updated, created in rows:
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
            if source == 'cli' and created and (name or title):
                sessions[-1]['cliCreated'] = created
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


def read_agy(raw_paths):
    try:
        with agy_db() as db:
            rows = db.execute("select conversation_id,title,preview,workspace_uris,strftime('%s',last_modified_time) "
                              "from conversation_summaries where nesting_depth=0 and coalesce(parent_conversation_id,'')=''").fetchall()
    except sqlite3.Error:
        return []
    sessions = []
    for sid, title, preview, workspaces, at in rows:
        if not re.fullmatch(UUID, sid or '') or not (clean(title) or clean(preview)):
            continue
        try:
            uri = urlsplit(json.loads(workspaces)[0])
        except (ValueError, TypeError, IndexError, KeyError):
            continue
        folder = unquote(uri.path)
        if uri.scheme != 'file' or uri.netloc or not os.path.isdir(folder):
            continue
        if not os.path.isfile(os.path.join(AGY, 'conversations', sid + '.db')):
            continue
        raw_paths.append(folder)
        sessions.append({'id': sid, 'kind': 'agy', 'title': clean(title) or clean(preview), 'cwd': os.path.realpath(folder),
                         'at': int(at or 0) * 1000, 'project': None, 'section': None, 'pinned': False, 'archived': False})
    return sessions


def pi_files(sid='*'):
    paths = collections.defaultdict(set)
    for path in sorted(glob.glob(os.path.join(glob.escape(PI), '*', '*_' + sid + '.jsonl'))):
        key = path.rsplit('_', 1)[1][:-6]
        if re.fullmatch(UUID, key):
            paths[key].add(os.path.realpath(path))
    for key, files in paths.items():
        if len(files) != 1:
            continue
        path = files.pop()
        try:
            with open(path, 'rb') as f:
                header = json.loads(f.readline(TAIL))
            cwd = header.get('cwd')
            if header.get('type') == 'session' and header.get('id') == key and isinstance(cwd, str) and os.path.isabs(cwd) and os.path.isdir(cwd):
                yield key, path, cwd
        except (OSError, ValueError, TypeError, AttributeError):
            continue


def read_pi(raw_paths):
    sessions = []
    for sid, path, cwd in pi_files():
        try:
            with open(path, 'rb') as f:
                stat = os.fstat(f.fileno())
                chunks = [f.read(TAIL)]
                if stat.st_size > TAIL:
                    f.seek(-TAIL, os.SEEK_END)
                    chunks.append(f.read(TAIL))
        except OSError:
            continue
        title, prompt = None, None
        for chunk in chunks:
            for r in records(chunk):
                if r.get('type') == 'session_info' and isinstance(r.get('name'), str):
                    title = r['name']
                elif not prompt:
                    role, text = visible_message('pi', r)
                    if role == 'user' and isinstance(text, str):
                        prompt = text
        title = clean(title) or clean(prompt)
        if not title:
            continue
        raw_paths.append(cwd)
        sessions.append({'id': sid, 'kind': 'pi', 'title': title, 'cwd': os.path.realpath(cwd),
                         'at': int(stat.st_mtime * 1000), 'project': None, 'section': None, 'pinned': False, 'archived': False})
    return sessions


def recent_bytes(path):
    limit = 16 * TAIL
    if path.endswith('.zst'):
        # Bound memory even for a large compressed rollout.
        with subprocess.Popen(['zstd', '-dcq', '--', path], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL) as proc:
            buf = collections.deque(iter(lambda: proc.stdout.read(TAIL), b''), maxlen=16)
            if proc.wait():
                return b''
            return b''.join(buf)
    with open(path, 'rb') as f:
        f.seek(max(0, os.fstat(f.fileno()).st_size - limit))
        return f.read(limit)


def visible_message(kind, r):
    if kind == 'codex':
        if r.get('type') != 'event_msg':
            return None, None
        payload = r.get('payload') or {}
        if payload.get('type') == 'item_completed':
            item = payload.get('item') or {}
            role = {'UserMessage': 'user', 'AgentMessage': 'assistant'}.get(item.get('type'))
            if role:
                return role, '\n'.join(c['text'] for c in item.get('content', []) if isinstance(c, dict)
                                       and c.get('type') in ('text', 'Text') and isinstance(c.get('text'), str))
        role = {'user_message': 'user', 'agent_message': 'assistant'}.get(payload.get('type'))
        return role, payload.get('message')
    if r.get('isSidechain') or r.get('isMeta') or r.get('isCompactSummary'):
        return None, None
    if kind == 'pi' and (r.get('type') != 'message' or not isinstance(r.get('message'), dict)):
        return None, None
    role = r['message'].get('role') if kind == 'pi' else r.get('type')
    if role not in ('user', 'assistant'):
        return None, None
    content = (r.get('message') or {}).get('content')
    if isinstance(content, list):
        content = '\n'.join(c['text'] for c in content if isinstance(c, dict) and c.get('type') == 'text' and isinstance(c.get('text'), str))
    if role == 'user' and isinstance(content, str) and content.lstrip().startswith(('<system-reminder>', '<local-command-', '<command-name>')):
        return None, None
    return role, content


def preview(kind, sid):
    if not re.fullmatch(UUID, sid):
        return []
    if kind == 'agy':
        with agy_db() as db:
            row = db.execute('select preview from conversation_summaries where conversation_id=?', (sid,)).fetchone()
        return [{'role': 'preview', 'text': row[0][:4000]}] if row and row[0] else []
    if kind == 'codex':
        db_path = os.path.join(CODEX, 'state_5.sqlite')
        with closing(sqlite3.connect(f'file:{quote(db_path)}?mode=ro', uri=True, timeout=1)) as db:
            row = db.execute('select rollout_path from threads where id=?', (sid,)).fetchone()
        if not row or not row[0]:
            return []
        path = row[0] if os.path.isfile(row[0]) else row[0] + '.zst'
    elif kind == 'claude':
        path = next(glob.iglob(os.path.join(CLAUDE, 'projects', '*', sid + '.jsonl')), None)
        if not path:
            return []
    elif kind == 'pi':
        path = next((p for _, p, _ in pi_files(sid)), None)
        if not path:
            return []
    else:
        return []
    messages = collections.deque(maxlen=24)
    for r in records(recent_bytes(path)):
        role, text = visible_message(kind, r)
        if role and isinstance(text, str) and text.strip():
            message = {'role': role, 'text': text if len(text) <= 6000 else text[:5999] + '…'}
            if not messages or messages[-1] != message:
                messages.append(message)
    return list(messages)


def build(strict=False):
    skipped, raw_paths = collections.Counter(), []
    sections, projects, sessions = read_codex(skipped, raw_paths)
    others = read_claude(skipped, raw_paths) + read_agy(raw_paths) + read_pi(raw_paths)
    roots = [p['folder'] for p in projects]
    # For other tools, a folder Codex doesn't know becomes one, home doesn't.
    for s in sorted(others, key=lambda s: len(s['cwd'])):
        root = nearest(s['cwd'], roots)
        if not root and s['cwd'] != os.path.realpath(HOME):
            root = s['cwd']
            roots.append(root)
            projects.append({'folder': root, 'name': os.path.basename(root), 'section': None})
        s['project'] = root
    return {'at': int(time.time() * 1000), 'links': symlinks(set(raw_paths)), 'sections': sections, 'projects': projects,
            'sessions': sessions + others, 'skipped': dict(skipped), 'running': running(strict)}


def resume_candidates(kind, pid, cwd, title):
    if kind == 'claude' and pid.isascii() and pid.isdigit():
        with open(os.path.join(CLAUDE, 'sessions', pid + '.json'), encoding='utf-8') as f:
            return [json.load(f).get('sessionId')]
    if kind == 'codex' and cwd and ' | ' in title:
        # Older clients may still ask. Never return neighbours from the same folder.
        name = clean(title.rsplit(' | ', 1)[0])
        if not name or len(name) == 120 or name.endswith(('…', '...')):
            return []
        _, _, sessions = read_codex(collections.Counter(), [])
        folder = os.path.realpath(cwd)
        ids = [s['id'] for s in sessions if s['cwd'] == folder and s['title'] == name and not s['archived']]
        return ids if len(ids) == 1 else []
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
        result = running(strict=True)
    elif args == ['resolve']:
        result = build(strict=True)
    elif len(args) == 3 and args[0] == 'preview':
        result = preview(*args[1:])
    elif args[:1] == ['agy-titles']:
        result = agy_titles(args[1:])
    elif args[:1] == ['agy-sessions']:
        result = agy_sessions(args[1:])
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
