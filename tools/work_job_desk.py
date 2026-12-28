"""Jobs handed over from a task on the screen: run in the background, stop, put the result into the originals, take it back.

work_job.py does the job and never writes an original. This file is the only place that does, and only after the person
presses the button. Before that it keeps the text as it was, so the change can be taken back while nobody has edited it since.
"""
from __future__ import annotations

import hashlib
import os
import re
import threading
from datetime import datetime
from pathlib import Path

import work_job

RUNS: dict[str, threading.Event] = {}   # running in this process; anything else marked "running" was cut off
KEEP = 5
NEW_PLACE = "data/docs"
AGREED = "agreed.json"


def _now() -> str:
    return datetime.now().isoformat(timespec="seconds")


def _sha(body: bytes) -> str:
    return hashlib.sha256(body).hexdigest()


def _get(ws: Path, job: str) -> dict:
    found = next((r for r in work_job.records(ws) if r["id"] == job), None)
    if not found:
        raise ValueError("その仕事は見つかりません")
    return found


def _put(f: Path, body: bytes) -> None:
    """Replace in one step, keeping the permissions, so that a reader never sees half a document."""
    tmp = f.with_name(f".{f.name}.work-job")
    try:
        tmp.write_bytes(body)
        if f.exists():
            tmp.chmod(f.stat().st_mode & 0o777)
        os.replace(tmp, f)
    finally:
        tmp.unlink(missing_ok=True)


# ---- running ----
def agreed(ws: Path) -> bool:
    return (work_job.home(ws) / AGREED).is_file()


MAX_RETRIES = 2


def _pending(rows):
    return sorted((r for r in rows if r["state"] == "queued" and not r.get("dismissed")), key=lambda r: r["at"])


def _owner(conf):
    return _sha((conf["url"] + "\0" + conf["token"]).encode())


def _launch(ws, conf, record, allowed):
    """Reserve the slot under GATE. Only finished drafts and no-op results release the next job."""
    cancel = threading.Event()
    job = record["id"]
    if not re.fullmatch(r"\d{8}-\d{6}-[0-9a-f]{8}", job):
        raise ValueError("その仕事は見つかりません")
    record.update(state="running", message="")
    work_job.save(ws, record)
    RUNS[job] = cancel

    def worker():
        advance = False
        try:
            if record["owner"] != _owner(conf) or not allowed(record["task"]):
                raise ValueError("アカウント、利用枠、タスクを確認してください")
            result = work_job.start(ws, record["goal"], conf, task=record["task"], may_edit=record["may_edit"],
                                    may_create=record["may_create"], reserved=record, stop=cancel)
            advance = result["state"] in ("done", "nothing")
        except Exception as ex:
            with work_job.GATE:
                saved = _get(ws, job)
                if saved["state"] == "running":
                    work_job.save(ws, {**saved, "state": "failed", "message": str(ex) if isinstance(ex, ValueError)
                                       else "実行できませんでした。接続と資料を確認してください"})
        finally:
            with work_job.GATE:
                RUNS.pop(job, None)
                pending = _pending(work_job.records(ws))
                if pending and not RUNS and advance and not cancel.is_set():
                    _launch(ws, conf, pending[0], allowed)

    try:
        threading.Thread(target=worker, daemon=True, name="work-job").start()
    except Exception:
        RUNS.pop(job)
        raise


