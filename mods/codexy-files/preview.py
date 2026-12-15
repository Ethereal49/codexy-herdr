"""Bounded table samples and disposable Quick Look thumbnails for the Files pane."""
import csv
import io
import json
import os
import subprocess
import sys
import tempfile
import time
from pathlib import Path


def table(path):
    cap = 512 * 1024
    csv.field_size_limit(cap)
    with path.open('rb') as file:
        data = file.read(cap + 1)
    limited = len(data) > cap
    if limited:
        data = data[:cap].rpartition(b'\n')[0]
    reader = csv.reader(io.StringIO(data.decode('utf-8-sig'), newline=''),
                        delimiter='\t' if path.suffix.lower() == '.tsv' else ',', strict=True)
    rows = []
    try:
        for row in reader:
            if len(rows) == 80:
                limited = True
                break
            limited |= len(row) > 12 or any(len(cell) > 200 for cell in row[:12])
            rows.append([cell[:200] for cell in row[:12]])
    except csv.Error:
        if not limited or not rows:
            raise
    return {'rows': rows, 'limited': limited}


def thumbnail(path, cache):
    cache.mkdir(parents=True, mode=0o700, exist_ok=True)
    # A crash can skip the panel's normal release.
    for item in cache.glob('thumb-*.png'):
        try:
            if item.stat().st_mtime < time.time() - 86400:
                item.unlink()
        except FileNotFoundError:
            pass
    with tempfile.TemporaryDirectory(dir=cache) as tmp:
        subprocess.run(['/usr/bin/qlmanage', '-t', '-s', '1440', '-o', tmp, str(path)],
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=12, check=True)
        picture = next(Path(tmp).glob('*.png'))
        target = cache / ('thumb-' + os.urandom(12).hex() + '.png')
        picture.chmod(0o600)
        picture.replace(target)
        return {'image': target.name}


if __name__ == '__main__':
    source = Path(sys.argv[1])
    if not source.is_file():
        sys.exit(1)
    result = table(source) if source.suffix.lower() in ('.csv', '.tsv') else thumbnail(source, Path(sys.argv[2]))
    print(json.dumps(result))
