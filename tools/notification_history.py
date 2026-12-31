"""このワークスペースの通知履歴。複数のタブや通知元からの更新を SQLite で直列化する。"""
from contextlib import closing
from itertools import chain
import hashlib
import json
import sqlite3
import time
from pathlib import Path

HISTORY_LIMIT = 100
HISTORY_SECONDS = 30 * 24 * 60 * 60
ALLOWANCE_SECONDS = 180 * 24 * 60 * 60
# One row per conversation and one deadline row per task: a newer event replaces the older ones in the list.
GROUP_KEY = """CASE
    WHEN link = '' THEN id
    WHEN kind IN ('chat', 'chat-failed') THEN 'chat:' || link
    WHEN kind IN ('due-soon', 'due', 'overdue') THEN 'due:' || link
    ELSE id END"""
LATEST = f"seq IN (SELECT MAX(seq) FROM notifications GROUP BY {GROUP_KEY})"


def _connect(folder: Path):
    folder.mkdir(parents=True, exist_ok=True)
    db = sqlite3.connect(folder / "notifications.sqlite3")
    db.row_factory = sqlite3.Row
    db.execute("""CREATE TABLE IF NOT EXISTS notifications (
        seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE,
        kind TEXT NOT NULL, title TEXT NOT NULL, link TEXT NOT NULL,
        created REAL NOT NULL, seen INTEGER NOT NULL DEFAULT 0
    )""")
    db.execute("CREATE INDEX IF NOT EXISTS notifications_created ON notifications(created)")
    db.execute(f"CREATE INDEX IF NOT EXISTS notifications_group ON notifications({GROUP_KEY})")
    return db


def event_id(*parts: str) -> str:
    return json.dumps(parts, ensure_ascii=False, separators=(",", ":"))


def meeting(day: str, start: str, title: str) -> tuple:
    return (event_id("meeting", day, start, title), "meeting", f"{start} {title}", day)


def _insert(db, items):
    db.executemany(
        "INSERT OR IGNORE INTO notifications(id, kind, title, link, created) VALUES (?, ?, ?, ?, ?)",
        ((*item, time.time()) for item in items),
    )
    db.execute("DELETE FROM notifications WHERE created < ?", (time.time() - HISTORY_SECONDS,))



def record(folder: Path, items) -> None:
    with closing(_connect(folder)) as db, db:
        _insert(db, items)


def _warn_allowance(db, provider, bucket, account, label, at, remaining, reset, since, previous):
    """Use the dashboard's sample and a stable window key, even if reset drifts."""
    from allowance_overview import _window, forecast

    now = time.time()
    spec = _window(provider, bucket)
    if not spec or not 0 <= now - at <= 600 or reset <= now:
        return
    _, period, scale = spec
    left = round(remaining * scale, 1)
    if not 0 < left <= 100:
        return
    changes = db.execute("""SELECT observed,remaining FROM ai_allowance_log
        WHERE provider=? AND bucket=? AND account=? AND observed BETWEEN ? AND ?
        ORDER BY observed DESC LIMIT 24""", (provider, bucket, account, now-86400, at))
    points = [[ts, round(v*scale, 1)] for ts, v in changes if 0 <= v*scale <= 100]
    estimate = forecast(points[::-1], at, left, reset, since, now)
    empty = None
    if estimate:
        eta = at + left * (at-estimate["start"]) / (estimate["initial"]-left)
        if now < eta < reset:
            empty = eta
    if not (empty and empty-now <= 3600) and not (
            left <= 10 and previous > remaining and not estimate):
        return
    kind = "ai-depletion"
    key = hashlib.sha256(event_id(provider, bucket, account, str(float(since))).encode()).hexdigest()
    _insert(db, [(event_id(kind, key), kind, label, json.dumps([period, left, empty, reset]))])