def begin(ws: Path, conf: dict, *, goal: str, task: str, kind: str, agree: bool = False, instead: str = "",
          enqueue=False, allowed=lambda task: True) -> str:
    """Reserve the job once. Never restart a paused queue just because another request arrived."""
    if kind not in ("edit", "new"):
        raise ValueError("頼む種類を選んでください")
    goal = work_job.validate_goal(goal)
    with work_job.GATE:
        rows = work_job.records(ws)
        if RUNS and not enqueue:
            raise ValueError("いま1件を進めています。終わってから頼んでください")
        if any(r.get("task") == task and r.get("goal") == goal and r.get("may_edit") == (kind == "edit")
               and (r["id"] in RUNS or r["state"] == "queued") for r in rows):
            raise ValueError("同じ依頼がすでにあります")
        attempt = 0
        if instead:
            old = _get(ws, instead)
            if (old.get("task") != task or old.get("applied") or old.get("dismissed") or old["state"] == "queued"
                    or old.get("owner", _owner(conf)) != _owner(conf)
                    or old["id"] in RUNS or old.get("may_edit") != (kind == "edit")):
                raise ValueError("この仕事はやり直せません")
            attempt = old.get("attempt", 0) + 1
            if attempt > MAX_RETRIES:
                raise ValueError("やり直しの上限です")
        if not agreed(ws):
            if not agree:
                raise ValueError("はじめに、探す場所と送る内容を確かめてください")
            work_job._write(work_job.home(ws) / AGREED, '{"at": "%s"}\n' % _now())
        now = datetime.now()
        record = dict(id=work_job.new_id(now), at=now.isoformat(timespec="microseconds"), state="queued", task=task,
                      goal=goal, may_edit=kind == "edit", may_create=kind == "new", owner=_owner(conf),
                      attempt=attempt, previous=instead)
        if RUNS or (_pending(rows) and not instead):
            work_job.save(ws, record)
        else:
            _launch(ws, conf, record, allowed)
        if instead:
            dismiss(ws, instead)
        return record["id"]


def resume(ws, conf, job, task, allowed):
    with work_job.GATE:
        pending = _pending(work_job.records(ws))
        if RUNS or not pending or pending[0]["id"] != job or pending[0]["task"] != task:
            raise ValueError("先頭の仕事から再開してください")
        if not agreed(ws) or pending[0]["owner"] != _owner(conf):
            raise ValueError("依頼したアカウントで接続してください")
        _launch(ws, conf, pending[0], allowed)


def stop(ws: Path, job: str) -> None:
    with work_job.GATE:
        record = _get(ws, job)
        if job in RUNS:
            RUNS[job].set()
        if record["state"] in ("queued", "running"):
            work_job.save(ws, {**record, "state": "stopped", "message": "途中で止めました"})


def running(ws: Path) -> list[dict]:
    """For the panel on the right edge (work_now.py)."""
    with work_job.GATE:
        ids = [k for k, event in RUNS.items() if k and not event.is_set()]
        return [{"kind": "job", "id": r["id"], "task": r.get("task") or "", "title": r["goal"].split("\n")[0][:100], "stage": r.get("stage") or "find",
                 "started": datetime.fromisoformat(r["at"]).timestamp()} for r in (work_job.records(ws) if ids else []) if r["id"] in ids]


# ---- what the screen shows ----
def _draft(ws: Path, r: dict) -> str:
    f = work_job.home(ws) / r["id"] / "draft.md"
    return f.read_text(encoding="utf-8") if r.get("draft") and f.is_file() else ""


def _view(ws: Path, r: dict, desk: work_job.Desk) -> dict:
    out = {k: r.get(k) for k in ("id", "goal", "at", "state", "stage", "position", "head", "message", "missing", "cost_microusd")}
    if r["state"] == "running" and r["id"] not in RUNS:
        out.update(state="failed", message="DayShirube が終了したため、途中で止まりました")
    applied = r.get("applied") or {}
    out.update(targets=r.get("targets", []), inspections=r.get("inspections", []))
    out.update(retries_left=MAX_RETRIES - r.get("attempt", 0), progress=r.get("progress", []), kind="edit" if r.get("may_edit", True) else "new", sources=r.get("sources") or [], unusable=r.get("unusable") or [],
               changes=[{"path": k, "lines": v} for k, v in (r.get("changes") or {}).items()], draft=_draft(ws, r),
               applied=applied.get("at"), files=[*applied.get("files", {})], taken_back=r.get("taken_back"),
               moved=[] if applied or r["state"] != "done" else _moved(desk, r.get("seen") or {}))
    return out


def _moved(desk: work_job.Desk, seen: dict) -> list[str]:
    desk.seen = dict(seen)
    return desk.moved()


def status(ws: Path, task: str) -> dict:
    with work_job.GATE:
        all_jobs = [r for r in work_job.records(ws) if not r.get("dismissed")]
        pending = _pending(all_jobs)
        current = [r for r in all_jobs if r.get("task") == task and r["state"] != "queued"]
        recent = sorted(current, key=lambda r: r["at"], reverse=True)
        rows = [r for i, r in enumerate(recent) if i < KEEP or (r["state"] == "done" and not r.get("applied"))]
        rows += [dict(r, position=i, head=pending[0]["task"]) for i, r in enumerate(pending, 1) if r["task"] == task]
        desk = work_job.Desk(ws)
        return {"agreed": agreed(ws), "places": [work_job.PLACES[p] for p in desk.places], "busy": bool(RUNS), "jobs": [_view(ws, r, desk) for r in rows]}


