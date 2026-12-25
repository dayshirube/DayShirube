"""PC-only, bounded operation metadata. Decision contents live only in the ledger."""
from __future__ import annotations

from contextlib import contextmanager
import hashlib
import json
import os
import re
import sqlite3
import stat
import sys
import time
import uuid

import decision_ledger as ledger

RETENTION = 30 * 86400
SEGMENT = "DAYSHIRUBE_HISTORY_SEGMENT"
_ERRORS = (OSError, sqlite3.Error, ValueError, TypeError)
_failed = set()


def _warn(root):
    _failed.add(root)
    print("AI history unavailable. Some operations may be missing.", file=sys.stderr)


@contextmanager
def _db(root):
    path = root / ".bridge" / "ai_history.sqlite3"
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    fd = os.open(path, os.O_RDWR | os.O_CREAT | getattr(os, "O_NOFOLLOW", 0), 0o600)
    try:
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1 or path.is_symlink():
            raise ValueError("Invalid history file")
        if hasattr(os, "fchmod"):
            os.fchmod(fd, 0o600)
    finally:
        os.close(fd)
    db = sqlite3.connect(path, timeout=2)
    try:
        with db:
            db.execute("PRAGMA secure_delete=ON")
            db.execute("CREATE TABLE IF NOT EXISTS turns (segment TEXT PRIMARY KEY, at REAL, context TEXT)")
            db.execute("CREATE TABLE IF NOT EXISTS events (id TEXT PRIMARY KEY, at REAL, body TEXT)")
            db.execute("CREATE TABLE IF NOT EXISTS effect_requests (id TEXT PRIMARY KEY, at REAL, body TEXT)")
            db.execute("""CREATE TABLE IF NOT EXISTS effect_daily (
                day INTEGER, skill_key TEXT, name TEXT, agent TEXT, area TEXT, workspace INTEGER,
                total INTEGER, rated INTEGER, rework INTEGER, PRIMARY KEY(day,skill_key,agent,area))""")
            db.execute("CREATE TABLE IF NOT EXISTS effect_settings (key TEXT PRIMARY KEY, at REAL)")
            db.execute("CREATE TABLE IF NOT EXISTS effect_gaps (start REAL, ending REAL)")
            db.execute("CREATE TABLE IF NOT EXISTS skill_seen (key TEXT PRIMARY KEY, at REAL, version TEXT)")
            db.execute("CREATE TABLE IF NOT EXISTS skill_detected (at REAL, body TEXT)")
            yield db
    finally:
        db.close()


def purge(root):
    try:
        if (root / ".bridge" / "ai_history.sqlite3").exists():
            import skill_trends
            now = time.time()
            cutoff = now - RETENTION
            with _db(root) as db:
                db.execute("DELETE FROM skill_seen WHERE at <= ?", (cutoff,))
                db.execute("DELETE FROM skill_detected WHERE at <= ?", (cutoff,))
                db.execute("DELETE FROM events WHERE at <= ?", (cutoff,))
                db.execute("DELETE FROM effect_gaps WHERE ending <= ?", (cutoff,))
                skill_trends.archive(db, cutoff, now)
                db.execute("DELETE FROM effect_requests WHERE at <= ?", (cutoff,))
                db.execute("DELETE FROM turns WHERE at <= ?", (cutoff,))
    except _ERRORS:
        _warn(root)


def maintain(root):
    while True:
        purge(root)
        time.sleep(86400)


def _digest(token, text):
    return hashlib.sha256((token + "\0" + text).encode()).hexdigest()


def no_record(message):
    return bool(re.search(
        r"(?:記録|保存)しないで|(?:履歴|ログ)に(?:は)?残さないで|(?:do not|don't) (?:log|record|save) this", message, re.I))


class Turn:
    """One agent's part of a request. Handoffs keep the first message reference."""

    def __init__(self, root, job, env, jid, agent, message, session, thread, previous=None, *, segment=None):
        self.root = root
        self.token = segment or uuid.uuid4().hex
        self.disabled = previous.disabled if previous else no_record(message)
        self.context = {"request": jid, "segment": self.token, "agent": agent}
        if previous:
            self.context.update({k: previous.context[k] for k in ("ref", "origin", "source_native") if k in previous.context})
        elif not self.disabled:
            self.context.update(ref=_digest(self.token, message), origin=self.token)
        job["history_turn"] = self
        env[SEGMENT] = "off" if self.disabled else self.token
        self.bind(thread, session)

    def bind(self, thread, native):
        if self.disabled:
            return
        if thread:
            self.context["thread"] = thread
        if native and "native" not in self.context:
            self.context["native"] = native
            if self.context.get("origin") == self.token:
                self.context["source_native"] = native
        try:
            with _db(self.root) as db:
                db.execute("INSERT OR REPLACE INTO turns VALUES(?,?,?)",
                           (self.token, time.time(), json.dumps(self.context)))
        except _ERRORS:
            _warn(self.root)

    def approval(self, rid, state, **fields):
        if not self.disabled:
            record(self.root, "approval", rid, state, context=self.context, **fields)


def context_for(root):
    token = os.environ.get(SEGMENT)
    if token == "off":
        return None
    if token:
        try:
            with _db(root) as db:
                row = db.execute("SELECT context FROM turns WHERE segment=? AND at>?",
                                 (token, time.time() - RETENTION)).fetchone()
            if row:
                return json.loads(row[0])
        except _ERRORS:
            _warn(root)
    return {}


