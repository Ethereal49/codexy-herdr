import glob
import json
import os
import re

from . import HOME, TAIL, UUID, clean, records

CLAUDE = os.environ.get('CLAUDE_CONFIG_DIR') or os.path.join(HOME, '.claude')
SCRATCH = ('/tmp/', '/private/', '/var/', os.path.join(HOME, 'Library/Application Support/Claude/scratch-workspaces') + '/')
AUTOMATED = ('<scheduled-task', '<wake ')  # started by a timer or a mention, not by someone asking


def claude_session(pid):
    with open(os.path.join(CLAUDE, 'sessions', f'{pid}.json'), encoding='utf-8') as f:
        record = json.load(f)
    if record.get('pid') == pid:
        return record.get('sessionId')


def transcript(sid):
    files = {os.path.realpath(p) for p in glob.iglob(os.path.join(glob.escape(CLAUDE), 'projects', '*', glob.escape(sid) + '.jsonl'))}
    return files.pop() if len(files) == 1 else None


def transcript_cwd(sid, *, verify=False):
    path = transcript(sid)
    if path:
        with open(path, 'rb') as f:
            for record in records(f.read(TAIL)):
                if verify and not record.get('sessionId'):
                    continue
                if verify and (record['sessionId'] != sid or record.get('isSidechain')):
                    return None
                if isinstance(record.get('cwd'), str):
                    return record['cwd']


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
    for path in sorted(glob.glob(os.path.join(glob.escape(CLAUDE), 'projects', '*', '*.jsonl'))):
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
