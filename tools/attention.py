"""How long the person spends on each chat turn, and how often it calls them back. Record only.

  python3 tools/tasks.py attention                 whether it is on, and a summary
  python3 tools/tasks.py attention on | off        start or stop in this workspace
  python3 tools/tasks.py attention recent [n]      the last turns, to compare with a stopwatch
  python3 tools/tasks.py attention clear --yes     delete everything recorded

On in the sample workspace of DayShirube Dev, off elsewhere until someone turns it on. It never changes which AI is used.
The screen (app/js/features/chat-attention.js) reports seconds in front with recent activity. This joins them with the
AI runs in chat-activity.json. One run is one turn.

Kept in .bridge/attention.sqlite3 on this PC for 90 days, one row per turn: ids, agent, model, times of the run, seconds
and counts. A second table has the stretches of the day with some chat in use, without saying which chat, to see how long the
person was left alone. A third, written by tools/turn_work.py, has the kind of work and how the AI was chosen. No text, titles, keys or times of single actions. Never sent anywhere, and not part of usage statistics.
"""
from __future__ import annotations

from contextlib import closing
import json
from pathlib import Path
import sqlite3
import time
import zlib

import chat_activity

CAPS = (30, 60, 120)     # Seconds counted after the last action. 60 is the rule; the others let us review it.
RULE = CAPS.index(60)
AWAY = 120               # A shorter absence is not a call-back. Also counted from 60 and 300 seconds for review.
KEEP_DAYS = 90
ASK_EVERY = 3            # Ask about work outside the screen for one eligible turn in three
ASK_AWAY = 60
ASK_WINDOW = 600
OUTSIDE = (0, 60, 300, 600)
READ, COMPOSE = [f"read_{c}" for c in CAPS], [f"compose_{c}" for c in CAPS]

SCHEMA = f"""
CREATE TABLE IF NOT EXISTS turns (
    job TEXT PRIMARY KEY, chat TEXT NOT NULL, agent TEXT, model TEXT, started REAL NOT NULL, ended REAL,
    {", ".join(f"{c} REAL NOT NULL DEFAULT 0" for c in READ + COMPOSE)},
    call_backs INTEGER NOT NULL DEFAULT 0, back_60 INTEGER NOT NULL DEFAULT 0, back_300 INTEGER NOT NULL DEFAULT 0,
    near_returns INTEGER NOT NULL DEFAULT 0, voice INTEGER NOT NULL DEFAULT 0, asked INTEGER NOT NULL DEFAULT 0, outside INTEGER,
    closed INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS turns_chat ON turns (chat, started);
CREATE TABLE IF NOT EXISTS chats (
    chat TEXT PRIMARY KEY, seen_until REAL NOT NULL, voice INTEGER NOT NULL DEFAULT 0,
    {", ".join(f"{c} REAL NOT NULL DEFAULT 0" for c in COMPOSE)});
CREATE TABLE IF NOT EXISTS work (
    job TEXT PRIMARY KEY, chat TEXT, started REAL NOT NULL, first INTEGER NOT NULL DEFAULT 0, chosen_by TEXT NOT NULL, chance REAL,
    depth TEXT, effort TEXT, role TEXT, role_p REAL, kind TEXT, kind_p REAL, pressed INTEGER NOT NULL DEFAULT 0, judge INTEGER);
CREATE TABLE IF NOT EXISTS busy (since REAL PRIMARY KEY, until REAL NOT NULL);
CREATE TABLE IF NOT EXISTS person (one INTEGER PRIMARY KEY CHECK (one = 1), since REAL NOT NULL, left_at REAL, away REAL);
"""


def _switch(ws: Path) -> Path:
    return Path(ws) / ".bridge" / "attention.json"


def enabled(ws: Path) -> bool:
    try:
        return json.loads(_switch(ws).read_text(encoding="utf-8")).get("on") is True
    except (OSError, ValueError, AttributeError):
        return (Path(ws).resolve().parent / ".dayshirube-dev").is_file()   # tools/dev_app.py marks the sample data


