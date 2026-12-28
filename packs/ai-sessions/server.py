"""AI管制塔の一覧。実行状況の更新では会話の履歴を読まない。"""
from contextlib import closing, contextmanager
import json
import re
import sqlite3
import threading
import time

# 判断待ちの順番。止まっている仕事（質問・失敗）を報告より先に、あとで見るは最後に回す。
_REVIEW_ORDER = "later, CASE kind WHEN 'question' THEN 0 WHEN 'failed' THEN 1 ELSE 2 END, place"
_SESSION_STALL = 15 * 60  # この秒数なにも起きない実行中の仕事を「止まっている可能性」として出す


@contextmanager
def _session_review_db():
    GEN.mkdir(parents=True, exist_ok=True)
    with closing(sqlite3.connect(GEN / "session_reviews.sqlite3")) as db, db:
        db.row_factory = sqlite3.Row
        db.execute("""CREATE TABLE IF NOT EXISTS reviews (
            job TEXT PRIMARY KEY, session TEXT, native TEXT, title TEXT, cwd TEXT, agent TEXT,
            request TEXT, result TEXT, outcome TEXT, arrived TEXT, mode TEXT, model TEXT, effort TEXT,
            place INTEGER)""")
        columns = {r[1] for r in db.execute("PRAGMA table_info(reviews)")}
        if "kind" not in columns:
            db.execute("ALTER TABLE reviews ADD COLUMN kind TEXT")
            db.execute("ALTER TABLE reviews ADD COLUMN later INTEGER NOT NULL DEFAULT 0")
            for row in db.execute("SELECT job, result, outcome FROM reviews WHERE place IS NOT NULL").fetchall():
                db.execute("UPDATE reviews SET kind = ? WHERE job = ?", (_session_kind(row[1], row[2]), row[0]))
            db.commit()
        if "work" not in columns:
            db.execute("ALTER TABLE reviews ADD COLUMN work TEXT")
            db.commit()
        if "earlier" not in columns:
            # 同じ会話の返事は最新の1件だけを判断待ちに出す。古い返事は確認済みにして件数だけ残す。
            db.execute("ALTER TABLE reviews ADD COLUMN earlier INTEGER NOT NULL DEFAULT 0")
            for row in db.execute("""SELECT session, COUNT(*) - 1, MAX(rowid) FROM reviews WHERE place IS NOT NULL
                                     AND session IS NOT NULL GROUP BY session HAVING COUNT(*) > 1""").fetchall():
                db.execute("UPDATE reviews SET earlier = ? WHERE rowid = ?", (row[1], row[2]))
                db.execute("""UPDATE reviews SET place = NULL, request = '', result = '', work = NULL
                              WHERE session = ? AND place IS NOT NULL AND rowid < ?""", (row[0], row[2]))
            db.commit()
        db.execute("CREATE INDEX IF NOT EXISTS review_order ON reviews(place)")
        db.execute("CREATE INDEX IF NOT EXISTS review_session ON reviews(session)")
        db.execute("CREATE TABLE IF NOT EXISTS review_origins (session TEXT PRIMARY KEY, purpose TEXT)")
        # 本人が「この会話は終わり」にした会話と時刻。その後に始めた依頼の返事が届くと外す。
        db.execute("CREATE TABLE IF NOT EXISTS closed_sessions (session TEXT PRIMARY KEY, closed TEXT NOT NULL)")
        # 会話とタスクのひも付け。空文字は本人が外した印で、自動では付け直さない。
        db.execute("CREATE TABLE IF NOT EXISTS session_tasks (session TEXT PRIMARY KEY, task TEXT NOT NULL)")
        # 枠が埋まっていたときの予約。空いたら古い順に始める。error は始められなかった理由（本人が直すまで再試行しない）。
        db.execute("""CREATE TABLE IF NOT EXISTS queued (id INTEGER PRIMARY KEY AUTOINCREMENT, agent TEXT NOT NULL,
            title TEXT, cwd TEXT, body TEXT NOT NULL, created TEXT, error TEXT)""")
        yield db


