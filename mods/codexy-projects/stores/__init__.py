"""Common records from the four read-only session stores."""
import json
import os

HOME = os.path.expanduser('~')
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


def nearest(folder, roots):
    best = None
    for root in roots:
        if (folder == root or folder.startswith(root + '/')) and len(root) > len(best or ''):
            best = root
    return best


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