def _open(ws: Path):
    path = Path(ws) / ".bridge" / "attention.sqlite3"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.touch(mode=0o600)   # only this user reads it
    db = sqlite3.connect(path, timeout=5, isolation_level=None)
    db.row_factory = sqlite3.Row
    try:
        db.executescript(SCHEMA)
        if not _has_closed(db):
            db.execute("BEGIN IMMEDIATE")
            # Another connection may have migrated while this one waited for the lock.
            if not _has_closed(db):
                db.execute("ALTER TABLE turns ADD COLUMN closed INTEGER NOT NULL DEFAULT 0")
            db.commit()
    except BaseException:
        db.close()
        raise
    return db


def _has_closed(db) -> bool:
    return any(column["name"] == "closed" for column in db.execute("PRAGMA table_info(turns)"))


def _number(value, limit: float) -> float:
    if type(value) not in (int, float) or not 0 <= value <= limit:
        raise ValueError("Invalid measurement")
    return float(value)


def _parse(req: dict) -> dict:
    chat = req.get("chat")
    if chat is not None and (not isinstance(chat, str) or not 0 < len(chat) <= 200):
        raise ValueError("Invalid chat")
    out = {"chat": chat, **{k: req.get(k) is True for k in ("left", "engaged", "voice")}}
    for key in ("start_ago", "op_ago") if "wrote" not in req else ():
        out[key] = _number(req.get(key), 86400)
    for key in ("read", "compose") if "wrote" not in req else ("wrote",):
        values = req.get(key)
        if not isinstance(values, list) or len(values) != len(CAPS):
            raise ValueError("Invalid measurement")
        out[key] = [_number(v, 86400) for v in values]
    return out


def _needs(run: dict):
    """When this run started to wait for the person: an approval, or the end of the run."""
    steps = run.get("steps") or []
    yield from (s["at"] for before, s in zip([None, *steps], steps)
                if s.get("phase") == "approval" and (before or {}).get("phase") != "approval")
    if run.get("ended") is not None:
        yield run["ended"]


def _sync(db, runs: list[dict], since: float) -> bool:
    """Make one turn per run. The seconds spent writing belong to the run they started."""
    sent = False
    for run in sorted(runs, key=lambda r: r["started"]):
        if not run.get("session") or run["started"] < since:
            continue
        chat = run["session"]
        # A hand-over to another AI continues the same job, so it stays one turn.
        new = db.execute("INSERT OR IGNORE INTO turns (job, chat, agent, model, started) VALUES (?, ?, ?, ?, ?)",
                         (run["job"], chat, run.get("agent"), run.get("model"), run["started"])).rowcount
        # The full model name comes a few seconds after the start. After a hand-over the turn keeps the AI it began with.
        db.execute("UPDATE turns SET ended = ?, model = CASE WHEN agent IS ? THEN COALESCE(?, model) ELSE model END WHERE job = ?",
                   (run.get("ended"), run.get("agent"), run.get("model"), run["job"]))
        wrote = db.execute("SELECT * FROM chats WHERE chat = ?", (chat,)).fetchone() if new else None
        if wrote and (wrote[COMPOSE[-1]] or wrote["voice"]):
            sent = True
            db.execute(f"UPDATE turns SET voice = ?, {', '.join(f'{c} = ?' for c in COMPOSE)} WHERE job = ?",
                       (wrote["voice"], *(wrote[c] for c in COMPOSE), run["job"]))
            db.execute(f"UPDATE chats SET voice = 0, {', '.join(f'{c} = 0' for c in COMPOSE)} WHERE chat = ?", (chat,))
    return sent


