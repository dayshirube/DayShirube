"""Local rollback copies for skill improvements. Only expose the selected diff."""
from __future__ import annotations

from contextlib import contextmanager
import datetime as dt
import difflib
import hashlib
import json
import uuid

import ai_history
import skill_grow as grow
import skill_observations as observations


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
    row.update(direct=bool(proposal.get("direct")), old=old, at=dt.datetime.now().astimezone().isoformat(), copied=copied)
    if proposal.get("trial"):
        row.update(trial=proposal["trial"], notes=proposal["notes"])
    if proposal.get("optimized"):
        row["optimized"] = True
    if proposal.get("detail"):
        row["detail"] = proposal["detail"]
    if copied:
        source = grow._roots(ws, ())[row["scope"]] / row["skill"]
        row["copy_from"] = str(source.relative_to(grow.CORE if grow.CORE in source.parents else ws))
    _save(path, [row, *rows][:grow.AUTO_KEEP])
    try:
        yield
    except Exception:
        _save(path, rows)
        raise
    dest = destination(row)
    observations.record(ws, grow._version(dest), row["skill"], grow._version(row["new"]), known=True)
    kind = "skill_edit" if row["direct"] else "skill_auto" if automatic else "skill_adopt"
    ai_history.record(ws, kind, row["id"], "success", context=ctx, target=row["skill"])


def _find(ws, vid, auto_only=False):
    for automatic in ([True] if auto_only else [True, False]):
        path = _file(ws, automatic)
        rows = _read(path)
        for row in rows:
            if row["id"] == vid:
                return path, rows, row
    raise ValueError("戻せる直しが見つかりません。履歴を更新してください")


def destination(row):
    scope = row["scope"]
    if row.get("copied"):
        scope = "user" if scope == "core-global" else "workspace"
    return scope


def _target(ws, folders, row):
    scope = destination(row)
    if grow.shipped(ws, scope):
        return None
    path = grow._skill(ws, folders, row["skill"], scope)
    if path and row.get("copied"):
        try:
            marker = grow._read_proposal(path.parent / ".override.json") or {}
        except (OSError, ValueError):
            return None
        if (not isinstance(marker, dict) or marker.get("proposal") != row["id"]
                or (row.get("copy_from") and marker.get("from") != row["copy_from"])):
            return None
    return path


def _token(row):
    return grow._version(json.dumps(row, sort_keys=True, ensure_ascii=False))


def versions(ws, folders=()):
    """The old automatic history has no context. Keep it usable without inventing an origin."""
    result = []
    with grow.change_lock(ws):
        try:
            observations.scan(ws, folders)
            for r in observations.detected(ws):
                result.append(dict(id=r["id"], skill=r["skill"], start=r["start"], at=r["at"],
                                   detected=True, location=r["key"][:7]))
        except ai_history._ERRORS:
            ai_history._warn(ws)
        for automatic in (True, False):
            for row in _read(_file(ws, automatic)):
                entry = {key: row.get(key) for key in ("id", "skill", "scope", "summary", "copied", "direct")}
                entry.update(automatic=automatic, at=dt.datetime.fromisoformat(row["at"]).timestamp(),
                             reverted=dt.datetime.fromisoformat(row["reverted"]).timestamp() if row.get("reverted") else None)
                result.append(entry)
    return sorted(result, key=lambda r: r["at"], reverse=True)


def detail_intact(path, row):
    import skill_optimize
    return skill_optimize.intact(path, row)


def preview(ws, folders, vid):
    with grow.change_lock(ws):
        _, _, row = _find(ws, vid)
        path = _target(ws, folders, row)
        state = "restorable"
        if row.get("reverted"):
            state = "restored"
        elif not path:
            state = "missing"
        elif path.read_text(encoding="utf-8") != row["new"] or not detail_intact(path, row):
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
        if not path:
            raise ValueError("復元先の手順書が見つかりません。")
        current = path.read_bytes()
        if current.decode().replace("\r\n", "\n") != row["new"]:
            raise ValueError("手順書が変わりました。開き直してください")
        crlf = b"\r\n" in current

        def write(text):
            grow._write(path, text.replace("\n", "\r\n") if crlf else text)

        import skill_optimize
        if not detail_intact(path, row):
            raise ValueError("参照資料が変更されています")
        if row.get("optimized"):
            skill_optimize.update(ws, skill_optimize.target(row["scope"], row["skill"]),
                                  enabled=False, ticket=None, started=0, result={"state": "restored"})
        write(row["old"])
        row["reverted"] = dt.datetime.now().astimezone().isoformat()
        try:
            with skill_optimize.remove_ref(path, row):
                _save(file, rows)
        except Exception:
            if path.read_text(encoding="utf-8") == row["old"]:
                write(row["new"])
            raise
        observations.record(ws, grow._version(destination(row)), row["skill"], grow._version(row["old"]), known=True)
        ai_history.record(ws, "skill_restore", uuid.uuid4().hex, "success", context=ctx,
                          target=row["skill"], prior=vid)
        return f"元に戻しました（{path}）"


def measurements(ws, folders=()):
    """Match measurements by version without exposing either copy to the UI."""
    result = []
    with grow.change_lock(ws):
        for automatic in (True, False):
            for row in _read(_file(ws, automatic)):
                if not all(row.get(k) for k in ("id", "scope", "at", "skill", "old", "new")):
                    continue
                target = destination(row)
                linked = not row.get("copied") or bool(_target(ws, folders, row))
                result.append(dict(id=row["id"], scope=row["scope"], skill=row["skill"],
                                   dest=target, linked=linked, direct=row.get("direct", False),
                                   at=dt.datetime.fromisoformat(row["at"]).timestamp(),
                                   reverted=dt.datetime.fromisoformat(row["reverted"]).timestamp() if row.get("reverted") else None,
                                   before=hashlib.sha256(row["old"].encode()).hexdigest(),
                                   after=hashlib.sha256(row["new"].encode()).hexdigest()))
    return sorted(result, key=lambda r: r["at"], reverse=True)


def save_document(ws, folders, path, old, new):
    """Use the document editor's existing permission checks, then guard the managed file."""
    try:
        scope = grow.scope_for(ws, folders, path.parent.name, path=str(path))
    except ValueError:
        return False
    if grow.shipped(ws, scope):
        raise ValueError("配布元の手順書は直接変更できません。自分用コピーを作ってください。")
    with grow.change_lock(ws):
        name = path.parent.name
        if grow._skill(ws, folders, name, scope) != path or path.read_bytes() != old.encode():
            raise ValueError("手順書が変わりました。開き直してください")
        before, after = (t.replace("\r\n", "\n") for t in (old, new))
        if before == after:
            return True
        grow._validate(before, after)
        observations.record(ws, grow._version(scope), name, grow._version(before))
        proposal = dict(id=uuid.uuid4().hex, skill=name, scope=scope, new=after, direct=True,
                        diff="", summary="")
        with adoption(ws, proposal, before, False, False):
            if path.read_bytes() != old.encode():
                raise ValueError("手順書が変わりました。開き直してください")
            grow._write(path, new)
        return True