def _session_review_record(jid, job):
    # チャットの完了時に1往復だけを控える。ツール出力や引き継ぎ用の内部プロンプトは入れない。
    state, result = _chat_request_result(job, limit=None)
    sid = job.get("session")
    session = next((s for s in _chat_session_rows() if s["id"] == sid), {})
    title = session.get("custom_title") or session.get("title") or job.get("title") or ""
    request = job.get("user_request") or job.get("title") or ""
    task = sid and _session_task_guess(f"{title}\n{request}")
    work = _session_work(job.get("events") or [], job.get("cwd"))
    if job.get("development"):
        save = next((event for event in reversed(job["events"]) if event.get("k") == "development"), {})
        work = {**(work or {"files": [], "file_count": 0}), "development": True, "commit": save.get("commit")}
        result = re.sub(r"(?:^|\n)自動コミット: \{[^\n]*\s*$", "", result)
    mode = job.get("reply_mode") or "safe"
    with _session_review_db() as db:
        if job.get("follow_origin"):
            # Keep the parent's work visible and restore ordinary permissions for later manual replies.
            prior = db.execute("SELECT request, result, mode, work, place FROM reviews WHERE job = ? AND session = ?",
                               (job["follow_origin"], sid)).fetchone()
            mode = prior["mode"] if prior and prior["mode"] in ("auto", "safe") else "safe"
            if prior and prior["place"] is not None:
                work = {**json.loads(prior["work"] or '{"files":[],"file_count":0}'),
                        "origin": {"request": prior["request"], "result": prior["result"]}}
            if job.get("follow_reason"):
                work = {**(work or {"files": [], "file_count": 0}), "follow_reason": job["follow_reason"]}
        closed = sid and db.execute("SELECT closed FROM closed_sessions WHERE session = ?", (sid,)).fetchone()
        if closed:
            # 終わりにする前から動いていた仕事の返事は判断待ちに出さない。
            if str(job.get("started") or "") < closed[0]:
                return
            db.execute("DELETE FROM closed_sessions WHERE session = ?", (sid,))
        if task:
            db.execute("INSERT OR IGNORE INTO session_tasks VALUES (?, ?)", (sid, task))
        if sid and job.get("new_thread") and request:
            db.execute("INSERT OR IGNORE INTO review_origins VALUES (?, ?)", (sid, _session_purpose(request)))
        earlier = 0
        if sid and not db.execute("SELECT 1 FROM reviews WHERE job = ?", (jid,)).fetchone():
            # 新しい返事が届いたら、同じ会話の未確認の返事は答えられないので確認済みにし、件数だけ引き継ぐ。
            earlier = db.execute("SELECT COUNT(*) + COALESCE(SUM(earlier), 0) FROM reviews WHERE session = ? AND place IS NOT NULL",
                                 (sid,)).fetchone()[0]
            db.execute("UPDATE reviews SET place = NULL, request = '', result = '', work = NULL WHERE session = ? AND place IS NOT NULL",
                       (sid,))
        db.execute("""INSERT OR IGNORE INTO reviews
            (job, session, native, title, cwd, agent, request, result, outcome, arrived, mode, model, effort, place, kind, work, earlier)
            SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, COALESCE(MAX(place), 0) + 1, ?, ?, ? FROM reviews""",
            (jid, sid, job.get("native"), title[:160], job.get("cwd"), job.get("agent"),
             request, result, state,
             dt.datetime.now().astimezone().isoformat(timespec="milliseconds"), mode,
             None if job.get("replay_since") else job.get("reply_model"), job.get("reply_effort"),
             _session_kind(result, state, work), json.dumps(work, ensure_ascii=False) if work else None, earlier))


# テストを走らせたとみなすコマンド。
_TEST_CMD = re.compile(r"\b(pytest|unittest|jest|vitest|rspec|phpunit|tox|(?:npm|pnpm|yarn|bun|deno|go|cargo|mvn|gradle|dotnet|make)(?:\s+run)?\s+test)\b"
                       r"|(?:^|[\s/])tests?/\S+\.(?:py|cjs|mjs|js|ts|sh)\b")
_WORK_FILES = 12