def _busy(db, since: float, until: float) -> None:
    """Join what overlaps or follows within a minute, so that only longer breaks remain."""
    near = CAPS[RULE]
    old = db.execute("SELECT MIN(since), MAX(until) FROM busy WHERE since <= ? AND until >= ?", (until + near, since - near)).fetchone()
    if old[0] is not None:
        db.execute("DELETE FROM busy WHERE since <= ? AND until >= ?", (until + near, since - near))
        since, until = min(since, old[0]), max(until, old[1])
    db.execute("INSERT INTO busy (since, until) VALUES (?, ?)", (since, until))


def report(ws: Path, req: dict, *, now: float | None = None) -> dict:
    """One message from the screen: seconds since the last one, all for the same chat (None: another screen)."""
    if not enabled(ws):
        return {"enabled": False}
    if not req:
        return {"enabled": True}
    now = time.time() if now is None else now
    if "answer" in req or "close" in req:
        return _answer(ws, req)
    if "wrote" in req:
        return _wrote(ws, req, now)
    beat = _parse(req)
    chat = beat["chat"]
    start, last = now - beat["start_ago"], now - beat["op_ago"]
    idle = beat["op_ago"] >= AWAY
    runs = chat_activity._load(Path(ws) / ".bridge" / chat_activity.FILENAME)["runs"]
    with closing(_open(ws)) as db:
        db.execute("BEGIN IMMEDIATE")
        try:
            db.execute("INSERT OR IGNORE INTO person (one, since) VALUES (1, ?)", (start,))
            person = db.execute("SELECT * FROM person").fetchone()
            away = person["away"]
            if person["left_at"] is not None and start - person["left_at"] >= CAPS[RULE]:
                away = start - person["left_at"]
            if chat:
                # Someone who left before a new chat got its id has seen it only until it started.
                first = min((r["started"] for r in runs if r.get("session") == chat and r["started"] >= person["since"]), default=start)
                db.execute("INSERT OR IGNORE INTO chats (chat, seen_until) VALUES (?, ?)", (chat, min(first, start)))
                db.execute(f"UPDATE chats SET voice = MAX(voice, ?), {', '.join(f'{c} = {c} + ?' for c in COMPOSE)} WHERE chat = ?",
                           (beat["voice"], *beat["compose"], chat))
            if chat and beat["read"][RULE] + beat["compose"][RULE] > 0:
                _busy(db, start, max(start, min(now, last + CAPS[RULE])))
            sent = _sync(db, runs, person["since"])
            if chat:
                seen = db.execute("SELECT seen_until FROM chats WHERE chat = ?", (chat,)).fetchone()[0]
                waiting = [(at, r["job"]) for r in runs if r.get("session") == chat for at in _needs(r) if seen < at < start]
                if waiting and beat["engaged"]:
                    back = away or 0
                    db.execute("UPDATE turns SET call_backs = call_backs + ?, back_60 = back_60 + ?, back_300 = back_300 + ?, "
                               "near_returns = near_returns + ? WHERE job = ?",
                               (back >= AWAY, back >= 60, back >= 300, back < AWAY, max(waiting)[1]))
                    away = None
                if not waiting or beat["engaged"]:
                    db.execute("UPDATE chats SET seen_until = MAX(seen_until, ?) WHERE chat = ?",
                               (min(now, last + CAPS[RULE]), chat))
                db.execute(f"UPDATE turns SET voice = MAX(voice, ?), {', '.join(f'{c} = {c} + ?' for c in READ)} WHERE job = "
                           "(SELECT job FROM turns WHERE chat = ? AND started <= ? ORDER BY started DESC LIMIT 1)",
                           (beat["voice"], *beat["read"], chat, now))
            # Once they send something, they are here and working. Later chats do not call them back.
            db.execute("UPDATE person SET left_at = ?, away = ?", (last if idle or not beat["left"] else now, None if sent else away))
            ask = _ask(db, chat, now) if chat and not beat["left"] else None
            db.execute("DELETE FROM turns WHERE started < ?", (now - KEEP_DAYS * 86400,))
            db.execute("DELETE FROM chats WHERE seen_until < ?", (now - KEEP_DAYS * 86400,))
            db.execute("DELETE FROM work WHERE started < ?", (now - KEEP_DAYS * 86400,))
            db.execute("DELETE FROM busy WHERE until < ?", (now - KEEP_DAYS * 86400,))
            db.execute("COMMIT")
        except BaseException:
            db.execute("ROLLBACK")
            raise
    return {"enabled": True, "ask": ask[0], "away": ask[1]} if ask else {"enabled": True, "ask": None}


