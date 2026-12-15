"""Home's read-only, bounded view of tool calls. Only names, categories and times leave here."""
import datetime
import glob
import json
import os
import re
import sqlite3
import subprocess
import sys
from contextlib import closing
from pathlib import Path
from urllib.parse import quote

HOME = Path.home()
CODEX = Path(os.getenv('CODEX_HOME') or HOME / '.codex')
CLAUDE = Path(os.getenv('CLAUDE_CONFIG_DIR') or HOME / '.claude')
AGY = HOME / '.gemini/antigravity-cli'
PI = Path(os.getenv('PI_CODING_AGENT_DIR') or HOME / '.pi/agent')
UUID = re.compile(r'[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}')
KINDS = {
    'Read': 'read read_file view_file view_image read_many_files',
    'Edit': 'edit multiedit edit_file apply_patch replace_file_content multi_replace_file_content',
    'Write': 'write write_file write_to_file',
    'Grep': 'grep grep_search search_files',
    'Glob': 'glob find find_by_name',
    'LS': 'ls list_dir list_directory',
    'LSP': 'lsp',
    'Test': 'test run_tests',
    'Build': 'build',
    'Lint': 'lint',
    'Git': 'git',
    'WebFetch': 'webfetch web_fetch read_url_content',
    'WebSearch': 'websearch web_search search_web web_search_call',
    'Task': 'task taskcreate taskupdate tasklist taskget manage_task',
    'TodoWrite': 'todowrite update_plan update_steps',
    'NotebookEdit': 'notebookedit',
    'Agent': 'agent spawn_agent send_message wait_agent followup_task',
    'Exec': 'exec bash shell shell_command exec_command run_command write_stdin command_status',
}
CARDS = {name: card for card, names in KINDS.items() for name in names.split()}
PARSED = {'read': 'Read', 'search': 'Grep', 'list_files': 'LS'}


def opened(pid, kind):
    """A daemon may hold several conversations. Never choose by cwd or recency."""
    result = subprocess.run(['lsof', '-nP', '-p', str(pid), '-Fn'], capture_output=True, timeout=2)
    for line in result.stdout.splitlines():
        if not line.startswith(b'n'):
            continue
        p = Path(os.fsdecode(line[1:]))
        if kind == 'agy' and p.parent == AGY / 'presence' and p.suffix == '.lock':
            yield p.stem
        elif kind == 'codex' and p.is_relative_to(CODEX / 'sessions') and p.match('rollout-*.jsonl'):
            # The filename can contain a session id different from the thread id.
            with p.open('rb') as f:
                head = json.loads(f.readline(1024 * 1024)).get('payload') or {}
            if head.get('source') == 'cli' and head.get('thread_source') in (None, 'user'):
                yield head.get('id')
        elif kind == 'pi' and p.is_relative_to(PI / 'sessions') and p.suffix == '.jsonl':
            yield p.stem[-36:]


def identify(job):
    if job.get('sid'):
        return job['sid']
    pid, kind = job.get('pid'), job['kind']
    if not isinstance(pid, int) or pid <= 1:
        return
    if kind == 'claude':
        with (CLAUDE / 'sessions' / (str(pid) + '.json')).open() as f:
            entry = json.load(f)
        if entry.get('pid') == pid:
            return entry.get('sessionId')
    else:
        ids = set(opened(pid, kind))
        if len(ids) == 1:
            return ids.pop()


def source(kind, sid):
    if kind == 'codex':
        uri = 'file:' + quote(str(CODEX / 'state_5.sqlite')) + '?mode=ro'
        with closing(sqlite3.connect(uri, uri=True, timeout=.2)) as db:
            row = db.execute('select rollout_path from threads where id=?', (sid,)).fetchone()
        if row and row[0] and row[0].endswith('.jsonl'):
            return Path(row[0])
    elif kind == 'agy':
        return AGY / 'brain' / sid / '.system_generated/logs/transcript.jsonl'
    elif kind in ('claude', 'pi'):
        root, prefix = (CLAUDE / 'projects', '') if kind == 'claude' else (PI / 'sessions', '*')
        files = {Path(p).resolve() for p in glob.iglob(glob.escape(str(root)) + '/*/' + prefix + sid + '.jsonl')}
        if len(files) == 1:
            return files.pop()


def timestamp(value):
    if not isinstance(value, str):
        return 0
    try:
        return int(datetime.datetime.fromisoformat(value.replace('Z', '+00:00')).timestamp() * 1000)
    except (ValueError, OverflowError):
        return 0