# ---- the originals ----
def _new_file(ws: Path, draft: str, goal: str) -> str:
    """A free name in NEW_PLACE, made from the heading of the draft."""
    head = re.search(r"^#\s+(.+)$", draft, re.M)
    name = re.sub(r'[\\/:*?"<>|#\x00-\x1f]+', " ", head[1] if head else goal.split("\n")[0])
    name = re.sub(r"\s+", " ", name).strip(" .")[:60].strip(" .") or "文書"
    for n in range(1, 1000):
        path = f"{NEW_PLACE}/{name}{f' {n}' if n > 1 else ''}.md"
        if not (ws / path).exists():
            return path
    raise ValueError("同じ名前の文書が多すぎます")


def apply(ws: Path, job: str) -> dict:
    """Write the result into the originals: all of it, or nothing."""
    with work_job.GATE:
        r = _get(ws, job)
        if r["state"] != "done" or r.get("dismissed"):
            raise ValueError("検査に合格していない見本は反映できません")
        if r.get("applied"):
            raise ValueError("もう反映しています")
        desk, folder = work_job.Desk(ws), work_job.home(ws) / job
        moved = _moved(desk, r["versions"])
        if moved:
            raise ValueError("見本を作った後に、元の資料が変わりました。もう一度頼んでください: " + "、".join(moved))
        plan = [(name, desk._file(name).resolve(), (folder / "copies" / name).read_bytes()) for name in r["versions"]]
        before = {name: f.read_bytes() for name, f, _ in plan}
        for name, body in before.items():
            if _sha(body) != r["versions"][name]:
                raise ValueError("見本を作った後に、元の資料が変わりました。もう一度頼んでください: " + name)
            keep = folder / "before" / name
            keep.parent.mkdir(parents=True, exist_ok=True)
            keep.write_bytes(body)
        draft = _draft(ws, r)
        new = _new_file(ws, draft, r["goal"]) if draft else ""
        done = []
        try:
            for name, f, body in plan:
                _put(f, body)
                done.append((f, before[name]))
            if new:
                (ws / new).parent.mkdir(parents=True, exist_ok=True)
                with (ws / new).open("xb") as stream:
                    done.append((ws / new, None))
                    stream.write(draft.encode("utf-8"))
            files = {name: _sha(body) for name, _, body in plan} | ({new: _sha(draft.encode("utf-8"))} if new else {})
            r["applied"] = {"at": _now(), "files": files, "new": new}
            r.pop("taken_back", None)
            work_job.save(ws, r)
        except BaseException:
            for f, body in reversed(done):
                f.unlink(missing_ok=True) if body is None else _put(f, body)
            raise
        return r


def take_back(ws: Path, job: str) -> dict:
    """Return the originals to what they were, unless somebody has edited them since."""
    with work_job.GATE:
        r = _get(ws, job)
        applied = r.get("applied")
        if not applied:
            raise ValueError("反映していません")
        desk, folder = work_job.Desk(ws), work_job.home(ws) / job
        moved = _moved(desk, applied["files"])
        if moved:
            raise ValueError("反映した後に資料が書き換えられたので、戻せません: " + "、".join(moved))
        old = {name: (folder / "before" / name).read_bytes() for name in applied["files"] if name != applied["new"]}
        for name, body in old.items():
            _put(desk._file(name).resolve(), body)
        if applied["new"]:
            (ws / applied["new"]).unlink()      # the text stays in the folder of the job
        r.pop("applied")
        r["taken_back"] = _now()
        work_job.save(ws, r)
        return {**r, "files": [*applied["files"]]}


def dismiss(ws: Path, job: str) -> None:
    with work_job.GATE:
        if (job in RUNS and not RUNS[job].is_set()) or _get(ws, job)["state"] == "queued":
            raise ValueError("動いている間は片づけられません")
        work_job.save(ws, {**_get(ws, job), "dismissed": _now()})
