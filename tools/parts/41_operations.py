# Part of tasks.py: the history of changes made on the screen, and taking them back (tools/operations.py).
from __future__ import annotations

_OPERATIONS = None
_OPERATION_GONE = "そのあとに同じところが変わっているので、戻せません"


def operations_store():
    global _OPERATIONS
    if _OPERATIONS is None:
        import operations
        _OPERATIONS = operations.Store(GEN)
    return _OPERATIONS


def _operation_kind(path: str, req: dict) -> str:
    if path == "/api/status":
        return "status"
    return str(req.get("action") or ("daily" if path == "/api/daily" else "update"))


def _operation_author(ai_job: str | None) -> dict:
    """The AI pressed for this save (app/js/core/screen-author.js). Nothing for the person's own changes."""
    if not ai_job:
        return {}
    import operations
    job = CHAT_JOBS.get(ai_job) or {}   # gone after a restart: still the AI's
    return {"by": "ai", "session": job.get("session") or "", "chat": operations.short(job.get("title"))}


def operation_record(path: str, req: dict, res: dict, ai_job: str | None = None) -> None:
    """Remember a change that has just been saved. A failure here never fails the change itself."""
    import operations
    token = res.get("undo")
    hit = _UNDO.get(token) if token else None
    if not hit:
        return
    try:
        if operations_store().get(token=token):   # the phone sent the same request again
            return
        changed = hit if isinstance(hit, list) else [hit]
        files = [operations.capture(p.resolve().relative_to(ROOT.resolve()).as_posix(), before, after) for p, before, after in changed]
        if files:
            label = operations.describe(_operation_kind(path, req), files, date=str(res.get("date") or ""), tid=str(res.get("id") or ""))
            operations_store().add(token, {**label, **_operation_author(ai_job)}, files)
    except Exception as ex:
        sys.stderr.write(f"operation history: {type(ex).__name__}: {ex}\n")


def operation_undo_token(token: str, fallback: dict | None = None) -> dict:
    """The "undo" on a toast. When the file has moved on, or after a restart, only this operation's lines are put back."""
    op = operations_store().get(token=token)
    try:
        res = undo(token, fallback)
    except RuntimeError:
        if not op or op["undone"]:
            raise
        return operation_switch(op["id"], undone=True)
    if op:
        operations_store().mark(op["id"], True)
    return res


def operation_switch(oid: str, *, undone: bool) -> dict:
    """Take an operation back (undone=True) or make it again. All of its files or none. The caller holds worklog_lock."""
    import contextlib
    import io
    import operations
    op = operations_store().get(oid=oid)
    if not op:
        raise ValueError("この操作の記録は残っていません")
    if bool(op["undone"]) == undone:
        return {"id": oid, "undone": undone}
    updates = []
    try:
        for change in op["files"]:
            path = ROOT / change["path"]
            now = path.read_text(encoding="utf-8") if path.exists() else None
            then = operations.apply(change, now, undo=undone)
            if then != now:
                updates.append((path, now, then))
    except operations.Conflict:
        raise RuntimeError(_OPERATION_GONE) from None
    _write_file_updates(updates)
    out = io.StringIO()
    try:
        with contextlib.redirect_stdout(out):
            ok = check() == 0
    except Exception as ex:   # a file that no longer reads
        ok = False
        out.write(str(ex))
    if not ok:
        _write_file_updates([(path, after, before) for path, before, after in updates])
        raise RuntimeError("check NG のため取り消した:\n" + out.getvalue())
    operations_store().mark(oid, undone)
    return {"id": oid, "undone": undone}
