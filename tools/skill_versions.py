"""Local rollback copies for skill improvements. Only expose the selected diff."""
from __future__ import annotations

from contextlib import contextmanager
import datetime as dt
import difflib
import json
import uuid

import ai_history
import skill_grow as grow


def _file(ws, automatic):
    return grow._auto_file(ws) if automatic else ws / ".bridge" / "skill_adopted.json"


def _read(path):
    rows = grow._read_proposal(path) or []
    if not isinstance(rows, list) or not all(isinstance(row, dict) for row in rows):
        raise ValueError("スキルの履歴が壊れています")
    return rows


def _save(path, rows):
    grow._write(path, grow._json_text(rows) + "\n", private=True)


def _context(ws):
    ctx = ai_history.context_for(ws)
    if ctx is None:
        raise ValueError("復元用の履歴を残せないため、手順書は変更しません")
    return {key: ctx[key] for key in ("agent", "request", "thread", "segment") if key in ctx}


@contextmanager
def adoption(ws, proposal, old, automatic, copied):
    """Under change_lock, save recovery data before editing, including on retry after note failure."""
    path = _file(ws, automatic)
    rows = _read(path)
    if any(row["id"] == proposal["id"] for row in rows) or old == proposal["new"]:
        yield
        return
    ctx = _context(ws)
    row = {key: proposal[key] for key in ("id", "skill", "scope", "summary", "diff", "new")}
    row.update(old=old, at=dt.datetime.now().astimezone().isoformat(), copied=copied)
    _save(path, [row, *rows][:grow.AUTO_KEEP])
    try:
        yield
    except Exception:
        _save(path, rows)
        raise
    ai_history.record(ws, "skill_auto" if automatic else "skill_adopt", row["id"], "success",
                      context=ctx, target=row["skill"])


def _find(ws, vid, auto_only=False):
    for automatic in ([True] if auto_only else [True, False]):
        path = _file(ws, automatic)
        rows = _read(path)
        for row in rows:
            if row["id"] == vid:
                return path, rows, row
    raise ValueError("戻せる直しが見つかりません。履歴を更新してください")


def _target(ws, folders, row):
    scope = row["scope"]
    if row.get("copied"):
        scope = "user" if scope == "core-global" else "workspace"
    if grow.shipped(ws, scope):
        return None
    path = grow._skill(ws, folders, row["skill"], scope)
    if path and row.get("copied"):
        marker = grow._read_proposal(path.parent / ".override.json") or {}
        if marker.get("proposal") != row["id"]:
            return None
    return path


def _token(row):
    return grow._version(json.dumps(row, sort_keys=True, ensure_ascii=False))


def versions(ws):
    """The old automatic history has no context. Keep it usable without inventing an origin."""
    result = []
    with grow.change_lock(ws):
        for automatic in (True, False):
            for row in _read(_file(ws, automatic)):
                entry = {key: row.get(key) for key in ("id", "skill", "scope", "summary", "copied")}
                entry.update(automatic=automatic, at=dt.datetime.fromisoformat(row["at"]).timestamp(),
                             reverted=dt.datetime.fromisoformat(row["reverted"]).timestamp() if row.get("reverted") else None)
                result.append(entry)
    return sorted(result, key=lambda r: r["at"], reverse=True)


def preview(ws, folders, vid):
    with grow.change_lock(ws):
        _, _, row = _find(ws, vid)
        path = _target(ws, folders, row)
        state = "restorable"
        if row.get("reverted"):
            state = "restored"
        elif not path:
            state = "missing"
        elif path.read_text(encoding="utf-8") != row["new"]:
            state = "changed"
        diff = "\n".join(difflib.unified_diff(row["old"].splitlines(), row["new"].splitlines(), lineterm=""))
        return {"state": state, "version": _token(row), "diff": diff}


def restore(ws, folders, vid, *, version=None):
    """No client-supplied paths or replacement text. None is reserved for the old auto-only API."""
    with grow.change_lock(ws):
        file, rows, row = _find(ws, vid, auto_only=version is None)
        if row.get("reverted"):
            raise ValueError("戻せる直しが見つかりません")
        if version is not None and _token(row) != version:
            raise ValueError("表示した変更履歴が変わりました。開き直してください")
        ctx = _context(ws)
        path = _target(ws, folders, row)
        grow._validate(row["new"], row["old"])
        if not path or path.read_text(encoding="utf-8") != row["new"]:
            raise ValueError("採用したあとに手順書が変わっているため、戻せません")
        grow._write(path, row["old"])
        row["reverted"] = grow._now()
        try:
            _save(file, rows)
        except Exception:
            if path.read_text(encoding="utf-8") == row["old"]:
                grow._write(path, row["new"])
            raise
        ai_history.record(ws, "skill_restore", uuid.uuid4().hex, "success", context=ctx,
                          target=row["skill"], prior=vid)
        return f"元に戻しました（{path}）"
