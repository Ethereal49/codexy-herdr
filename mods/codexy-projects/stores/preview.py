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


def rollout_path(sid):
    path = rollout(sid)
    return path + '.zst' if path and not os.path.isfile(path) else path


def schedule_runs(sid, requested):
    """Only expose the final answer to a turn containing one exact heartbeat."""
    from xml.sax.saxutils import escape

    path = rollout_path(sid) if re.fullmatch(UUID, sid) else None
    if not path or not os.path.isfile(path):
        return {}
    markers = {f'<heartbeat>\n<automation_id>{escape(key)}</automation_id>\n<current_time_iso>{stamp}</current_time_iso>': run
               for run, key, stamp in requested}
    turns, answers = {}, {}
    for record in records(recent_bytes(path)):
        if record.get('type') != 'event_msg' or not isinstance(record.get('payload'), dict):
            continue
        event = record['payload']
        turn = event.get('turn_id')
        if not turn:
            continue
        if event.get('type') == 'item_completed' and event.get('thread_id') == sid:
            role, text = visible_message('codex', record)
            if role == 'user':
                header, _, body = text.partition('\n<instructions>\n')
                single = body.rstrip().endswith('\n</instructions>\n</heartbeat>') and body.count('</heartbeat>') == 1
                turns[turn] = markers.get(header) if single and turn not in turns else None
        elif event.get('type') == 'task_complete' and turns.get(turn):
            answer = event.get('last_agent_message')
            result = {'result': 'completed', 'output': answer[:16000]} if isinstance(answer, str) and answer.strip() else {'result': 'unknown'}
            if event.get('started_at') and event.get('completed_at'):
                result.update(startedAt=event['started_at'] * 1000, endedAt=event['completed_at'] * 1000)
            answers[turns[turn]] = result
    return answers


def preview(kind, sid):
    if not re.fullmatch(UUID, sid):
        return []
    if kind == 'agy':
        with agy_db() as db:
            row = db.execute('select preview from conversation_summaries where conversation_id=?', (sid,)).fetchone()
        return [{'role': 'preview', 'text': row[0][:4000]}] if row and row[0] else []
    if kind == 'codex':
        path = rollout_path(sid)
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
