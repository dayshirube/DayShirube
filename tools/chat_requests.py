"""チャットと AI bot の依頼・結果をワークスペースに保存する。"""
from __future__ import annotations

from contextlib import closing, contextmanager
import datetime as dt
import json
from pathlib import Path
import sqlite3
import uuid


BOT_TO_CHAT = "bot-to-chat"
CHAT_TO_BOT = "chat-to-bot"
CHAT_TO_CHAT = "chat-to-chat"
BOT_TO_BOT = "bot-to-bot"
REQUEST_COLUMNS = {
    "direction": "TEXT NOT NULL DEFAULT 'bot-to-chat'",
    "bot_run": "TEXT",
    "continuation": "TEXT NOT NULL DEFAULT 'off'",
    "continuation_error": "TEXT",
    "auto_resume": "INTEGER NOT NULL DEFAULT 0",
    "batch_id": "TEXT",
    "source_bot": "TEXT",
    "source_bot_name": "TEXT",
    "target_chat": "TEXT",
    "target_name": "TEXT",
    "child_session": "TEXT",   # チャットから新しいチャットに頼んだときの、子の会話（session は依頼元のまま）
    "ask_approval": "INTEGER NOT NULL DEFAULT 0",
    "transfer_error": "TEXT",
}
BATCH_COLUMNS = {"resume_settings": "TEXT"}

REQUEST_VIEW = """
    SELECT r.*, b.state AS batch_state, b.error AS batch_error, b.result AS batch_result, b.proposal_run, b.proposal_index,
           (b.resume_settings IS NOT NULL AND b.state IN ('waiting', 'ready', 'running')) AS resume_review
    FROM requests r LEFT JOIN request_batches b ON b.id = r.batch_id
"""