def _session_work(events, cwd):
    """この往復で変えたファイル（増えた・減った行）と、走らせたテストの結果。会話の履歴は読まない。"""
    files, tests, last = {}, [], None
    base = (cwd or "").rstrip("/") + "/"
    for e in events:
        if e.get("sub"):
            continue
        kind = e.get("k")
        if kind == "toolerr" and last is not None:
            tests[last]["ok"] = False
        if kind == "tool":
            last = None
        if (kind == "edit" or (kind == "tool" and not e.get("pending"))) and e.get("path"):
            path = str(e["path"])
            row = files.setdefault(path[len(base):] if path.startswith(base) else path, {"add": 0, "del": 0})
            row["add"] += int(e.get("add") or 0)
            row["del"] += int(e.get("del") or 0)
        elif kind == "tool" and e.get("name") == "Bash" and _TEST_CMD.search(str(e.get("text") or "")):
            tests.append({"cmd": str(e["text"])[:160], "ok": True})
            last = len(tests) - 1
    # 同じテストを直しながら何度も走らせたときは、最後の結果だけを残す。
    final = list({t["cmd"]: t for t in tests}.values())
    if not files and not final:
        return None
    rows = sorted(files.items(), key=lambda kv: -(kv[1]["add"] + kv[1]["del"]))
    return {"files": [{"path": k, **v} for k, v in rows[:_WORK_FILES]], "file_count": len(rows),
            "add": sum(v["add"] for v in files.values()), "del": sum(v["del"] for v in files.values()), "tests": final[-6:]}


def _session_kind(result, outcome, work=None):
    """質問（選択肢か、最後の短い段落が問いかけ）・失敗・報告に分ける。画面の判定と合わせる。
    最後に走らせたテストが落ちたままの報告は、失敗として先に確認する。"""
    if outcome in ("failed", "interrupted"):
        return "failed"
    text = (result or "").strip()
    fence = re.search(r"```choices[^\n]*\n(?:(?!```)[\s\S])*```$", text)
    if fence and len(re.findall(r"^\s*-\s+\S", fence.group(0), re.M)) >= 2:
        return "question"
    last = text.rsplit("\n\n", 1)[-1].strip()
    if last and "\n" not in last and len(last) <= 220 and last[-1] in "?？":
        return "question"
    if work and any(not t["ok"] for t in work.get("tests", [])):
        return "failed"
    return "report"


_TASK_ID = re.compile(r"\b[A-Z][A-Z0-9]*-\d+(?:-\d+)*\b")


def _session_task_guess(text):
    """依頼文や会話名に書かれた、実在するタスクの ID（最初の一つ）。"""
    found = _TASK_ID.findall(text or "")
    if not found:
        return None
    try:
        known = task_index(load_projects())
    except (OSError, ValueError):
        return None
    return next((t for t in found if t in known), None)


def _session_tasks():
    if not (GEN / "session_reviews.sqlite3").is_file():
        return {}
    with _session_review_db() as db:
        return {r[0]: r[1] for r in db.execute("SELECT session, task FROM session_tasks") if r[1]}


def ai_sessions_task(req):
    sid, task = req.get("session"), req.get("task") or ""
    if not isinstance(sid, str) or not sid or not isinstance(task, str):
        raise ValueError("会話とタスクを指定してください")
    sid = _chat_session_id(sid)
    if task and task not in task_index(load_projects()):
        raise ValueError(f"タスクが見つかりません: {task}")
    with _CHAT_LOCK, _session_review_db() as db:
        db.execute("INSERT OR REPLACE INTO session_tasks VALUES (?, ?)", (sid, task))
    return {"session": sid, "task": task or None}


_QUEUE_FIELDS = ("message", "session", "project", "model", "effort", "mode", "agent", "active_session", "title", "images")


def _session_queue_rows():
    if not (GEN / "session_reviews.sqlite3").is_file():
        return []
    with _session_review_db() as db:
        return [dict(r) for r in db.execute("SELECT id, agent, title, cwd, created, error FROM queued ORDER BY id")]