def record(root, kind, op, state, *, context=None, target="", via="", scope="", prior="", effects=()):
    ctx = context_for(root) if context is None else context
    if ctx is None:
        return
    if target and not re.fullmatch(r"[\w.-]{1,96}", str(target)):
        target = ""
    event = {**ctx, "kind": kind, "op": op, "state": state, "target": target, "via": via,
             "scope": scope, "prior": prior, "effects": list(effects)}
    event.pop("ref", None)
    event.pop("origin", None)
    try:
        with _db(root) as db:
            db.execute("INSERT OR IGNORE INTO events VALUES(?,?,?)",
                       (op + (":start" if state == "pending" else ":end"), time.time(), json.dumps(event)))
    except _ERRORS:
        _warn(root)


@contextmanager
def operation(root, kind, target="", context=None):
    op = uuid.uuid4().hex
    record(root, kind, op, "pending", target=target, context=context)
    result = {"op": op, "target": target}
    try:
        yield result
    except Exception:
        record(root, kind, op, "failed", target=target, context=context)
        raise
    else:
        record(root, kind, op, "success", target=result["target"], context=context)


def _version(row):
    return _digest("decision", json.dumps(row, sort_keys=True, default=str))


def snapshot(root, live=()):
    rows = ledger.load(root / "data")
    gone = ledger.replaced_by(rows)
    decisions = [{**r, "date": str(r.get("date") or ""), "dropped": str(r.get("dropped") or ""),
                  "version": _version(r), "replaced": gone.get(r["id"]),
                  "active": not r.get("dropped") and r["id"] not in gone} for r in rows]
    for decision in decisions:
        if "history" in decision:
            decision["history"] = {k: v for k, v in decision["history"].items()
                                   if k in ("at", "agent", "op", "request", "thread", "segment")}
    events = []
    cutoff = time.time() - RETENTION
    try:
        with _db(root) as db:
            for at, body in db.execute("SELECT at,body FROM events WHERE at>? ORDER BY rowid", (cutoff,)):
                event = json.loads(body)
                event["at"] = at
                events.append(event)
    except _ERRORS:
        _warn(root)
    completed = {e["op"] for e in events if e["state"] != "pending"}
    recovered = {}
    for row in decisions:
        origin = row.get("history") or {}
        if origin.get("op"):
            recovered[origin["op"]] = row["id"]
    for event in events:
        if event["state"] != "pending":
            continue
        if event["op"] in completed:
            event["state"] = "started"
        elif event["op"] in recovered:
            event.update(state="success", target=recovered[event["op"]])
        elif event.get("request") not in live:
            event["state"] = "unknown"
    return {"decisions": decisions, "events": events, "warning": root in _failed}


def by_conversation(root, since):
    """thread -> what its AI did since then: tasks it logged work to, decisions it recorded, approvals it was given.
    "last" is the task it logged to most recently (absent without a log)."""
    if not (root / ".bridge" / "ai_history.sqlite3").exists():
        return {}
    try:
        with _db(root) as db:
            rows = db.execute("SELECT body FROM events WHERE at >= ? ORDER BY at", (since,)).fetchall()
    except _ERRORS:
        return {}
    out = {}
    for (body,) in rows:
        e = json.loads(body)
        found = out.setdefault(e.get("thread") or "", {"tasks": [], "decisions": 0, "allowed": 0})
        if (e["kind"], e["state"]) == ("worklog", "success"):
            found["last"] = e["target"]
            if e["target"] not in found["tasks"]:
                found["tasks"].append(e["target"])
        elif (e["kind"], e["state"]) == ("decision", "success"):
            found["decisions"] += 1
        elif (e["kind"], e["state"]) == ("approval", "allowed"):
            found["allowed"] += 1
    out.pop("", None)
    return {k: v for k, v in out.items() if any(v.values())}


def change(root, req):
    """Caller holds worklog_lock. Never apply a stale drawer action."""
    data = root / "data"
    row = next((r for r in ledger.active(ledger.load(data)) if r["id"] == req.get("id")), None)
    if not row or _version(row) != req.get("version"):
        raise ValueError("決定が変わりました。一覧を更新してください")
    ctx = {"agent": "PC", "request": uuid.uuid4().hex}
    if req["action"] == "history-drop":
        ledger.drop(data, row["id"], context=ctx)
    elif req["action"] == "history-replace":
        text = " ".join(str(req.get("text") or "").split())
        if not text or any(" ".join(r["text"].split()) == text for r in ledger.active(ledger.load(data), row["project"])):
            raise ValueError("現在の決定と異なる文を入力してください")
        ledger.add(data, text, project=row["project"], task=row.get("task", ""), why=req.get("why", ""),
                   replaces=[row["id"]], context=ctx)
    else:
        raise ValueError("Unknown history action")


def source(data, did, parts):
    row = next((r for r in ledger.load(data) if r["id"] == did), {})
    return source_for_context(row.get("history") or {}, parts)


def source_for_context(ctx, parts, *, reply=False):
    if not ctx.get("thread") or not ctx.get("ref"):
        return {}
    matches = [(messages, i) for seg, _, messages in parts(ctx["thread"]) if seg["native"] == ctx.get("source_native")
               for i, m in enumerate(messages) if m["role"] == "user" and _digest(ctx["origin"], m.get("text", "")) == ctx["ref"]]
    if len(matches) != 1:
        return {"thread": ctx["thread"], "text": None}
    messages, index = matches[0]
    result = {"thread": ctx["thread"], "text": messages[index]["text"]}
    if reply:
        for message in messages[index+1:]:
            if message["role"] == "user":
                break
            if message["role"] in ("ai", "assistant") and message.get("text"):
                result["reply"] = message["text"]
    return result
