import collections
import json
import os
import re
import sqlite3
import subprocess
from contextlib import closing
from urllib.parse import quote, unquote, urlsplit

from . import HOME, UUID, clean

AGY = os.path.join(HOME, '.gemini', 'antigravity-cli')
PRESENCE = os.path.join(AGY, 'presence')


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
