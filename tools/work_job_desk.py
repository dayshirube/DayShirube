"""Jobs handed over from a task on the screen: run in the background, stop, put the result into the originals, take it back.

work_job.py does the job and never writes an original. This file is the only place that does, and only after the person
presses the button. Before that it keeps the text as it was, so the change can be taken back while nobody has edited it since.
"""
from __future__ import annotations

import hashlib
import os
import queue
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


def begin(ws: Path, conf: dict, *, goal: str, task: str, kind: str, agree: bool = False, instead: str = "") -> str:
    """Start in the background. Returns the id as soon as the job is on record."""
    if kind not in ("edit", "new"):
        raise ValueError("頼む種類を選んでください")
    ready: queue.Queue = queue.Queue(1)
    stop = threading.Event()

    def began(record):
        with work_job.GATE:
            RUNS[record["id"]] = stop
        ready.put(record["id"])

    def work():
        mine = None
        try:
            mine = work_job.start(ws, goal, conf, task=task, may_edit=kind == "edit", may_create=kind == "new", began=began, stop=stop)["id"]
        except Exception as ex:      # after `began` the reason is already in the record
            if ready.empty():
                ready.put(ex)
        finally:
            with work_job.GATE:
                for key in [k for k, v in RUNS.items() if v is stop or k == mine]:
                    del RUNS[key]
    with work_job.GATE:
        if RUNS:
            raise ValueError("いま1件を進めています。終わってから頼んでください")
        if not agreed(ws):
            if not agree:
                raise ValueError("はじめに、探す場所と送る内容を確かめてください")
            work_job._write(work_job.home(ws) / AGREED, '{"at": "%s"}\n' % _now())
        threading.Thread(target=work, daemon=True, name="work-job").start()
        # `began` needs the same lock: hold the place until it is taken
        RUNS[""] = stop
    got = ready.get()
    with work_job.GATE:
        RUNS.pop("", None)
    if isinstance(got, Exception):
        raise got
    if instead:
        dismiss(ws, instead)
    return got


def stop(ws: Path, job: str) -> None:
    with work_job.GATE:
        if job in RUNS:
            RUNS.pop(job).set()
            work_job.save(ws, {**_get(ws, job), "state": "stopped", "message": "途中で止めました"})


def running(ws: Path) -> list[dict]:
    """For the panel on the right edge (work_now.py)."""
    with work_job.GATE:
        ids = [k for k in RUNS if k]
        return [{"kind": "job", "id": r["id"], "task": r.get("task") or "", "title": r["goal"].split("\n")[0][:100], "stage": r.get("stage") or "find",
                 "started": datetime.fromisoformat(r["at"]).timestamp()} for r in (work_job.records(ws) if ids else []) if r["id"] in ids]


# ---- what the screen shows ----
def _draft(ws: Path, r: dict) -> str:
    f = work_job.home(ws) / r["id"] / "draft.md"
    return f.read_text(encoding="utf-8") if r.get("draft") and f.is_file() else ""


def _view(ws: Path, r: dict, desk: work_job.Desk) -> dict:
    out = {k: r.get(k) for k in ("id", "goal", "at", "state", "stage", "message", "missing", "cost_microusd")}
    if r["state"] == "running" and r["id"] not in RUNS:
        out.update(state="failed", message="DayShirube が終了したため、途中で止まりました")
    applied = r.get("applied") or {}
    out.update(kind="edit" if r.get("may_edit", True) else "new", sources=r.get("sources") or [], unusable=r.get("unusable") or [],
               changes=[{"path": k, "lines": v} for k, v in (r.get("changes") or {}).items()], draft=_draft(ws, r),
               applied=applied.get("at"), files=[*applied.get("files", {})], taken_back=r.get("taken_back"),
               moved=[] if applied or r["state"] != "done" else _moved(desk, r.get("seen") or {}))
    return out


def _moved(desk: work_job.Desk, seen: dict) -> list[str]:
    desk.seen = dict(seen)
    return desk.moved()


def status(ws: Path, task: str) -> dict:
    with work_job.GATE:
        rows = [r for r in work_job.records(ws) if r.get("task") == task and not r.get("dismissed")][:KEEP]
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
        if job in RUNS:
            raise ValueError("動いている間は片づけられません")
        work_job.save(ws, {**_get(ws, job), "dismissed": _now()})
