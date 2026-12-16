import glob
import json
import os
import sqlite3
import subprocess

from .agy import agy_locks
from .claude import CLAUDE
from .codex import codex_owners
from .pi import pi_owners


def running(strict=False, kind=None):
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
    if kind in (None, 'pi'):
        for sid, owner, terminal in pi_owners():
            pids = chain(owner)
            if terminal in pids:
                found[sid] = pids
    if kind in (None, 'claude'):
        for path in glob.glob(os.path.join(glob.escape(CLAUDE), 'sessions', '*.json')):
            try:
                with open(path) as f:
                    live = json.load(f)
            except (OSError, ValueError):
                continue
            if live.get('pid') in parents and live.get('sessionId'):
                found[live['sessionId']] = chain(live['pid'])
    if kind in (None, 'codex'):
        try:
            result = subprocess.run(['lsof', '-nP', '-c', 'codex', '-Fpn'], capture_output=True, text=True, timeout=10)
            if strict and result.returncode and (result.returncode != 1 or result.stderr):
                result.check_returncode()
            for sid, pid in codex_owners(result.stdout):
                found[sid] = chain(pid) if pid else []
        except (OSError, subprocess.TimeoutExpired, sqlite3.Error):
            if strict:
                raise
    if kind in (None, 'agy'):
        try:
            for pid, ids in agy_locks().items():
                for sid in ids:
                    found[sid] = chain(int(pid))
        except (OSError, subprocess.SubprocessError):
            if strict:
                raise
    return found
