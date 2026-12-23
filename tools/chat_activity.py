"""DayShirube が起動した AI を、同じワークスペースのチャットから照会する。"""
from datetime import datetime, timezone
import argparse
import json
import os
from pathlib import Path
from tempfile import NamedTemporaryFile
import time

FILENAME = "chat-activity.json"
KEEP_SECONDS = 24 * 60 * 60
KEEP_RUNS = 200
HEARTBEAT = 5
STALE_AFTER = 15


def phase(events):
    for event in reversed(events):
        if event.get("sub"):
            continue
        kind = event.get("k")
        if kind == "phase":
            return event["s"], event.get("name")
        if kind == "tool":
            return "tool", event.get("name")
        if kind in ("delta", "text"):
            return "write", None
        if kind in ("init", "handoff"):
            return "think", None
    return "start", None


def entry(jid, job, *, ended=None):
    proc = job.get("proc")
    state, tool = phase(job["events"])
    approvals = job.get("approvals")
    if approvals and approvals.pending:
        state = "approval"
    started = job["activity_started"]
    return {"job": jid, "session": job["session"], "native_session": job["native"],
            "agent": job["agent"], "model": job.get("activity_model"), "cwd": job["cwd"],
            "pid": proc.pid, "executable": job["activity_exe"],
            "started": started, "ended": ended if ended is not None else job.get("activity_ended"),
            "phase": state, "tool": tool}


def _load(path):
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        if data.get("schema") == 1:
            return data
    except (FileNotFoundError, UnicodeError, ValueError, AttributeError):
        pass
    return {"updated": None, "runs": []}


def _id(run):
    return run["job"], run["pid"], run["started"]


class Recorder:
    """サーバーの依頼処理ループからだけ書く。チャットの再起動をまたいで直近の稼働を残す。"""

    def __init__(self, directory):
        self.path = directory / FILENAME
        previous = _load(self.path)
        self.runs = {}
        self.updated = 0
        for old in previous["runs"]:
            if old["ended"] is None:
                # 強制終了などで最後まで観測できなかった会話。
                old = {**old, "ended": previous["updated"], "interrupted": True}
            self.runs[_id(old)] = old

    def publish(self, rows, titles, *, now=None):
        now = time.time() if now is None else now
        current = {**self.runs}
        for row in rows:
            key = _id(row)
            before = current.get(key, {})
            title = titles.get(row["session"]) or before.get("title") or ""
            title = " ".join(title.split())[:100]
            change = {"phase": row["phase"], "tool": row["tool"]}
            steps = before.get("steps") or [{"at": row["started"], "phase": "start", "tool": None}]
            if any(steps[-1][k] != v for k, v in change.items()):
                stamp = row["ended"] if row["ended"] is not None else now
                steps = [*steps[-39:], {"at": stamp, **change}]
            current[key] = {**row, "title": title, "steps": steps}
        running = [r for r in current.values() if r["ended"] is None]
        recent = [r for r in current.values() if r["ended"] is not None and r["ended"] >= now - KEEP_SECONDS]
        recent.sort(key=lambda r: r["ended"], reverse=True)
        current = {_id(r): r for r in [*running, *recent[:KEEP_RUNS]]}
        if current == self.runs and now - self.updated < HEARTBEAT:
            return
        tmp = None
        try:
            with NamedTemporaryFile(mode="w", encoding="utf-8", dir=self.path.parent, prefix=".chat-activity-", delete=False) as file:
                tmp = Path(file.name)
                # Encode the bounded snapshot once instead of streaming each JSON token through the file wrapper.
                snapshot = {"schema": 1, "updated": now, "runs": list(current.values())}
                file.write(json.dumps(snapshot, ensure_ascii=False))
            os.replace(tmp, self.path)
        finally:
            if tmp is not None:
                tmp.unlink(missing_ok=True)
        self.runs, self.updated = current, now


def _iso(stamp):
    return datetime.fromtimestamp(stamp, timezone.utc).isoformat(timespec="microseconds") if stamp is not None else None


def query(directory, *, at=None, own=None, now=None, limit=16):
    now = time.time() if now is None else now
    data = _load(directory / FILENAME)
    updated = data["updated"]
    live = updated is not None and now - updated <= STALE_AFTER
    stamp = now if at is None else at
    active, recent = [], []
    for run in sorted(data["runs"], key=lambda r: r["started"], reverse=True):
        ended = run["ended"]
        last = ended if ended is not None else updated
        if ended is not None and not run.get("interrupted"):
            observable = stamp < ended
        else:
            observable = (ended is None and live and at is None) or (last is not None and stamp <= last)
        active_at = run["started"] <= stamp and observable
        if at is not None and not active_at:
            continue
        row = {k: v for k, v in run.items() if k not in ("steps", "started", "ended", "phase", "tool")}
        step = next((s for s in reversed(run["steps"]) if s["at"] <= stamp), None)
        row.update(started=_iso(run["started"]), ended=_iso(ended), self=bool(own and own == run["job"]),
                   phase=step["phase"] if step else None, tool=step["tool"] if step else None,
                   observed_through=_iso(last))
        if active_at:
            active.append(row)
        elif last is not None and last >= now - KEEP_SECONDS:
            recent.append(row)
    recent.sort(key=lambda r: r["ended"] or r["observed_through"], reverse=True)
    status = "live" if live else "stale" if updated is not None else "unavailable"
    return {"status": status, "updated": _iso(updated), "at": _iso(stamp),
            "active": active, "recent": recent[:limit]}


def cli(directory, argv):
    parser = argparse.ArgumentParser(prog="tasks.py chat-activity")
    parser.add_argument("--at", metavar="ISO日時", help="指定した時点に稼働が記録された会話。時差を省くとPCの現地時刻")
    args = parser.parse_args(argv)
    at = None
    if args.at:
        try:
            at = datetime.fromisoformat(args.at.replace("Z", "+00:00")).timestamp()
        except (ValueError, OverflowError):
            parser.error("--at は ISO 日時で指定してください（例 2026-12-02T19:41:05+09:00）")
    print(json.dumps(query(directory, at=at, own=os.environ.get("DAYSHIRUBE_CHAT_JOB")), ensure_ascii=False, indent=2))
    return 0
