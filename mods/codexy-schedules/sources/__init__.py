import os
import subprocess

HOME = os.path.expanduser("~")


def running(process):
    try:
        return subprocess.run(["pgrep", "-x", process], capture_output=True, timeout=5).returncode == 0
    except (OSError, subprocess.SubprocessError):
        return None