def _session_queue_dispatch():
    """空き枠のある AI の予約を古い順に始める。始めた予約は消し、始められなければ理由を残して止める。"""
    if not (GEN / "session_reviews.sqlite3").is_file():
        return []
    started = []
    with _CHAT_LOCK, _session_review_db() as db:
        for row in db.execute("SELECT id, agent, body FROM queued WHERE error IS NULL ORDER BY id").fetchall():
            if not _chat_has_slot(row["agent"]):
                continue
            try:
                started.append(chat_start_request(json.loads(row["body"])))
                db.execute("DELETE FROM queued WHERE id = ?", (row["id"],))
            except (ValueError, OSError) as ex:
                db.execute("UPDATE queued SET error = ? WHERE id = ?", (str(ex)[:300], row["id"]))
    return started


def ai_sessions_follow(req):
    """Allow one fixed or secretary-selected tool-free instruction on a specific live job."""
    import session_follow
    jid = req.get("job")
    with _CHAT_LOCK:
        job = CHAT_JOBS.get(jid) if isinstance(jid, str) else None
        if (not job or not job.get("session") or job["session"] != req.get("session")
                or job["agent"] != req.get("agent")):
            raise ValueError("会話が変わりました。最新の状況を確認してください。")
        if req.get("action") == "cancel":
            if not job.get("follow_grant") or req.get("ticket") != job.get("follow_ticket"):
                raise ValueError("この予約はすでに終了しています。")
            job.pop("follow_grant")
            return {"follow": None}
        kind = req.get("kind")
        if (req.get("action") != "arm" or req.get("consent") is not True or kind not in ("prepare", "check", "secretary")
                or job.get("follow_grant") or not session_follow.allowed(job)
                or chat_activity.phase(job["events"])[0] == "approval"):
            raise ValueError("この仕事には予約できません。最新の状況を確認してください。")
        language = req.get("language", "ja")
        if not isinstance(language, str) or language not in session_follow.LANGUAGES:
            raise ValueError("依頼文が変わりました。もう一度内容を確認してください。")
        message = session_follow.prompt(kind, language)
        if message != req.get("message"):
            raise ValueError("依頼文が変わりました。もう一度内容を確認してください。")
        with _session_review_db() as db:
            link = db.execute("SELECT task FROM session_tasks WHERE session = ?", (job["session"],)).fetchone()
        job["follow_ticket"] = str(time.monotonic_ns())
        job["follow_grant"] = session_follow.Grant(job["session"], job["native"], job["cwd"], job["agent"],
                                                   link[0] if link else None, kind, message, language)
        return {"follow": _session_follow_status(job)}


def _session_follow_status(job):
    grant = job.get("follow_grant")
    if grant:
        return {"ticket": job["follow_ticket"], "kind": grant.kind, "thinking": bool(job.get("follow_thinking"))}
    if job.get("follow_hold"):
        return {"hold": job["follow_hold"]}
    if job.get("follow_origin"):
        return {"child": True}
    return None


def _session_queue_after(jid, job):
    # 返事の終わりの処理（ロックの中）を待たせないよう、別の流れで始める。
    threading.Thread(target=_session_queue_dispatch, daemon=True).start()
    if grant := job.get("follow_grant"):
        import session_follow
        import sys
        threading.Thread(target=session_follow.dispatch, args=(sys.modules[__name__], jid, job, grant),
                         daemon=True).start()


