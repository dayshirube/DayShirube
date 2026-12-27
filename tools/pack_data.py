"""Local, owner-only inventory of pack records. Never accept a client path."""
from __future__ import annotations

import hashlib
import os
from pathlib import Path
import stat
import tempfile
import zipfile

import packs
from contained_paths import child, linked

# Other files (documents, shared contacts, private vaults and ledgers) have
# separate retention rules. Only these legacy records belong to one pack.
FILES = {"attendance.json": "attendance", "english.json": "english",
         "reading-log.json": "reading-log", "reading-log-covers.json": "reading-log"}
PRIVATE = {"bookkeeping", "passwords", "wardrobe"}
OTHER = {"bots": "bots", "memos": "memo", "people.yaml": "people", "contacts.yaml": "people",
         "people-followup.json": "people",
         "learning": "learning", "trend-watch": "trend-watch", "slide-deck": "slide-deck",
         "bookkeeping-intake": "bookkeeping", "wardrobe": "wardrobe", "jira.yaml": "engineer", "pm.yaml": "pm"}


def data_owner(relative: Path) -> str | None:
    parts = relative.parts
    if len(parts) < 2 or parts[0] != "data":
        return None
    if parts[1] == "pack-store" and len(parts) > 2:
        return parts[2].removesuffix(".json")
    return FILES.get(parts[1]) or OTHER.get(parts[1])


def _ids(ws):
    data = child(ws, "data")
    root = child(ws, "data/pack-store")
    ids = {pid for name, pid in FILES.items() if (data / name).exists()}
    if root.is_dir():
        ids.update(p.name.removesuffix(".json") for p in root.iterdir())
    return sorted(pid for pid in ids if packs.ID_RE.fullmatch(pid))


def _files(ws, pid):
    root = child(ws, "data/pack-store")
    paths = [root / (pid + ".json")]
    paths.extend(ws / "data" / name for name, owner in FILES.items() if owner == pid)
    folder = child(root, pid)
    if folder.exists():
        for group in folder.iterdir():
            if linked(group):
                raise ValueError("unsafe record directory")
            if group.name.startswith("group-") and group.is_dir():
                paths.extend(group.glob("*.json"))
            elif pid == "trend-watch" and group.name == "learned.md":
                paths.append(group)
    result = []
    for path in sorted(paths):
        rel = path.relative_to(ws)
        path = child(ws, rel)
        if not path.exists():
            continue
        info = path.lstat()
        if (not stat.S_ISREG(info.st_mode) or info.st_nlink != 1 or ".private." in path.name
                or path.name.startswith(".") or "\\" in str(rel.as_posix())):
            raise ValueError("unsafe record")
        result.append((rel.as_posix(), info.st_size, info.st_mtime_ns, info.st_ino, info.st_ctime_ns))
    return result


def _version(files):
    return hashlib.sha256(repr(files).encode()).hexdigest()


def _rows(ws):
    if packs._state(ws).get("_invalid"):
        raise ValueError("invalid pack settings")
    items = packs.packs_by_id(ws)
    replacements = packs.hook_selection(ws)[1]
    for pid in _ids(ws):
        p = items.get(pid, {})
        try:
            files = _files(ws, pid)
        except (ValueError, OSError):
            yield {"id": pid, "state": "blocked"}, []
            continue
        if not files:
            continue
        state = "active" if p.get("enabled") or pid in replacements else "paused" if p.get("owned") or p.get("included_by") else "removed"
        yield {"id": pid, "name": p.get("name") or pid, "state": state,
               "size": sum(f[1] for f in files), "count": len(files), "version": _version(files),
               "protected": pid in PRIVATE or bool(p.get("error"))}, files


def manage(ws, req):
    action = req.get("action")
    if action == "list":
        return {"items": [row for row, _ in _rows(ws)]}
    pid = req.get("id")
    if not isinstance(pid, str) or not packs.ID_RE.fullmatch(pid):
        raise ValueError("invalid pack")
    with packs.state_lock(ws):
        row, files = next(((r, f) for r, f in _rows(ws) if r["id"] == pid), ({}, []))
        if not files or row.get("protected") or row["version"] != req.get("version"):
            raise ValueError("records unavailable or changed")
        if action == "preview":
            return {"paths": [name for name, *_ in files[:100]]}
        if action == "export":
            out = tempfile.TemporaryFile()
            try:
                with zipfile.ZipFile(out, "w", compression=zipfile.ZIP_DEFLATED) as archive:
                    for name, *_ in files:
                        archive.write(child(ws, name), name)
                if _files(ws, pid) != files:
                    raise ValueError("records changed")
                out.seek(0)
                return out
            except Exception:
                out.close()
                raise
        if action != "delete" or row["state"] == "active" or req.get("confirm") != pid:
            raise ValueError("deletion not confirmed or still active")
        # Stage only the reviewed files. A failed move must not discard earlier ones.
        data = child(ws, "data")
        stage = Path(tempfile.mkdtemp(prefix=".removing-", dir=data))
        moved = []
        try:
            for name, size, mtime, ino, ctime in files:
                path = child(ws, name)
                info = path.lstat()
                if (info.st_size, info.st_mtime_ns, info.st_ino, info.st_ctime_ns) != (size, mtime, ino, ctime):
                    raise ValueError("records changed")
                dst = stage / str(len(moved))
                os.rename(path, dst)
                moved.append((path, dst))
        except Exception:
            for path, dst in reversed(moved):
                if not os.path.lexists(path):
                    dst.rename(path)
            stage.rmdir()
            raise
        for _, dst in moved:
            dst.unlink()
        stage.rmdir()
        return {"removed": len(files)}
