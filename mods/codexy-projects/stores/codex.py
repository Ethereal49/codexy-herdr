import collections
import json
import os
import sqlite3
from contextlib import closing
from urllib.parse import quote

from . import HOME, clean, nearest

CODEX = os.environ.get('CODEX_HOME') or os.path.join(HOME, '.codex')
SIDE_CHAT = 'tui_side_chat'


def optional_thread_column(db, name):
    return name if any(col[1] == name for col in db.execute('pragma table_info(threads)')) else 'null'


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
        # A CLI can hold both its main rollout and a side chat open.
        origin = optional_thread_column(db, 'thread_source')
        for sid, rollout in db.execute(f'select id, rollout_path from threads where {origin} is not ?', (SIDE_CHAT,)):
            owners = files.get(rollout)
            if owners:
                yield sid, next(iter(owners)) if len(owners) == 1 else None


def rollout(sid):
    path = os.path.join(CODEX, 'state_5.sqlite')
    with closing(sqlite3.connect(f'file:{quote(path)}?mode=ro', uri=True, timeout=1)) as db:
        row = db.execute('select rollout_path from threads where id=?', (sid,)).fetchone()
    return row[0] if row else None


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
        created = optional_thread_column(db, 'created_at_ms')
        rows = db.execute('select id, rollout_path, cwd, name, title, preview, source, thread_source, archived, is_pinned, '
                          f'recency_at_ms, updated_at_ms, {created} from threads').fetchall()
    finally:
        db.close()
    for tid, rollout, cwd, name, title, preview, source, origin, archived, is_pinned, recency, updated, created in rows:
        if origin in ('subagent', 'guardian_review') or tid in children or str(source).startswith('{"subagent'):
            skipped['sub-agent'] += 1
        elif origin == 'automation':
            skipped['automation'] += 1
        elif origin == SIDE_CHAT:
            skipped['side chat'] += 1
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