def ai_sessions_queue(req):
    action = req.get("action")
    if action == "add":
        chat = req.get("chat")
        agent = req.get("agent")
        if not isinstance(chat, dict) or not isinstance(agent, str) or not agent:
            raise ValueError("予約する依頼を指定してください")
        body = {k: chat[k] for k in _QUEUE_FIELDS if chat.get(k) not in (None, "")}
        if not str(body.get("message") or "").strip() and not body.get("images"):
            raise ValueError("依頼を入力してください")
        if body.get("session"):
            body["session"] = _chat_session_id(body["session"])
        title = str(req.get("title") or body.get("message") or "")[:80]
        with _CHAT_LOCK:
            # 送るまでの間に枠が空いていれば、予約せずにすぐ始める。
            if _chat_has_slot(agent) and not any(r["agent"] == agent and r["error"] is None for r in _session_queue_rows()):
                return {"job": chat_start_request(body), "queue": []}
            with _session_review_db() as db:
                db.execute("INSERT INTO queued (agent, title, cwd, body, created) VALUES (?, ?, ?, ?, ?)",
                           (agent, title, str(req.get("cwd") or "")[:500], json.dumps(body, ensure_ascii=False),
                            dt.datetime.now().astimezone().isoformat(timespec="seconds")))
        _session_queue_dispatch()
        return {"job": None, "queue": _session_queue_rows()}
    qid = req.get("id")
    if action not in ("cancel", "retry") or not isinstance(qid, int):
        raise ValueError("予約と操作を指定してください")
    with _session_review_db() as db:
        if action == "cancel":
            db.execute("DELETE FROM queued WHERE id = ?", (qid,))
        else:
            db.execute("UPDATE queued SET error = NULL WHERE id = ?", (qid,))
    if action == "retry":
        _session_queue_dispatch()
    return {"job": None, "queue": _session_queue_rows()}


def _session_purpose(text):
    return text[:360] + ("…" if len(text) > 360 else "")


def _session_today():
    """今日の0時（この PC の時刻）。これより前に届いた返事を「前日まで」としてまとめて確認できる。"""
    return dt.datetime.now().astimezone().replace(hour=0, minute=0, second=0, microsecond=0)


def _session_review_queue(known=None, *, session=None):
    if not (GEN / "session_reviews.sqlite3").is_file():
        return {"count": 0, "head": None, "next": None, "reports": 0, "old": 0}
    with _session_review_db() as db:
        db.execute("BEGIN")
        if session:
            rows = db.execute("""SELECT rowid, job, session, title FROM reviews WHERE place IS NOT NULL
                                 AND rowid = (SELECT MAX(rowid) FROM reviews WHERE session = ?)""", (session,)).fetchall()
            count = len(rows)
        else:
            count = db.execute("SELECT COUNT(*) FROM reviews WHERE place IS NOT NULL").fetchone()[0]
            rows = db.execute(f"""SELECT rowid, job, session, title FROM reviews
                                 WHERE place IS NOT NULL ORDER BY {_REVIEW_ORDER} LIMIT 2""").fetchall()
        reports = db.execute("SELECT COUNT(*) FROM reviews WHERE place IS NOT NULL AND COALESCE(kind, 'report') = 'report'").fetchone()[0]
        old = db.execute("SELECT COUNT(*) FROM reviews WHERE place IS NOT NULL AND arrived < ?",
                         (_session_today().isoformat(timespec="milliseconds"),)).fetchone()[0]
        head = None
        if rows:
            first = rows[0]
            more = db.execute("SELECT 1 FROM reviews WHERE session = ? AND rowid > ? LIMIT 1",
                              (first["session"], first["rowid"])).fetchone()
            head = {"job": first["job"], "can_reply": bool(first["session"]) and not more}
            if first["job"] != known:
                head.update(db.execute("""SELECT session, title, cwd, agent, request, result, outcome, arrived, purpose, kind, work, earlier
                                          FROM reviews LEFT JOIN review_origins USING(session) WHERE job = ?""",
                                       (first["job"],)).fetchone())
                if head.get("work"):
                    head["work"] = json.loads(head["work"])
    # 導入前から続く会話も、先頭に出たものだけ履歴から最初の依頼を補う。
    if head and head.get("session") and not head.get("purpose"):
        try:
            first_user = next((m["text"] for m in chat_history(head["session"])
                               if m.get("role") == "user" and m.get("text")), "")
        except (OSError, ValueError):
            first_user = ""
        head["purpose"] = _session_purpose(first_user)
        if first_user:
            with _session_review_db() as db:
                db.execute("INSERT OR IGNORE INTO review_origins VALUES (?, ?)", (head["session"], head["purpose"]))
    return {"count": count, "head": head, "next": rows[1]["title"] if len(rows) > 1 else None, "reports": reports, "old": old}


