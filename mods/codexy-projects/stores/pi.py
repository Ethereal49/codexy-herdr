import collections
import glob
import json
import os
import re

from . import HOME, TAIL, UUID, clean, records, visible_message

PI = os.path.join(os.environ.get('PI_CODING_AGENT_DIR') or os.path.join(HOME, '.pi', 'agent'), 'sessions')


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


def pi_paths(sid):
    paths = collections.defaultdict(set)
    for path in sorted(glob.glob(os.path.join(glob.escape(PI), '*', '*_' + sid + '.jsonl'))):
        key = path.rsplit('_', 1)[1][:-6]
        if re.fullmatch(UUID, key):
            paths[key].add(os.path.realpath(path))
    for key, files in paths.items():
        if len(files) == 1:
            yield key, files.pop()


def pi_files(sid='*'):
    for key, path in pi_paths(sid):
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
