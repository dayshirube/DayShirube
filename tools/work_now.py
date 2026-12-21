"""What DayShirube is running now and what finished today, for the panel on the right edge (app/js/features/work-panel.js).

Conversations come from chat_activity.py. Scheduled AIs (bots.py) and the spare quota queue (spare_queue.py) run
outside the chat, so they are read from their own objects. Read only: stopping goes through /api/chat and /api/spare.
"""
from __future__ import annotations

import datetime as dt

import ai_history
import chat_activity

RECENT = 12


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


def snapshot(gen, now: float, *, manager=None, queue=None) -> dict:
    active, recent = chats(gen, now)
    did = ai_history.by_conversation(gen.parent, _midnight(now))
    for row in recent:
        row["did"] = did.get(row["session"])
    return {"at": now, "active": [*active, *bots(manager), *spare(queue)], "recent": recent}