def _session_bulk_seen(where, params=(), session=None):
    """条件に合う返事をまとめて確認済みにする。各会話の最新の返事だった会話を返す。
    session を渡すと、その会話を終わりにして、今動いている仕事の返事も出さない。"""
    with _CHAT_LOCK, _session_review_db() as db:
        db.execute("BEGIN IMMEDIATE")
        if session:
            db.execute("INSERT OR REPLACE INTO closed_sessions VALUES (?, ?)",
                       (session, dt.datetime.now().isoformat(timespec="seconds")))
        rows = db.execute(f"SELECT rowid, job, session FROM reviews WHERE place IS NOT NULL AND {where}", params).fetchall()
        read = [session] if session else []
        for row in rows:
            if row["session"] and row["session"] not in read and not db.execute("SELECT 1 FROM reviews WHERE session = ? AND rowid > ? LIMIT 1",
                                                 (row["session"], row["rowid"])).fetchone():
                read.append(row["session"])
            db.execute("UPDATE reviews SET place = NULL, request = '', result = '', work = NULL WHERE job = ?", (row["job"],))
    return read


_SESSION_BRIEFS = {}


def _session_digest(running):
    """Summarize pending work without loading chat histories or calling external services."""
    import session_brief
    import session_follow
    global _SESSION_BRIEFS
    links, snapshots, fresh = {}, {}, {}
    active = {r["id"] for r in running if r["id"]}
    sources = session_brief.sources(DATA, work_folders)
    # Pending jobs are immutable. Reuse only short summaries, and only while still pending.
    previous = _SESSION_BRIEFS
    if (GEN / "session_reviews.sqlite3").is_file():
        with _session_review_db() as db:
            db.execute("BEGIN")
            links = dict(db.execute("SELECT session, task FROM session_tasks"))
            pending = db.execute(f"""SELECT job, session, arrived FROM reviews
                                     WHERE place IS NOT NULL ORDER BY {_REVIEW_ORDER}""").fetchall()
            for job, sid, arrived in pending:
                if sid in active:
                    continue
                task = links.get(sid)
                key = (GEN, job, arrived, task)
                cached = previous.get(key)
                if cached and cached[0][0] is sources[0] and cached[0][1] == sources[1]:
                    snapshots[key] = None
                else:
                    item = dict(db.execute("""SELECT job, session, agent, title, cwd, kind, work, request, result
                                              FROM reviews WHERE job = ?""", (job,)).fetchone())
                    snapshots[key] = {**item, "task": task}
    # Release the database read lock before ranking rules and formatting excerpts.
    for key, item in snapshots.items():
        fresh[key] = previous[key] if item is None else (sources, session_brief.brief(sources, item))
    _SESSION_BRIEFS = fresh
    for run in running:
        run["task"] = links.get(run["id"])
        if run["request"]:
            rules = session_brief.candidates(sources, run, run["request"])
            run["conflict"] = session_brief.conflict(rules, [run["request"]])
    enabled = bridge_ai_enabled()
    with _CHAT_LOCK:
        rows = [{**entry, "follow": _session_follow_status(CHAT_JOBS.get(entry["job"], {}))}
                for _, entry in fresh.values()]
    return {"items": rows, "ai": enabled, "unavailable": sources[0] is None,
            "prompts": {lang: {k: session_follow.prompt(k, lang) for k in session_follow.PROMPTS}
                        for lang in session_follow.LANGUAGES}}


def _session_inspect(req):
    import session_brief
    if not bridge_ai_enabled() or req.get("consent") is not True or not isinstance(req.get("job"), str):
        raise ValueError("AIによる確認を開始できません。")
    with _session_review_db() as db:
        row = db.execute("""SELECT job, session, request, result, cwd, task FROM reviews
                            LEFT JOIN session_tasks USING(session) WHERE place IS NOT NULL AND job = ?""",
                         (req["job"],)).fetchone()
    if not row or row["task"] != req.get("task"):
        raise ValueError("対象の返事かタスクが変わりました。")
    try:
        return session_brief.analyze(ROOT, session_brief.sources(DATA, work_folders), dict(row))
    except Exception:
        # Do not include provider errors, user content or credential details in the response.
        raise ValueError("AIによる確認を完了できませんでした。") from None


