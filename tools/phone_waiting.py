"""What is waiting for the person: tell the phone, and list it on the phone's Today.

Every chat on this PC counts, wherever it was started. Two exceptions avoid repeats:
  - a request made with "Ask the PC's AI" (tools/phone_ai.py) already reports to the phone that sent it
  - someone working at this PC sees the reply there, so a finished chat is not sent, and an approval
    is sent only when it stays unanswered for a moment
A chat started from the phone always reports back. The lock screen never shows a title or any text.
"""
from __future__ import annotations

import hashlib
from pathlib import Path
import re
import sys
import threading
import time

import notify_presence
import webpush

AT_PC_GRACE = 20                 # seconds to answer an approval at the PC before the phone is told
UNREAD_SECONDS = 24 * 60 * 60    # older replies stay in the PC's notification list only
MAX_ITEMS = 30
SESSION = re.compile(r"[A-Za-z0-9_-]{1,100}")


def _send(ws: Path, job: dict, state: str) -> None:
    session = job.get("session") or ""
    try:
        webpush.chat(ws, "pc-chat-" + hashlib.sha256((session or str(id(job))).encode()).hexdigest()[:32], state,
                     session if SESSION.fullmatch(session) else "")
    except Exception:   # never print tokens, endpoints or chat data
        sys.stderr.write("[phone-waiting] Push delivery failed\n")


def _wanted(ws: Path, job: dict) -> bool:
    return not job.get("phone_watched") and webpush.any_subscribed(ws)


def approval(ws: Path, job: dict, *, sleep=time.sleep) -> threading.Thread | None:
    """An approval card has just appeared in this chat."""
    approvals = job.get("approvals")
    rid = approvals.latest_waiting() if approvals else None
    if not rid or not _wanted(ws, job):
        return None

    def run():
        if notify_presence.at_desk() and not job.get("from_phone"):
            sleep(AT_PC_GRACE)
        if approvals.is_waiting(rid):
            _send(ws, job, "approval")

    thread = threading.Thread(target=run, daemon=True)
    thread.start()
    return thread


def finished(ws: Path, job: dict, ok: bool) -> threading.Thread | None:
    """This chat has ended by itself. The caller leaves out chats the person stopped."""
    if not _wanted(ws, job) or (ok and notify_presence.at_desk() and not job.get("from_phone")):
        return None
    thread = threading.Thread(target=_send, args=(ws, job, "done" if ok else "failed"), daemon=True)
    thread.start()
    return thread


def items(rows: list[dict], running: set[str], now: float | None = None) -> list[dict]:
    """Notification history rows -> approvals first, then unread replies of chats that are not running."""
    now = now or time.time()
    kinds = {"chat-approval": "approval", "chat": "done", "chat-failed": "failed"}
    out, seen = [], set()
    for row in sorted(rows, key=lambda r: (r["kind"] != "chat-approval", -r["created"])):
        kind, session = kinds.get(row["kind"]), row["link"]
        if not kind or not session or session in seen:
            continue
        if kind != "approval" and (row["seen"] or session in running or now - row["created"] > UNREAD_SECONDS):
            continue
        seen.add(session)
        out.append({"kind": kind, "session": session, "title": row["title"], "at": int(row["created"])})
    return out[:MAX_ITEMS]
