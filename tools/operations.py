"""History of changes made on the screen (tasks and daily plans), each of which can be taken back later.

`.bridge/operations.sqlite3` keeps, for a week, only the lines one operation touched: the blocks of the changed tasks,
or the text of a daily plan. Taking an operation back applies its reverse to the file as it is now, so later changes to
other tasks and lines stay. When the same lines have changed since, it raises Conflict and nothing is written.
This module does not touch the data files; tools/parts/41_operations.py does.
"""
from __future__ import annotations

import json
import os
import re
import sqlite3
import time
import uuid
from contextlib import closing
from difflib import SequenceMatcher
from pathlib import Path

KEEP_SECONDS = 7 * 24 * 60 * 60
KEEP_ROWS = 200
SHOWN = 30
FIELDS = ("status", "title", "due", "due_type", "priority", "estimate_h", "next_action", "waiting_for", "next_up")
TASK_START = re.compile(r"^(\s*)- id:\s*[\"']?([^\"'\s#]+)[\"']?\s*(#.*)?$")
# Any later write to the task moves these, so they never block taking an earlier change back.
SOFT = re.compile(r"^\s*last_touched:")


class Conflict(ValueError):
    """The same place has changed since."""


# ---------- lines ----------
def _key(line: str) -> str:
    found = re.match(r"\s*\w+:", line)
    return found.group() if found else ""


def _hunks(old: list[str], new: list[str]):
    for tag, i1, i2, j1, j2 in SequenceMatcher(None, old, new, autojunk=False).get_opcodes():
        if tag == "equal":
            continue
        # Neighbouring fields changed together are still separate changes.
        same_size = i2 - i1 == j2 - j1
        while i1 < i2 and j1 < j2 and (same_size or _key(old[i1]) == _key(new[j1]) != ""):
            yield i1, i1 + 1, new[j1:j1 + 1]
            i1, j1 = i1 + 1, j1 + 1
        if i1 < i2 or j1 < j2:
            yield i1, i2, new[j1:j2]


def _depth(line: str) -> int:
    return len(line) - len(line.lstrip())


def _list_edit(current: list[str], start: int, end: int, lines: list[str]) -> tuple[int, int, list[str]]:
    """`log:` comes with the first entry. Leave it when others have added entries since, and do not write it twice."""
    if start < end and not lines:
        head, rest = current[start], current[end:end + 1]
        if head.rstrip().endswith(":") and rest and rest[0].strip() and _depth(rest[0]) > _depth(head):
            return start + 1, end, lines
    if start == end and lines and lines[0].rstrip().endswith(":") and current[start:start + 1] == lines[:1]:
        return start + 1, start + 1, lines[1:]
    return start, end, lines


def merge(current: list[str], old: list[str], new: list[str]) -> list[str]:
    """Apply the change old -> new to `current`, which may differ from `old` elsewhere."""
    if current == old:
        return list(new)
    at = {}
    for a, b, size in SequenceMatcher(None, old, current, autojunk=False).get_matching_blocks():
        at.update((a + k, b + k) for k in range(size))
    edits = []
    for i1, i2, lines in _hunks(old, new):
        places = [at.get(i) for i in range(i1, i2)]
        if places:
            if None in places or places != list(range(places[0], places[0] + len(places))):
                if all(SOFT.match(line) for line in [*old[i1:i2], *lines]):
                    continue
                raise Conflict
            edits.append((places[0], places[0] + len(places), lines))
            continue
        before = i1 - 1
        while before > 0 and before not in at and SOFT.match(old[before]):
            before -= 1
        if before in at:
            edits.append((at[before] + 1, at[before] + 1, lines))
        elif i1 in at:
            edits.append((at[i1], at[i1], lines))
        else:
            raise Conflict
    out = list(current)
    for start, end, lines in sorted((_list_edit(current, *e) for e in edits), key=lambda e: e[:2], reverse=True):
        out[start:end] = lines
    return out


# ---------- task blocks ----------
def blocks(lines: list[str]) -> dict[str, tuple[int, int]]:
    """id -> (first line, end) of each task, in file order. Blank lines and comments after a task are not part of it."""
    starts = [(i, m) for i, m in ((i, TASK_START.match(line)) for i, line in enumerate(lines)) if m]
    if not starts:
        return {}
    indent = min(len(m.group(1)) for _, m in starts)
    out = {}
    for i, m in starts:
        if len(m.group(1)) != indent:
            continue
        end = i + 1
        for j in range(i + 1, len(lines)):
            line = lines[j]
            if not line.strip():
                continue
            depth = len(line) - len(line.lstrip())
            if depth <= indent:
                if line.lstrip().startswith("#"):
                    continue
                break
            end = j + 1
        out[m.group(2)] = (i, end)
    return out


def _lead(lines: list[str], found: dict, tid: str) -> tuple[str | None, list[str]]:
    """The task before `tid`, and the lines between the two."""
    ids = list(found)
    k = ids.index(tid)
    if not k:
        return None, []
    return ids[k - 1], lines[found[ids[k - 1]][1]:found[tid][0]]


def _task_changes(before: str, after: str) -> list[dict]:
    old, new = before.split("\n"), after.split("\n")
    was, now = blocks(old), blocks(new)
    out = []
    for tid in dict.fromkeys([*was, *now]):
        a = old[slice(*was[tid])] if tid in was else None
        b = new[slice(*now[tid])] if tid in now else None
        if a == b:
            continue
        prev, lead = _lead(new, now, tid) if a is None else _lead(old, was, tid) if b is None else (None, [])
        out.append({"id": tid, "before": a, "after": b, "prev": prev, "lead": lead})
    return out