def ai_sessions_review(req):
    action, jid = req.get("action"), req.get("job")
    read_session = None
    reply_job = None
    if action == "inspect":
        return _session_inspect(req)
    if action == "read":   # 普段のチャットで、その会話の返事を読んだ・続けて送った
        sid = req.get("session")
        if not isinstance(sid, str) or not sid:
            raise ValueError("読んだ会話を指定してください")
        read = _session_bulk_seen("session = ?", (_chat_session_id(sid),))
        if req.get("brief"):   # スマホから。判断待ちの本文は返さず件数だけ
            return {**ai_sessions_count({}), "read_sessions": read}
        return {**_session_review_queue(), "read_sessions": read, "reply_job": None}
    if action in ("reports", "old", "close"):
        if action == "reports":   # 報告（質問・失敗ではない返事）
            read = _session_bulk_seen("COALESCE(kind, 'report') = 'report'")
        elif action == "old":     # 前日までに届いた返事（種類を問わない）
            read = _session_bulk_seen("arrived < ?", (_session_today().isoformat(timespec="milliseconds"),))
        else:                     # この会話は終わり
            sid = req.get("session")
            if not isinstance(sid, str) or not sid:
                raise ValueError("終わりにする会話を指定してください")
            sid = _chat_session_id(sid)
            read = _session_bulk_seen("session = ?", (sid,), session=sid)
        return {**_session_review_queue(), "read_sessions": read, "reply_job": None}
    if action not in ("seen", "later", "reply") or not isinstance(jid, str) or not jid:
        raise ValueError("確認する返事と操作を指定してください")
    # 同じカードを複数の窓で操作しても、次のカードや別の会話には作用しない。
    with _CHAT_LOCK, _session_review_db() as db:
        db.execute("BEGIN IMMEDIATE")
        if req.get("session") and action in ("seen", "reply"):
            row = db.execute("SELECT rowid, * FROM reviews WHERE session = ? AND job = ? AND place IS NOT NULL",
                             (req["session"], jid)).fetchone()
        else:
            row = db.execute(f"SELECT rowid, * FROM reviews WHERE place IS NOT NULL ORDER BY {_REVIEW_ORDER} LIMIT 1").fetchone()
        if row and row["job"] == jid:
            if action == "later":
                db.execute("UPDATE reviews SET later = 1, place = (SELECT MAX(place) + 1 FROM reviews) WHERE job = ?", (jid,))
            else:
                latest = not db.execute("SELECT 1 FROM reviews WHERE session = ? AND rowid > ? LIMIT 1",
                                        (row["session"], row["rowid"])).fetchone()
                if action == "reply":
                    message = str(req.get("message") or "").strip()
                    if not row["session"] or not latest:
                        raise ValueError("元の会話を開いて最新の返事を確認してください")
                    if req.get("session") and isinstance(req.get("chat"), dict):
                        chat = req["chat"]
                        reply_job = chat_start_request({**chat, "session": row["session"],
                                                       "active_session": chat.get("active_session") or row["native"]})
                    else:
                        if not message:
                            raise ValueError("返事を入力してください")
                        reply_job = chat_start(message, row["session"], row["model"], row["mode"], effort=row["effort"],
                                               active_session=row["native"])
                # 確認後は本文を解放する。同じ会話の古い結果から誤って返信しないよう順番の印を残す。
                db.execute("UPDATE reviews SET place = NULL, request = '', result = '', work = NULL WHERE job = ?", (jid,))
                if latest:
                    read_session = row["session"]
        elif action == "reply":
            raise ValueError("この返事は別の画面で処理されました。一覧を更新してください")
    return {**_session_review_queue(), "read_session": read_session, "reply_job": reply_job}