def _wrote(ws: Path, req: dict, now: float) -> dict:
    """Seconds spent writing the first message of a chat, reported once the chat has an id."""
    beat = _parse(req)
    if not beat["chat"]:
        raise ValueError("Invalid chat")
    values = (beat["voice"], *beat["wrote"])
    fields = ", ".join(f"{c} = {c} + ?" for c in COMPOSE)
    with closing(_open(ws)) as db, db:
        if not db.execute(f"UPDATE turns SET voice = MAX(voice, ?), {fields} WHERE job = "
                          "(SELECT job FROM turns WHERE chat = ? ORDER BY started LIMIT 1)", (*values, beat["chat"])).rowcount:
            db.execute("INSERT OR IGNORE INTO chats (chat, seen_until) VALUES (?, ?)", (beat["chat"], now))
            db.execute(f"UPDATE chats SET voice = MAX(voice, ?), {fields} WHERE chat = ?", (*values, beat["chat"]))
        db.execute("UPDATE person SET away = NULL")
    return {"enabled": True}


def _ask(db, chat: str, now: float) -> tuple[str, int] | None:
    """Ask about eligible previous replies and keep offering unanswered questions."""
    rows = db.execute("SELECT * FROM turns WHERE chat = ? ORDER BY started DESC LIMIT 2", (chat,)).fetchall()
    if len(rows) < 2:
        return None
    latest, turn = rows
    start, end = turn["ended"], latest["started"]
    if start is None or end - start < ASK_AWAY or turn["outside"] is not None or turn["closed"]:
        return None
    if not turn["asked"] and (now - end > ASK_WINDOW or not turn[READ[-1]]
                              or zlib.crc32(turn["job"].encode()) % ASK_EVERY):
        return None
    busy = db.execute("SELECT COALESCE(SUM(MIN(until, ?) - MAX(since, ?)), 0) "
                      "FROM busy WHERE since < ? AND until > ?", (end, start, end, start)).fetchone()[0]
    away = end - start - busy
    if away < ASK_AWAY:
        return None
    if not turn["asked"]:
        db.execute("UPDATE turns SET asked = 1 WHERE job = ?", (turn["job"],))
    return turn["job"], int(away)


def _answer(ws: Path, req: dict) -> dict:
    close = "close" in req
    answer = req.get("answer")
    if (not isinstance(req.get("job"), str)
            or (close and (req["close"] is not True or "answer" in req))
            or (not close and (type(answer) is not int or answer not in OUTSIDE))):
        raise ValueError("Invalid answer")
    with closing(_open(ws)) as db:
        if close:
            db.execute("UPDATE turns SET closed = 1 WHERE job = ? AND asked = 1 AND outside IS NULL", (req["job"],))
        else:
            db.execute("UPDATE turns SET outside = ? WHERE job = ? AND asked = 1 AND closed = 0", (answer, req["job"]))
    return {"enabled": True}


def rows(ws: Path) -> list[dict]:
    with closing(_open(ws)) as db:
        return [dict(r) for r in db.execute("SELECT * FROM turns ORDER BY started")]


def measured(row: dict) -> bool:
    """Someone was at this screen, the run ended and no voice was used."""
    return not row["voice"] and row["ended"] is not None and row[READ[-1]] + row[COMPOSE[-1]] > 0


def seconds(row: dict, cap: int = RULE) -> float:
    return row[READ[cap]] + row[COMPOSE[cap]] + (row["outside"] or 0)