class ChatRequests:
    def __init__(self, generated: Path):
        self.path = generated / "chat_requests.sqlite3"

    @contextmanager
    def _connect(self, *, write_lock: bool = False):
        self.path.parent.mkdir(parents=True, exist_ok=True)
        with closing(sqlite3.connect(self.path)) as db, db:
            db.row_factory = sqlite3.Row
            if write_lock:
                db.execute("BEGIN IMMEDIATE")
            db.execute("""
                CREATE TABLE IF NOT EXISTS requests (
                    id TEXT PRIMARY KEY,
                    bot TEXT NOT NULL,
                    bot_name TEXT NOT NULL,
                    run TEXT NOT NULL,
                    proposal INTEGER NOT NULL,
                    title TEXT NOT NULL,
                    message TEXT NOT NULL,
                    agent TEXT NOT NULL,
                    at TEXT NOT NULL,
                    state TEXT NOT NULL DEFAULT 'queued',
                    session TEXT,
                    result TEXT,
                    UNIQUE (run, proposal)
                )
            """)
            db.execute("""
                CREATE TABLE IF NOT EXISTS request_batches (
                    id TEXT PRIMARY KEY, origin_chat TEXT, origin_bot TEXT,
                    proposal_run TEXT, proposal_index INTEGER,
                    state TEXT NOT NULL, error TEXT, bot_run TEXT, result TEXT,
                    UNIQUE (proposal_run, proposal_index)
                )
            """)
            db.execute("""
                CREATE TABLE IF NOT EXISTS previous_request_children (
                    child_session TEXT PRIMARY KEY, request_id TEXT NOT NULL
                )
            """)
            for table, definitions in (("requests", REQUEST_COLUMNS), ("request_batches", BATCH_COLUMNS)):
                columns = {row["name"] for row in db.execute(f"PRAGMA table_info({table})")}
                if definitions.keys() - columns:
                    if not db.in_transaction:
                        db.execute("BEGIN IMMEDIATE")
                    columns = {row["name"] for row in db.execute(f"PRAGMA table_info({table})")}
                    for name in definitions.keys() - columns:
                        db.execute(f"ALTER TABLE {table} ADD COLUMN {name} {definitions[name]}")
            yield db

    def _read(self, query, args=()):
        if not self.path.exists():
            return []
        with self._connect() as db:
            return [dict(row) for row in db.execute(query, args)]

    def has_proposal(self, run: str, proposal: int) -> bool:
        return bool(self._read("""
            SELECT 1 FROM requests WHERE run = ? AND proposal = ?
            UNION ALL
            SELECT 1 FROM request_batches WHERE proposal_run = ? AND proposal_index = ?
        """, (run, proposal, run, proposal)))

    def enqueue(self, run: dict, proposal: int, item: dict, agent: str) -> None:
        with self._connect(write_lock=True) as db:
            if db.execute("SELECT 1 FROM request_batches WHERE proposal_run = ? AND proposal_index = ?",
                          (run["id"], proposal)).fetchone():
                return
            db.execute("""
                INSERT INTO requests (id, bot, bot_name, run, proposal, title, message, agent, at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT (run, proposal) DO NOTHING
            """, (uuid.uuid4().hex, run["bot"], run["name"], run["id"], proposal,
                  item["title"], item["ask"], agent, dt.datetime.now().isoformat(timespec="seconds")))

    def for_bot(self, bot: str) -> list[dict]:
        return self._read(REQUEST_VIEW + """
            WHERE (r.bot = ? AND r.direction = ?) OR r.source_bot = ? ORDER BY r.at, r.rowid
        """, (bot, BOT_TO_CHAT, bot))

    def session_refs(self) -> dict:
        return {r["session"]: r for r in self._read(
            "SELECT session, bot, bot_name, title, state FROM requests WHERE session IS NOT NULL AND direction = ? AND target_chat IS NULL",
            (BOT_TO_CHAT,),
        )}

    def child_refs(self) -> dict:
        """子の会話 → 依頼元の会話（チャットの一覧で親の下に枝分かれで出す）"""
        return {r["child_session"]: r["session"] for r in self._read("""
            SELECT child_session, session FROM requests WHERE child_session IS NOT NULL AND direction = ?
            UNION ALL
            SELECT c.child_session, r.session FROM previous_request_children c JOIN requests r ON r.id = c.request_id
        """, (CHAT_TO_CHAT,))}

    def enqueue_bot(self, request_id: str, session: str, bot: dict, message: str, auto_resume: bool) -> dict:
        with self._connect() as db:
            db.execute("""
                INSERT INTO requests (id, bot, bot_name, run, proposal, title, message, agent, at,
                                      direction, session, continuation, auto_resume)
                VALUES (?, ?, ?, ?, -1, ?, ?, 'claude', ?, ?, ?, ?, ?)
                ON CONFLICT (id) DO NOTHING
            """, (request_id, bot["id"], bot["name"], request_id, message.splitlines()[0][:80],
                  message, dt.datetime.now().isoformat(timespec="seconds"), CHAT_TO_BOT, session,
                  "waiting" if auto_resume else "off", auto_resume))
            row = db.execute("SELECT * FROM requests WHERE id = ? AND direction = ? AND session = ?",
                             (request_id, CHAT_TO_BOT, session)).fetchone()
            if not row or row["bot"] != bot["id"] or row["message"] != message or bool(row["auto_resume"]) != auto_resume:
                raise ValueError("依頼の内容が変わりました")
            return dict(row)

    def for_session(self, session: str) -> list[dict]:
        return self._read(REQUEST_VIEW + """
            WHERE (r.session = ? AND r.direction IN (?, ?)) OR r.target_chat = ?
            ORDER BY r.rowid DESC
        """, (session, CHAT_TO_BOT, CHAT_TO_CHAT, session))

    def enqueue_batch(self, batch_id: str, origin_chat: str | None, origin_bot: dict | None,
                      targets: list[dict], auto_resume: bool, proposal: tuple[str, int] | None = None, *,
                      resume_settings: dict | None = None) -> None:
        bot_id = origin_bot["id"] if origin_bot else None
        run, index = proposal or (None, None)
        with self._connect(write_lock=True) as db:
            if proposal and db.execute("SELECT 1 FROM requests WHERE run = ? AND proposal = ?", proposal).fetchone():
                return
            inserted = db.execute("""
                INSERT INTO request_batches (id, origin_chat, origin_bot, proposal_run, proposal_index, state, resume_settings)
                VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING
            """, (batch_id, origin_chat, bot_id, run, index, "waiting" if auto_resume else "off",
                  json.dumps(resume_settings) if resume_settings else None)).rowcount
            if not inserted:
                prior = db.execute("SELECT origin_chat, origin_bot, proposal_run, proposal_index, state FROM request_batches WHERE id = ?",
                                   (batch_id,)).fetchone()
                if prior:
                    saved = db.execute("SELECT direction, bot, target_chat, message FROM requests WHERE batch_id = ? ORDER BY rowid",
                                       (batch_id,)).fetchall()
                    sent = [(target["kind"], target["id"], target["message"]) for target in targets]
                    known = [
                        ("bot", row["bot"], row["message"]) if row["direction"] in (BOT_TO_BOT, CHAT_TO_BOT)
                        else ("chat" if row["target_chat"] else "new-chat", row["target_chat"] or "", row["message"])
                        for row in saved
                    ]
                    if tuple(prior)[:4] != (origin_chat, bot_id, run, index) or (prior["state"] != "off") != auto_resume or known != sent:
                        raise ValueError("依頼 ID は別の依頼で使われています")
                return
            at = dt.datetime.now().isoformat(timespec="seconds")
            for target in targets:
                rid = uuid.uuid4().hex
                is_bot = target["kind"] == "bot"
                direction = (CHAT_TO_BOT if is_bot else CHAT_TO_CHAT) if origin_chat else (BOT_TO_BOT if is_bot else BOT_TO_CHAT)
                bot = target["id"] if is_bot else bot_id or ""
                bot_name = target["name"] if is_bot else origin_bot["name"] if origin_bot else ""
                message = target["message"]
                db.execute("""
                    INSERT INTO requests (id, bot, bot_name, run, proposal, title, message, agent, at, direction,
                                          session, batch_id, source_bot, source_bot_name, target_chat, target_name,
                                          ask_approval)
                    VALUES (?, ?, ?, ?, -1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """, (rid, bot, bot_name, rid, message.splitlines()[0][:80], message, target["agent"], at, direction,
                      origin_chat, batch_id, bot_id, origin_bot["name"] if origin_bot else None,
                      target["id"] if target["kind"] == "chat" else None, target["name"],
                      int(target.get("ask_approval", False))))

    def waiting(self, limit: int = -1, *, bots: bool = False) -> list[dict]:
        directions = (CHAT_TO_BOT, BOT_TO_BOT) if bots else (BOT_TO_CHAT, CHAT_TO_CHAT)
        return self._read("SELECT * FROM requests WHERE state = 'queued' AND direction IN (?, ?) ORDER BY rowid LIMIT ?",
                          (*directions, limit))

    def claim(self, request_id: str, bot_run: str | None = None) -> bool:
        with self._connect() as db:
            return db.execute("UPDATE requests SET state = 'running', bot_run = ? WHERE id = ? AND state = 'queued'",
                              (bot_run, request_id)).rowcount == 1

    def bot_busy(self, request_id: str) -> None:
        with self._connect() as db:
            db.execute("UPDATE requests SET state = 'queued', bot_run = NULL WHERE id = ? AND state = 'running'",
                       (request_id,))

    def running_bots(self) -> list[dict]:
        return self._read("SELECT * FROM requests WHERE direction IN (?, ?) AND state = 'running'", (CHAT_TO_BOT, BOT_TO_BOT))

    def bind(self, request_id: str, session: str) -> None:
        with self._connect() as db:
            # bot からの依頼は session に、チャットから新しいチャットへの依頼は child_session に子の会話を残す
            db.execute("""
                UPDATE requests SET session = COALESCE(session, ?),
                    child_session = CASE WHEN session IS NOT NULL AND direction = ? AND target_chat IS NULL
                                         THEN COALESCE(child_session, ?) ELSE child_session END
                WHERE id = ? AND state = 'running'
            """, (session, CHAT_TO_CHAT, session, request_id))

    def batch(self, batch_id: str | None) -> dict | None:
        rows = self._read("SELECT * FROM request_batches WHERE id = ?", (batch_id,))
        return rows[0] if rows else None

    def finish(self, request_id: str, state: str, result: str, *, transfer_error: str | None = None) -> None:
        with self._connect() as db:
            db.execute("UPDATE requests SET state = ?, result = ?, transfer_error = ? WHERE id = ? AND state = 'running'",
                       (state, result, transfer_error, request_id))

    def finish_bot(self, request_id: str, run: dict) -> None:
        ok = run["state"] == "done"
        state = "done" if ok else "interrupted" if run["state"] == "interrupted" else "failed"
        result = run.get("summary" if ok else "error") or ""
        with self._connect() as db:
            db.execute("""
                UPDATE requests SET state = ?, result = ?,
                    continuation = CASE
                        WHEN ? = 0 THEN 'off'
                        WHEN ? = 1 THEN 'approval'
                        WHEN auto_resume = 1 THEN 'ready'
                        ELSE 'off' END
                WHERE id = ? AND state = 'running'
            """, (state, result[:12000], ok, bool(run.get("needs_approval")), request_id))

    def ready(self) -> list[dict]:
        return self._read("SELECT * FROM requests WHERE continuation = 'ready' ORDER BY rowid")

    def update_batches(self) -> None:
        if not self.path.exists():
            return
        with self._connect() as db:
            db.execute("""
                UPDATE request_batches AS b
                SET state = CASE
                    WHEN EXISTS (SELECT 1 FROM requests r WHERE r.batch_id = b.id AND r.state IN ('failed','interrupted'))
                        THEN 'blocked'
                    WHEN EXISTS (SELECT 1 FROM requests r WHERE r.batch_id = b.id AND r.continuation = 'approval')
                        THEN 'approval'
                    ELSE 'ready' END
                WHERE b.state = 'waiting'
                    AND NOT EXISTS (SELECT 1 FROM requests r WHERE r.batch_id = b.id AND r.state IN ('queued','running'))
            """)

    def batches(self, state: str) -> list[dict]:
        return self._read("SELECT * FROM request_batches WHERE state = ? ORDER BY rowid", (state,))

    def batch_members(self, batch_id: str) -> list[dict]:
        return self._read("SELECT * FROM requests WHERE batch_id = ? ORDER BY rowid", (batch_id,))

    def batch_state(self, batch_id: str, old: str, new: str, *, error=None, bot_run=None, result=None) -> bool:
        with self._connect() as db:
            return db.execute("""
                UPDATE request_batches SET state = ?, error = ?, bot_run = ?, result = ?
                WHERE id = ? AND state = ?
            """, (new, error, bot_run, result, batch_id, old)).rowcount == 1

    def continuation(self, request_id: str, old: str, new: str, error: str | None = None) -> bool:
        with self._connect() as db:
            return db.execute("""
                UPDATE requests SET continuation = ?, continuation_error = ? WHERE id = ? AND continuation = ?
            """, (new, error, request_id, old)).rowcount == 1

    def recover(self) -> None:
        if self.path.exists():
            with self._connect() as db:
                db.execute("UPDATE requests SET state = 'interrupted' WHERE state = 'running'")
                db.execute("UPDATE requests SET continuation = 'interrupted' WHERE continuation = 'running'")
                db.execute("UPDATE request_batches SET state = 'interrupted' WHERE state = 'running'")

    def cancel(self, request_id: str, session: str) -> None:
        """Withdraw a request its chat sent, as long as it has not started."""
        with self._connect(write_lock=True) as db:
            row = db.execute("""
                SELECT batch_id, EXISTS (SELECT 1 FROM previous_request_children WHERE request_id = requests.id) AS retried
                FROM requests WHERE id = ? AND session = ? AND direction IN (?, ?) AND state = 'queued'
            """, (request_id, session, CHAT_TO_BOT, CHAT_TO_CHAT)).fetchone()
            if not row:
                raise ValueError("この依頼はもう始まっているため、取り消せません")
            if row["retried"]:
                # Only the retry is withdrawn. The earlier attempt and its chat stay reachable.
                db.execute("UPDATE requests SET state = 'interrupted' WHERE id = ?", (request_id,))
                return
            db.execute("DELETE FROM requests WHERE id = ?", (request_id,))
            # With no request left, drop the batch too: nothing to resume, and the same card can be sent again.
            db.execute("""DELETE FROM request_batches WHERE id = ?
                          AND NOT EXISTS (SELECT 1 FROM requests WHERE batch_id = request_batches.id)""", (row["batch_id"],))

    def retry(self, request_id: str, session: str | None = None, bot: str | None = None) -> None:
        if not self.path.exists():
            raise ValueError("再試行できる依頼が見つかりません")
        with self._connect() as db:
            # 再試行の進捗は新しい子から受け取る。前の試行も親の下から開けるように残す。
            db.execute("""
                INSERT OR IGNORE INTO previous_request_children (child_session, request_id)
                SELECT child_session, id FROM requests WHERE id = ? AND child_session IS NOT NULL
            """, (request_id,))
            changed = db.execute("""
                UPDATE requests SET state = 'queued', result = NULL, bot_run = NULL, child_session = NULL,
                    session = CASE WHEN direction IN (?, ?) OR target_chat IS NOT NULL THEN session ELSE NULL END,
                    continuation = CASE WHEN auto_resume = 1 THEN 'waiting' ELSE 'off' END,
                    continuation_error = NULL
                WHERE id = ? AND state IN ('failed', 'interrupted') AND (
                    (? IS NOT NULL AND direction IN (?, ?) AND session = ?) OR
                    (? IS NOT NULL AND ((direction = ? AND bot = ?) OR source_bot = ?)) OR
                    (? IS NULL AND ? IS NULL AND direction = ? AND batch_id IS NULL))
            """, (CHAT_TO_BOT, CHAT_TO_CHAT, request_id, session, CHAT_TO_BOT, CHAT_TO_CHAT, session,
                  bot, BOT_TO_CHAT, bot, bot, session, bot, BOT_TO_CHAT)).rowcount
            if not changed:
                raise ValueError("再試行できる依頼が見つかりません")
            db.execute("""UPDATE request_batches SET state = 'waiting' WHERE state = 'blocked'
                          AND id = (SELECT batch_id FROM requests WHERE id = ?)""", (request_id,))
