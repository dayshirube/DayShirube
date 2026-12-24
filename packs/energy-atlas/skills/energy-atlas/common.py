"""What the loaders of this pack share: the workspace, downloads and records. Everything comes from public sources."""
import json
import os
from pathlib import Path
import sys
import tempfile
import time
import urllib.error
import urllib.request
from concurrent.futures import ProcessPoolExecutor

PACK = "energy-atlas"
LIMIT = 256 * 1024   # a record of a pack
CACHE = None

for stream in (sys.stdout, sys.stderr):
    stream.reconfigure(errors="replace")   # a Windows console may not know every character


def workspace() -> Path:
    try:
        chosen = (Path.home() / ".config/bridge/home").read_text(encoding="utf-8").strip()
    except OSError:
        chosen = ""
    found = Path(os.environ.get("BRIDGE_HOME") or chosen or ".").expanduser()
    if not (found / "data").is_dir():
        raise SystemExit(f"workspace not found: {found.resolve()}")
    return found


def use_cache(folder):
    """Keep the downloads in a folder, for another run."""
    global CACHE
    CACHE = Path(folder) if folder else None
    if CACHE:
        CACHE.mkdir(parents=True, exist_ok=True)


def spread(work, jobs):
    """work(job) for every job: on four processes, or one after another where a sandbox allows no more processes."""
    try:
        pool = ProcessPoolExecutor(4, initializer=use_cache, initargs=(CACHE,))
    except OSError:
        return [work(job) for job in jobs]
    with pool:
        return list(pool.map(work, jobs))


def get(url, name=None, *, headers=None, pause=.3, waits=(3, 10), limit=80_000_000):
    """One download. Tries again when the site is busy, never when it says no."""
    kept = CACHE / name if CACHE and name else None
    if kept and kept.exists():
        return kept.read_bytes()
    for wait in (*waits, None):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=headers or {}), timeout=100) as response:
                body = response.read(limit + 1)
            break
        except urllib.error.HTTPError as error:
            if wait is None or error.code < 500 and error.code != 429:
                raise
        except OSError:
            if wait is None:
                raise
        time.sleep(wait)
    if len(body) > limit:
        raise ValueError(f"larger than expected: {url}")
    time.sleep(pause)
    if kept:
        kept.write_bytes(body)
    return body


def save(group, key, value):
    body = json.dumps(value, separators=(",", ":"), ensure_ascii=False, allow_nan=False).encode()
    if len(body) > LIMIT:
        raise ValueError(f"{group}/{key} is too large: {len(body)}")
    folder = workspace() / "data/pack-store" / PACK / f"group-{group}"
    folder.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=folder, delete=False) as tmp:
        tmp.write(body)
    os.replace(tmp.name, folder / f"{key}.json")
    print("Saved", group, key, len(body))