def command_card(command):
    # Only classify an explicit executable, never code strings inside exec or a prompt.
    if isinstance(command, list):
        if len(command) == 3 and command[1] in ('-c', '-lc') and os.path.basename(command[0]) in ('sh', 'bash', 'zsh'):
            command = command[2]
        else:
            command = ' '.join(command[:3])
    if not isinstance(command, str):
        return
    command = re.sub(r'^rtk\s+', '', command.lstrip())
    first = command.split(maxsplit=1)
    if not first:
        return
    cmd = os.path.basename(first[0])
    if cmd in ('npm', 'pnpm', 'yarn', 'bun', 'cargo', 'go', 'make'):
        op = re.match(r'\S+\s+(?:run\s+)?(test|build|lint)\b', command.lstrip())
        if op:
            return op[1].title()
    return {'read': 'Read', 'cat': 'Read', 'head': 'Read', 'tail': 'Read', 'ls': 'LS', 'rg': 'Grep', 'grep': 'Grep',
            'find': 'Glob', 'git': 'Git', 'pytest': 'Test', 'jest': 'Test', 'vitest': 'Test',
            'eslint': 'Lint', 'ruff': 'Lint'}.get(cmd)


def calls(kind, lines):
    recent = []
    pending = {}

    def push(name, at, ident=None, card=None, status='called'):
        if not at or not isinstance(name, str) or not re.fullmatch(r'[a-zA-Z0-9_.:-]{1,160}', name):
            return
        item = dict(name=name[:64], card=card or CARDS.get(name.lower(), 'Other'), at=at, status=status)
        recent.append(item)
        if ident:
            pending[ident] = item

    def finish(key, failed=False):
        if key in pending:
            pending.pop(key)['status'] = 'error' if failed else 'returned'

    def completed(item, at):
        key, typ = item.get('id'), item.get('type')
        status = 'error' if item.get('status') == 'failed' or item.get('exit_code') not in (None, 0) else 'returned'
        card = None
        if typ == 'CommandExecution':
            name = 'Shell'
            card = command_card(item.get('command')) or next(
                (PARSED[c['type']] for c in item.get('parsed_cmd') or [] if c.get('type') in PARSED), 'Exec')
        elif typ == 'McpToolCall':
            name = item.get('tool')
        elif typ == 'Extension' and item.get('kind') == 'web.search':
            name = 'web_search'
        else:
            name = {'ImageView': 'view_image', 'FileChange': 'apply_patch', 'WebSearch': 'web_search'}.get(typ)
        if not name:
            return
        if key in pending:
            event = pending.pop(key)
            event.update(status=status, card=card or event['card'])
        else:
            push(name, at, card=card, status=status)

    for line in lines:
        try:
            r = json.loads(line)
            at = timestamp(r.get('timestamp') or r.get('created_at'))
            if kind == 'codex':
                p = r.get('payload') or {}
                typ, ident = p.get('type'), p.get('call_id')
                if r.get('type') == 'response_item':
                    if typ in ('function_call_output', 'custom_tool_call_output'):
                        finish(ident)
                    elif typ in ('function_call', 'custom_tool_call', 'web_search_call', 'local_shell_call'):
                        name = p.get('name') or {'web_search_call': 'web_search', 'local_shell_call': 'shell'}.get(typ)
                        push(name, at, ident)
                elif r.get('type') == 'event_msg' and typ == 'item_completed':
                    completed(p.get('item') or {}, at)
            elif kind == 'agy' and r.get('type') == 'PLANNER_RESPONSE':
                for call in r.get('tool_calls') or []:
                    name, args = call.get('name'), call.get('args')
                    card = command_card(args.get('command')) if name == 'run_command' and isinstance(args, dict) else None
                    push(name, at, card=card)
            elif kind in ('claude', 'pi') and not r.get('isSidechain'):
                msg = r.get('message') or {}
                role = msg.get('role') if kind == 'pi' else r.get('type')
                if role == 'toolResult':
                    finish(msg.get('toolCallId'), msg.get('isError'))
                for block in msg.get('content') if isinstance(msg.get('content'), list) else []:
                    if role == 'assistant' and block.get('type') in ('tool_use', 'server_tool_use', 'toolCall'):
                        name = block.get('name')
                        args = block.get('input') or block.get('arguments') or {}
                        card = command_card(args.get('command')) if name in ('Bash', 'bash') else None
                        push(name, at, block.get('id'), card)
                    elif role == 'user' and block.get('type') == 'tool_result':
                        finish(block.get('tool_use_id'), block.get('is_error'))
        except (KeyError, ValueError, AttributeError, TypeError):
            continue
    return recent[-10:][::-1]


def snapshot(job):
    sid = identify(job)
    if not isinstance(sid, str) or not UUID.fullmatch(sid):
        return {}
    path = source(job['kind'], sid)
    if not path or not path.is_file():
        return {}
    stat = path.stat()
    stamp = f'{sid}:{stat.st_ino}:{stat.st_mtime_ns}:{stat.st_size}'
    if stamp == job.get('stamp'):
        return None
    with path.open('rb') as f:
        limit = 1024 * 1024
        f.seek(max(0, stat.st_size - limit))
        events = calls(job['kind'], f.read(limit).splitlines())
    return {'sid': sid, 'stamp': stamp, 'events': events}


if __name__ == '__main__':
    out = {}
    for key, job in json.loads(sys.argv[1]).items():
        try:
            out[key] = snapshot(job)
        except (OSError, ValueError, sqlite3.Error, subprocess.SubprocessError):
            out[key] = {}
    print(json.dumps(out))