def record_allowance(folder: Path, provider: str, label: str, identity: str, readings: dict, *, resets=None) -> None:
    """Keep the last valid reading, log each change, and publish increases in the same transaction."""
    if not readings:
        return
    with closing(_connect(folder)) as db, db:
        db.execute("""CREATE TABLE IF NOT EXISTS ai_allowance (
            provider TEXT NOT NULL, bucket TEXT NOT NULL, account TEXT NOT NULL,
            observed REAL NOT NULL, remaining REAL NOT NULL, PRIMARY KEY (provider, bucket)
        )""")
        # The last row before an increase is the allowance left unused at a reset.
        db.execute("""CREATE TABLE IF NOT EXISTS ai_allowance_log (
            provider TEXT NOT NULL, bucket TEXT NOT NULL, account TEXT NOT NULL,
            observed REAL NOT NULL, remaining REAL NOT NULL,
            PRIMARY KEY (provider, bucket, account, observed)
        )""")
        db.execute("BEGIN IMMEDIATE")
        db.execute("""CREATE TABLE IF NOT EXISTS ai_allowance_window (
            provider TEXT NOT NULL, bucket TEXT NOT NULL, account TEXT NOT NULL,
            observed REAL NOT NULL, reset REAL NOT NULL, since REAL NOT NULL,
            PRIMARY KEY (provider, bucket))""")
        db.execute("""CREATE TABLE IF NOT EXISTS ai_reset_sample (
            provider TEXT, bucket TEXT, account TEXT, reset REAL, observed REAL, remaining REAL,
            PRIMARY KEY(provider,bucket,account,reset))""")
        db.execute("DELETE FROM ai_reset_sample WHERE reset < ?", (time.time()-14*86400,))
        increases = []
        for bucket, (observed, remaining) in readings.items():
            previous = db.execute("SELECT account, observed, remaining FROM ai_allowance WHERE provider = ? AND bucket = ?",
                                  (provider, bucket)).fetchone()
            if previous and (observed < previous["observed"] or
                             (observed == previous["observed"] and
                              (identity != previous["account"] or remaining != previous["remaining"]))):
                continue
            if previous and previous["account"] != identity:
                db.execute("DELETE FROM ai_allowance_window WHERE provider=? AND bucket=?", (provider, bucket))
            same = False
            reset = (resets or {}).get(bucket)
            if type(reset) in (int, float) and 0 < reset < observed + 370 * 86400:
                old = db.execute("SELECT * FROM ai_allowance_window WHERE provider=? AND bucket=?",
                                 (provider, bucket)).fetchone()
                if old and old["observed"] == observed:
                    continue
                # Retain only a measured percentage close to a confirmed window change.
                if (old and previous and old["account"] == previous["account"] == identity
                        and old["observed"] == previous["observed"]
                        and 0 < old["reset"] - old["observed"] <= 3600
                        and old["reset"] <= observed < reset and reset > old["reset"] + 60):
                    db.execute("INSERT OR IGNORE INTO ai_reset_sample VALUES (?,?,?,?,?,?)",
                               (provider, bucket, identity, old["reset"], old["observed"], previous["remaining"]))
                # Some providers round the reset time differently on each poll.
                same = (old and old["account"] == identity and abs(old["reset"] - reset) <= 60
                        and previous and previous["account"] == identity and old["reset"] > observed)
                # A balance-only writer may have logged this value just before
                # the first confirmed window. Anchor it at the confirmation too.
                if not same:
                    db.execute("INSERT OR IGNORE INTO ai_allowance_log VALUES (?, ?, ?, ?, ?)",
                               (provider, bucket, identity, observed, remaining))
                db.execute("INSERT OR REPLACE INTO ai_allowance_window VALUES (?,?,?,?,?,?)",
                           (provider, bucket, identity, observed, reset, old["since"] if same else observed))
            if previous and observed == previous["observed"]:
                continue
            if (bucket != "included_fraction" and previous and identity == previous["account"]
                    and remaining > previous["remaining"]):
                increases.append(observed)
            db.execute("INSERT OR REPLACE INTO ai_allowance VALUES (?, ?, ?, ?, ?)",
                       (provider, bucket, identity, observed, remaining))
            logged = db.execute("""SELECT remaining FROM ai_allowance_log
                WHERE provider = ? AND bucket = ? AND account = ? ORDER BY observed DESC LIMIT 1""",
                                (provider, bucket, identity)).fetchone()
            if not logged or logged["remaining"] != remaining:
                db.execute("INSERT OR IGNORE INTO ai_allowance_log VALUES (?, ?, ?, ?, ?)",
                           (provider, bucket, identity, observed, remaining))
            if same:
                _warn_allowance(db, provider, bucket, identity, label, observed, remaining,
                                reset, old["since"], previous["remaining"])
        db.execute("DELETE FROM ai_allowance_log WHERE observed < ?", (time.time() - ALLOWANCE_SECONDS,))
        if increases:
            kind = "ai-allowance"
            _insert(db, [(event_id(kind, provider, str(max(increases))), kind, label, provider)])


def status(folder: Path, items=(), read_ids=(), read_through=None, *, approvals=(), read_sessions=()) -> dict:
    approvals = tuple(approvals)
    approval_ids = tuple(item[0] for item in approvals)
    # 許可待ちの既読はタブ間で共有し、回答済みや再起動前のものは一覧・件数から外す。
    visible = "kind != 'chat-approval'"
    order = "seq DESC"
    if approval_ids:
        visible += " OR id IN (" + ", ".join("?" for _ in approval_ids) + ")"
        order = "(kind = 'chat-approval') DESC, " + order
    visible = f"({visible}) AND {LATEST}"
    with closing(_connect(folder)) as db, db:
        _insert(db, chain(items, approvals))
        db.executemany("UPDATE notifications SET seen = 1 WHERE id = ?", ((item,) for item in read_ids))
        db.executemany("UPDATE notifications SET seen = 1 WHERE NOT seen AND link = ? AND kind IN ('chat', 'chat-failed')",
                       ((session,) for session in read_sessions))
        if read_through is not None:
            db.execute("UPDATE notifications SET seen = 1 WHERE NOT seen AND seq <= ?", (read_through,))
        rows = [dict(row) for row in db.execute(
            # Replies have their own limit, so a busy day of chats never pushes deadlines out of the list.
            f"""SELECT id, kind, title, link, created, seen, seq, unread FROM (
                    SELECT *, ROW_NUMBER() OVER (PARTITION BY kind = 'chat' ORDER BY {order}) AS place,
                           COUNT(CASE WHEN NOT seen THEN 1 END) OVER () AS unread
                    FROM notifications WHERE {visible})
                WHERE place <= ? ORDER BY {order}""",
            (*approval_ids, HISTORY_LIMIT),
        )]
        unread = rows[0]["unread"] if rows else 0
        through = max((row["seq"] for row in rows), default=0)
    for row in rows:
        del row["unread"]
        if row["kind"] == "due-soon":
            # 期限を変更したあとも、通知時の期限を表示する。
            row["due"] = json.loads(row["id"])[2]
    return {"items": rows, "unread": unread, "through": through}