def _apply_task(lines: list[str], change: dict, frm: str, to: str) -> list[str]:
    tid, old, new = change["id"], change[frm], change[to]
    found = blocks(lines)
    if old is None:   # put the task back
        if tid in found or change["prev"] not in found:
            raise Conflict
        at = found[change["prev"]][1]
        return [*lines[:at], *change["lead"], *new, *lines[at:]]
    if tid not in found:
        raise Conflict
    start, end = found[tid]
    if new is None:   # take the task out, only as it was added
        lead = len(change["lead"])
        if lines[start:end] != old or change["prev"] is None or lines[start - lead:start] != change["lead"]:
            raise Conflict
        return [*lines[:start - lead], *lines[end:]]
    return [*lines[:start], *merge(lines[start:end], old, new), *lines[end:]]


# ---------- files ----------
def capture(path: str, before: str | None, after: str) -> dict:
    """What one operation did to one file. The smallest form that can rebuild `before` from `after`, and back."""
    if before is not None and path.endswith((".yaml", ".yml")):
        change = {"path": path, "tasks": _task_changes(before, after)}
        try:
            if apply(change, after, undo=True) == before and apply(change, before, undo=False) == after:
                return change
        except Conflict:
            pass
    return {"path": path, "before": before, "after": after}


def apply(change: dict, text: str | None, *, undo: bool) -> str | None:
    """The file's text with this change taken back (undo) or made again. None: the file goes away or is not there."""
    frm, to = ("after", "before") if undo else ("before", "after")
    if "tasks" in change:
        if text is None:
            raise Conflict
        lines = text.split("\n")
        for task in change["tasks"]:
            lines = _apply_task(lines, task, frm, to)
        return "\n".join(lines)
    old, new = change[frm], change[to]
    if text == old:
        return new
    if text is None or old is None or new is None or change["path"].endswith((".yaml", ".yml")):
        raise Conflict   # lines of different tasks look alike: a whole task file goes back only as it was
    return "\n".join(merge(text.split("\n"), old.split("\n"), new.split("\n")))


# ---------- what to show ----------
def _fields(block: list[str] | None) -> dict:
    import yaml
    try:
        rows = yaml.safe_load("\n".join(block or [])) or []
        return rows[0] if isinstance(rows, list) and rows and isinstance(rows[0], dict) else {}
    except yaml.YAMLError:
        return {}


def short(value) -> str:
    return " ".join(str(value if value is not None else "").split())[:80]


def describe(kind: str, files: list[dict], *, date: str = "", tid: str = "") -> dict:
    tasks = [t for f in files for t in f.get("tasks", [])]
    if not tasks and tid and not date:   # the first task of an empty project is kept as a whole file
        lines = files[0]["after"].split("\n")
        found = blocks(lines).get(tid)
        tasks = [{"id": tid, "before": None, "after": lines[slice(*found)]}] if found else []
    out = {"kind": kind, "date": date, "count": len(tasks)}
    if len(tasks) == 1 and not date:
        old, new = _fields(tasks[0]["before"]), _fields(tasks[0]["after"])
        out.update(id=tasks[0]["id"], title=short((new or old).get("title")))
        if old and new:
            out["changes"] = [{"key": k, "from": short(old.get(k)), "to": short(new.get(k))}
                              for k in FIELDS if old.get(k) != new.get(k)]
    return out


# ---------- storage ----------
class Store:
    def __init__(self, gen: Path):
        self.file = Path(gen) / "operations.sqlite3"

    def _db(self):
        self.file.parent.mkdir(parents=True, exist_ok=True)
        os.close(os.open(self.file, os.O_RDWR | os.O_CREAT, 0o600))   # it holds the text of tasks and plans
        db = sqlite3.connect(self.file, timeout=10)
        db.row_factory = sqlite3.Row
        db.execute("CREATE TABLE IF NOT EXISTS operations (id TEXT PRIMARY KEY, at REAL NOT NULL, token TEXT, "
                   "label TEXT NOT NULL, files TEXT NOT NULL, undone REAL)")
        return closing(db)

    def add(self, token: str, label: dict, files: list[dict], now: float | None = None) -> str:
        now, oid = time.time() if now is None else now, uuid.uuid4().hex[:12]
        with self._db() as db, db:
            db.execute("INSERT INTO operations(id, at, token, label, files) VALUES (?, ?, ?, ?, ?)",
                       (oid, now, token, json.dumps(label, ensure_ascii=False), json.dumps(files, ensure_ascii=False)))
            db.execute("DELETE FROM operations WHERE at < ? OR id NOT IN (SELECT id FROM operations ORDER BY at DESC LIMIT ?)",
                       (now - KEEP_SECONDS, KEEP_ROWS))
        return oid

    def get(self, *, oid: str = "", token: str = "") -> dict | None:
        with self._db() as db:
            row = db.execute("SELECT * FROM operations WHERE " + ("id = ?" if oid else "token = ?"), (oid or token,)).fetchone()
        return {**dict(row), "label": json.loads(row["label"]), "files": json.loads(row["files"])} if row else None

    def mark(self, oid: str, undone: bool) -> None:
        with self._db() as db, db:
            db.execute("UPDATE operations SET undone = ? WHERE id = ?", (time.time() if undone else None, oid))

    def recent(self, now: float | None = None, limit: int = SHOWN) -> list[dict]:
        if not self.file.exists():
            return []
        now = time.time() if now is None else now
        with self._db() as db:
            rows = db.execute("SELECT id, at, label, undone FROM operations WHERE at >= ? ORDER BY at DESC, rowid DESC LIMIT ?",
                              (now - KEEP_SECONDS, limit)).fetchall()
        return [{**json.loads(r["label"]), "op": r["id"], "at": r["at"], "undone": bool(r["undone"])} for r in rows]