def ai_sessions_overview(query):
    from agents import AGENTS
    import settings
    import session_follow

    # watch は前回動いていたジョブ。after は最後に見たジョブで、更新の間に始まって
    # 終わった短い返事も拾う。初回やサーバー再起動前の返事を新着にしない。
    watch = set(query.get("watch", []))
    after = (query.get("after") or [None])[0]
    added = after == "empty"
    running, finished = [], []
    with _CHAT_LOCK:
        for jid, job in CHAT_JOBS.items():
            if not job["done"] or added or jid in watch:
                row = {"job": jid, "id": job["session"], "agent": job["agent"], "started": job["started"],
                       "cwd": job["cwd"], "title": (job.get("title") or "")[:80]}
                if job["done"]:
                    finished.append(row)
                else:
                    phase, tool = chat_activity.phase(job["events"])
                    # 会話名とは別に、今回本人が送った依頼だけを短く出す。
                    request = " ".join((job.get("user_request") or "").split(None, 100))
                    approvals = job.get("approvals")
                    # 最後に動きがあってからの秒数。承認待ちは人を待っているので止まっているとはみなさない。
                    count, now = len(job["events"]), time.monotonic()
                    if job.get("_sd_seen", (None,))[0] != count:
                        job["_sd_seen"] = (count, now)
                    pending = len(getattr(approvals, "pending", ())) or int(phase == "approval")
                    idle = int(now - job["_sd_seen"][1])
                    if "brief" in query:
                        row.update(follow=_session_follow_status(job), can_follow=session_follow.allowed(job))
                    running.append({**row, "phase": phase, "tool": tool, "approvals": pending,
                                    "request": request[:120] + ("…" if len(request) > 120 else ""),
                                    "stalled": idle if not pending and idle >= _SESSION_STALL else 0})
            if jid == after:
                added = True
        cursor = next(reversed(CHAT_JOBS), "empty")
    if any(r["error"] is None for r in _session_queue_rows()):
        _session_queue_dispatch()
    profile = load_profile() if (DATA / "profile.yaml").exists() else {}
    limits = {agent: settings.chat_defaults(profile, agent)["max_running"] for agent in ("claude", *AGENTS)}
    result = {"running": running, "finished": finished, "cursor": cursor, "limit": settings.CHAT_RUNNING_DEFAULT,
              "limits": limits, "queue": _session_queue_rows()}
    if query.get("conversation"):
        sid = _chat_session_id(query["conversation"][0])
        result["turn"] = _session_review_queue((query.get("turn") or [None])[0], session=sid)["head"]
        result["chat_options"] = True
    if "review" in query:
        result["review"] = _session_review_queue(query["review"][0])
        unread = query.get("unread", [])[:100]
        if unread and (GEN / "session_reviews.sqlite3").is_file():
            with _session_review_db() as db:
                ids = ",".join("?" for _ in unread)
                tracked = {r[0] for r in db.execute(f"SELECT DISTINCT session FROM reviews WHERE session IN ({ids})", unread)}
            unread = [sid for sid in unread if sid not in tracked]
        result["older_unread"] = unread
        if query.get("brief") == ["1"]:
            try:
                result["brief"] = _session_digest(running)
            except Exception:
                result["brief"] = {"unavailable": True, "items": []}
    if query.get("catalog") == ["1"]:
        links = _session_tasks()
        result["sessions"] = [{**{k: s.get(k) for k in ("id", "title", "cwd", "updated", "agent", "model", "parent", "running", "active_session")},
                               "task": links.get(s.get("id"))} for s in chat_all_sessions()]
        result["agents"] = {a["id"]: a["label"] for a in chat_agents() if a["ok"]}
    return result


def ai_sessions_count(_query):
    """判断待ちの件数だけ（チャット左の入口の印）。本文は読まない。"""
    if not (GEN / "session_reviews.sqlite3").is_file():
        return {"count": 0}
    with _session_review_db() as db:
        return {"count": db.execute("SELECT COUNT(*) FROM reviews WHERE place IS NOT NULL").fetchone()[0]}


pack_register("ai-sessions", get={"/api/ai-sessions": ai_sessions_overview, "/api/ai-sessions/count": ai_sessions_count},
              post={"/api/ai-sessions/follow": ai_sessions_follow, "/api/ai-sessions/review": ai_sessions_review,
                    "/api/ai-sessions/task": ai_sessions_task, "/api/ai-sessions/queue": ai_sessions_queue}, chat_completed=[_session_review_record, _session_queue_after])
