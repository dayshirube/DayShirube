"""What DayShirube is running now and what finished today, for the panel on the right edge (app/js/features/work-panel.js).

Conversations come from chat_activity.py. Scheduled AIs (bots.py) and the spare quota queue (spare_queue.py) run
outside the chat, so they are read from their own objects. Work handed over from a task (work_job_desk.py) is passed in
as `jobs`. Read only: stopping goes through /api/chat, /api/bots, /api/spare and /api/work-job.
"""
from __future__ import annotations

import datetime as dt
import json

import ai_history
import chat_activity

RECENT = 12
LINK_DAYS = 7
_LINKS: dict = {}   # one entry: (files as they were read, the answer)


def _epoch(value) -> float | None:
    try:
        return dt.datetime.fromisoformat(value).timestamp() if value else None
    except (TypeError, ValueError):
        return None


def _midnight(now: float) -> float:
    return dt.datetime.fromtimestamp(now).replace(hour=0, minute=0, second=0, microsecond=0).timestamp()


def _chat(run: dict) -> dict:
    started, ended = _epoch(run["started"]), _epoch(run["ended"])
    return {"kind": "chat", "id": run["job"], "session": run.get("session") or "", "title": run.get("title") or "",
            "agent": run["agent"], "phase": run["phase"], "tool": run["tool"], "started": started,
            "ended": ended, "interrupted": bool(run.get("interrupted"))}


def chats(gen, now: float) -> tuple[list[dict], list[dict]]:
    """Running conversations, and those that ended today: one row per conversation, its latest run."""
    data = chat_activity.query(gen, now=now, limit=None)
    active = [_chat(r) for r in data["active"]]
    midnight = _midnight(now)
    seen = {r["session"] for r in active if r["session"]}
    recent = []
    for run in map(_chat, data["recent"]):
        key = run["session"] or run["id"]
        if (run["ended"] or 0) < midnight or key in seen:
            continue
        seen.add(key)
        recent.append(run)
    return active, recent[:RECENT]


def bots(manager) -> list[dict]:
    """Scheduled AIs at work. Replies in their own chat are left out: the person is looking at them."""
    running = [key for key in list(manager.running) if not key.startswith("chat:")] if manager else []
    if not running:
        return []
    names = {b["id"]: b.get("name") or b["id"] for b in manager.list()}
    began = {r["bot"]: _epoch(r.get("at")) for r in manager.inbox() if r.get("state") == "running" and r.get("bot")}
    return [{"kind": "bot", "id": key, "title": names.get(key, key), "started": began.get(key)} for key in running]


def spare(queue) -> list[dict]:
    if not queue or not queue.running():
        return []
    return [{"kind": "spare", "id": str(r["id"]), "title": " ".join(str(r["message"]).split())[:100],
             "agent": r["ran_by"], "started": r["started"]} for r in queue.running_items()]


def snapshot(gen, now: float, *, manager=None, queue=None, jobs=()) -> dict:
    active, recent = chats(gen, now)
    did = ai_history.by_conversation(gen.parent, _midnight(now))
    for row in recent:
        row["did"] = did.get(row["session"])
    return {"at": now, "active": [*active, *bots(manager), *spare(queue), *jobs], "recent": recent}


def _stamp(path):
    try:
        info = path.stat()
        return info.st_mtime_ns, info.st_size
    except OSError:
        return None


def links(gen, data, now: float) -> dict:
    """session -> the task its AI logged work to last, for the cards on the board. Conversations without a log are left out.

    The board asks every few seconds, so the files are read again only after they change."""
    root, since = gen.parent, _midnight(now) - LINK_DAYS * 86400
    history, sessions = gen / "ai_history.sqlite3", data / "chat_sessions.json"
    key = (str(root), since, _stamp(history), _stamp(gen / "ai_history.sqlite3-wal"), _stamp(sessions))
    if _LINKS.get("key") == key:
        return _LINKS["value"]
    try:
        titles = {s["id"]: s.get("custom_title") or s.get("title") or "" for s in json.loads(sessions.read_text(encoding="utf-8"))}
    except (OSError, ValueError, TypeError, KeyError):
        titles = {}
    value = {sid: {"task": did["last"], "title": titles.get(sid, "")}
             for sid, did in ai_history.by_conversation(root, since).items() if did.get("last")}
    _LINKS.update(key=key, value=value)
    return value
