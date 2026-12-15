import collections
import os
import re
import subprocess

from . import TAIL, UUID, records, visible_message
from .agy import agy_db
from .claude import transcript
from .codex import rollout
from .pi import pi_files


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


def preview(kind, sid):
    if not re.fullmatch(UUID, sid):
        return []
    if kind == 'agy':
        with agy_db() as db:
            row = db.execute('select preview from conversation_summaries where conversation_id=?', (sid,)).fetchone()
        return [{'role': 'preview', 'text': row[0][:4000]}] if row and row[0] else []
    if kind == 'codex':
        path = rollout(sid)
        if path and not os.path.isfile(path):
            path += '.zst'
    elif kind == 'claude':
        path = transcript(sid)
    elif kind == 'pi':
        path = next((p for _, p, _ in pi_files(sid)), None)
    else:
        return []
    if not path:
        return []
    messages = collections.deque(maxlen=24)
    for r in records(recent_bytes(path)):
        role, text = visible_message(kind, r)
        if role and isinstance(text, str) and text.strip():
            message = {'role': role, 'text': text if len(text) <= 6000 else text[:5999] + '…'}
            if not messages or messages[-1] != message:
                messages.append(message)
    return list(messages)