def summary(turns: list[dict]) -> dict:
    from statistics import mean, median, stdev
    used = [t for t in turns if measured(t)]
    out = {"turns": len(turns), "measured": len(used), "voice": sum(bool(t["voice"]) for t in turns)}
    if used:
        spent = [seconds(t) for t in used]
        out.update(mean=round(mean(spent)), median=round(median(spent)), sd=round(stdev(spent)) if len(spent) > 1 else None,
                   mean_by_cap={c: round(mean(seconds(t, i) for t in used)) for i, c in enumerate(CAPS)},
                   call_backs=sum(t["call_backs"] for t in used), call_backs_from_60s=sum(t["back_60"] for t in used),
                   call_backs_from_300s=sum(t["back_300"] for t in used), near_returns=sum(t["near_returns"] for t in used),
                   asked=sum(t["asked"] for t in used), answered=sum(t["outside"] is not None for t in used))
    return out


def _print(name: str, s: dict) -> None:
    if not s["measured"]:
        print(f"{name}: 測れた送信はまだありません（AI の実行 {s['turns']} 回）")
        return
    print(f"{name}: 測れた送信 {s['measured']}/{s['turns']} 回・本人の時間 平均 {s['mean']} 秒（中央値 {s['median']}・標準偏差 {s['sd'] if s['sd'] is not None else '-'}）")
    print(f"  割り込み {s['call_backs']} 回（離席の基準を1分にすると {s['call_backs_from_60s']}・5分にすると {s['call_backs_from_300s']}）・"
          f"別の会話や短い離席から {s['near_returns']} 回")
    print("  操作が止まってから数える秒数を変えた平均: " + "・".join(f"{c}秒まで {v} 秒" for c, v in s["mean_by_cap"].items())
          + f" ／ ほかの場所での作業の回答 {s['answered']}/{s['asked']}")


def cli(ws: Path, argv: list[str]) -> int:
    cmd = argv[0] if argv else ""
    if cmd in ("on", "off") and len(argv) == 1:
        _switch(ws).parent.mkdir(parents=True, exist_ok=True)
        _switch(ws).write_text(json.dumps({"on": cmd == "on"}) + "\n", encoding="utf-8")
        print("本人の負担の計測を" + ("始めます。開いている画面は読み込み直してください（この PC の中だけに記録します）" if cmd == "on" else "止めました。記録は残っています"))
        return 0
    if cmd == "clear" and argv[1:] == ["--yes"]:
        with closing(_open(ws)) as db:
            db.executescript("DELETE FROM turns; DELETE FROM chats; DELETE FROM person; DELETE FROM busy; DELETE FROM work; VACUUM;")
        print("計測の記録を消しました")
        return 0
    if cmd == "recent" and len(argv) <= 2 and (len(argv) == 1 or argv[1].isdigit()):
        for t in [t for t in rows(ws) if measured(t)][-int(argv[1] if len(argv) > 1 else 10):]:
            print(f"{time.strftime('%m-%d %H:%M', time.localtime(t['started']))}  {round(seconds(t))} 秒"
                  f"（書く {round(t[COMPOSE[RULE]])}・読む {round(t[READ[RULE]])}・ほか {t['outside'] or 0}）"
                  f"  割り込み {t['call_backs']}・近くから {t['near_returns']}  {t['agent']} {t['model'] or ''}  会話 {t['chat'][:8]}")
        return 0
    if cmd:
        print("使い方: tasks.py attention [on | off | recent [件数] | clear --yes]")
        return 1
    print("本人の負担の計測: " + ("オン" if enabled(ws) else "オフ（tasks.py attention on で始める）"))
    if not (Path(ws) / ".bridge" / "attention.sqlite3").is_file():
        return 0
    turns = rows(ws)
    _print("全体", summary(turns))
    for key in sorted({(t["agent"] or "", t["model"] or "") for t in turns if measured(t)}):
        _print(" ".join(filter(None, key)), summary([t for t in turns if ((t["agent"] or ""), (t["model"] or "")) == key]))
    return 0
