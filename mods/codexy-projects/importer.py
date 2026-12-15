#!/usr/bin/env python3
"""Read-only session index. Only the preview request reads recent turns for display.
The index never includes transcripts, credentials or tool output.
"""
import collections
import json
import os
import sqlite3
import sys
import time

# -I omits the script directory. Load only the bundled readers, never the working directory.
sys.dont_write_bytecode = True
sys.path.insert(0, os.path.dirname(os.path.realpath(__file__)))

from stores import HOME, clean, nearest
from stores.agy import agy_sessions, agy_titles, read_agy
from stores.claude import CLAUDE, read_claude, transcript_cwd
from stores.codex import read_codex
from stores.owners import running
from stores.pi import read_pi
from stores.preview import preview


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


if __name__ == '__main__':
    sys.stdout.reconfigure(encoding='utf-8')
    args = sys.argv[1:]
    if args == ['running']:
        result = running(strict=True)
    elif args == ['resolve']:
        result = build(strict=True)
    elif len(args) == 3 and args[0] == 'preview':
        result = preview(*args[1:])
    elif len(args) == 2 and args[0] == 'tools':
        from desk.tool_feed import read_tools
        result = read_tools(json.loads(args[1]))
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
