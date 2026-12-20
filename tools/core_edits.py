"""Keep a copy of files someone edited inside the app itself, because an update replaces the whole core.

A released core carries HASHES.json (written by release.py build). Files that no longer match it were edited or
added on this PC. They are copied to <workspace>/.bridge/core-edits/<version>/files/, outside the core, so that after
an update the app can say what was put back and the AI can rebuild it as a customization (extensions/).
A git checkout has no HASHES.json and git keeps its edits, so nothing happens there.
"""
from __future__ import annotations

import json
import logging
import re
import shutil
import threading
import time
from datetime import datetime
from hashlib import sha256
from pathlib import Path

HASHES = "HASHES.json"
VERSION_RE = re.compile(r"\d+\.\d+\.\d+")
# Files the app changes by itself: updated screen libraries and their notices, and files made while running
SKIP = re.compile(r"(^|/)(\.[^/]+|__pycache__|[^/]+\.pyc)(/|$)|^app/vendor/|^(THIRD_PARTY_NOTICES\.md|BUILD\.json|MANIFEST\.txt|HASHES\.json)$")
MAX_FILE = 4 * 1024 * 1024
MAX_TOTAL = 40 * 1024 * 1024
KEEP = 5
INTERVAL = 10 * 60
LOG = logging.getLogger(__name__)
_LOCK = threading.Lock()
_SEEN: dict[str, tuple[int, int, str]] = {}   # path → (mtime_ns, size, sha256), so the regular check reads only what changed


def hashes(files: dict[str, Path]) -> str:
    """The text of HASHES.json for the files of a release (relative path → file)."""
    return json.dumps({name: sha256(path.read_bytes()).hexdigest() for name, path in sorted(files.items())}, indent=0) + "\n"


def _sha(path: Path) -> str:
    st = path.stat()
    hit = _SEEN.get(str(path))
    if hit and hit[:2] == (st.st_mtime_ns, st.st_size):
        return hit[2]
    digest = sha256(path.read_bytes()).hexdigest()
    _SEEN[str(path)] = (st.st_mtime_ns, st.st_size, digest)
    return digest


def changed(core: Path) -> dict[str, str]:
    """{relative path: edited | added | removed}. Empty for a git checkout or a release without HASHES.json."""
    if (core / ".git").exists():
        return {}
    try:
        shipped = json.loads((core / HASHES).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    out, present = {}, set()
    for path in core.rglob("*"):
        rel = path.relative_to(core).as_posix()
        if SKIP.search(rel) or path.is_symlink() or not path.is_file():
            continue
        present.add(rel)
        if rel not in shipped:
            out[rel] = "added"
        elif _sha(path) != shipped[rel]:
            out[rel] = "edited"
    out.update({rel: "removed" for rel in shipped if rel not in present and not SKIP.search(rel)})
    return dict(sorted(out.items()))


def _root(ws: Path) -> Path:
    return Path(ws) / ".bridge" / "core-edits"


def _record(folder: Path) -> dict:
    try:
        rec = json.loads((folder / "record.json").read_text(encoding="utf-8"))
        return rec if isinstance(rec, dict) and isinstance(rec.get("files"), dict) else {}
    except (OSError, ValueError):
        return {}


def _write(folder: Path, rec: dict) -> None:
    tmp = folder / "record.json.tmp"
    tmp.write_text(json.dumps(rec, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    tmp.replace(folder / "record.json")


def save(core: Path, ws: Path) -> dict[str, str]:
    """Copy the edited and added files of this core into the workspace. Returns what changed()."""
    with _LOCK:
        found = changed(core)
        version = (core / "VERSION").read_text(encoding="utf-8").strip()
        if not VERSION_RE.fullmatch(version):
            return found
        folder = _root(ws) / version
        old = _record(folder)
        if not found:
            if old and not old.get("undone"):   # put back by hand: keep the copy, but do not report it later
                _write(folder, {**old, "undone": True})
            return found
        folder.mkdir(parents=True, exist_ok=True)
        total, skipped = 0, []
        for rel, kind in found.items():
            if kind == "removed":
                continue
            src, dst = core / rel, folder / "files" / rel
            size = src.stat().st_size
            if size > MAX_FILE or total + size > MAX_TOTAL:
                skipped.append(rel)
                continue
            total += size
            if not dst.is_file() or _sha(dst) != _sha(src):
                dst.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(src, dst)
        rec = {"version": version, "files": found, "skipped": skipped, "seen": False, "undone": False}
        if {k: old.get(k) for k in rec} != rec:
            _write(folder, {**rec, "saved_at": datetime.now().isoformat(timespec="seconds")})
        kept = sorted((p for p in _root(ws).iterdir() if VERSION_RE.fullmatch(p.name)),
                      key=lambda p: tuple(map(int, p.name.split("."))), reverse=True)
        for stale in kept[KEEP:]:
            shutil.rmtree(stale, ignore_errors=True)
        return found


def lost(core: Path, ws: Path) -> dict | None:
    """Edits saved from another version that are not in this core any more, until the person has seen them."""
    try:
        version = (core / "VERSION").read_text(encoding="utf-8").strip()
        folders = [p for p in _root(ws).iterdir() if VERSION_RE.fullmatch(p.name) and p.name != version]
    except OSError:
        return None
    for folder in sorted(folders, key=lambda p: tuple(map(int, p.name.split("."))), reverse=True):
        rec = _record(folder)
        if not rec or rec.get("seen") or rec.get("undone"):
            continue
        gone = []
        for rel, kind in rec["files"].items():
            copy, now = folder / "files" / rel, core / rel
            if kind == "removed":
                same = not now.exists()
            else:
                same = copy.is_file() and now.is_file() and _sha(copy) == _sha(now)
            if not same:
                gone.append(rel)
        if gone:
            return {"version": folder.name, "files": gone, "path": str(folder)}
    return None


def mark_seen(ws: Path) -> None:
    with _LOCK:
        try:
            folders = [p for p in _root(ws).iterdir() if p.is_dir()]
        except OSError:
            return
        for folder in folders:
            if (rec := _record(folder)) and not rec.get("seen"):
                _write(folder, {**rec, "seen": True})


def loop(core: Path, ws: Path) -> None:
    """Check after start and every few minutes: the Windows installer replaces the core while the app is closed."""
    if (core / ".git").exists() or not (core / HASHES).is_file():
        return
    while True:
        try:
            save(core, ws)
        except Exception:
            LOG.exception("Could not keep a copy of the edited core files")
        time.sleep(INTERVAL)
