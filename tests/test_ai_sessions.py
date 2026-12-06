"""一覧の取得だけで会話本文を読まず、承認と新着の実際の変化を拾う。"""
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import tasks
import agents
import settings


def job(session, *, done=False, events=()):
    return {"session": session, "agent": "claude", "title": "下書きの確認", "cwd": "/work",
            "started": "2026-12-01T10:00:00", "done": done, "events": list(events)}


class SessionOverview(unittest.TestCase):
    def setUp(self):
        data = Path(self.enterContext(TemporaryDirectory()))
        self.enterContext(patch.object(tasks, "DATA", data))
        (data / "profile.yaml").write_text("chat_defaults: {claude: {max_running: 3}, codex: {max_running: 6}}\n")
        self.jobs = {}
        self.enterContext(patch.object(tasks, "CHAT_JOBS", self.jobs))
        self.catalog = self.enterContext(patch.object(tasks, "chat_all_sessions", return_value=[
            {"id": "root", "title": "会話", "parent": None, "history": "private"}]))
        self.enterContext(patch.object(tasks, "chat_agents", return_value=[
            {"id": "claude", "ok": True, "label": "Claude"}, {"id": "other", "ok": False, "label": "Other"}]))

    def test_pending_approval_phase_and_catalog(self):
        run = self.jobs["a"] = job("root", events=[
            {"k": "tool", "name": "Edit", "text": "private"},
            {"k": "tool", "name": "Read", "sub": "child"},
            {"k": "approve", "id": "one", "detail": "private"}])
        run["approvals"] = SimpleNamespace(pending={"one": {}})
        run["user_request"] = "次の一手を\n  確認して " + "あ" * 120
        self.jobs["b"] = job(None)
        result = tasks.ai_sessions_overview({})
        self.catalog.assert_not_called()
        self.assertNotIn("private", str(result))
        self.assertEqual(result["limit"], settings.CHAT_RUNNING_DEFAULT)
        self.assertEqual(result["limits"]["claude"], 3)
        self.assertEqual(result["limits"]["codex"], 6)
        self.assertEqual(result["limits"]["antigravity"], settings.CHAT_RUNNING_DEFAULT)
        first, second = result["running"]
        self.assertEqual((first["approvals"], first["phase"], first["tool"]), (1, "tool", "Edit"))
        self.assertTrue(first["request"].startswith("次の一手を 確認して "))
        self.assertEqual((len(first["request"]), first["request"][-1]), (121, "…"))
        self.assertEqual((second["phase"], second["id"]), ("start", None))
        self.assertEqual(second["request"], "")
        run["approvals"].pending.clear()
        run["events"].append({"k": "delta", "text": "private"})
        result = tasks.ai_sessions_overview({"catalog": ["1"]})
        self.assertEqual((result["running"][0]["phase"], result["running"][0]["approvals"]), ("write", 0))
        self.assertEqual(result["agents"], {"claude": "Claude"})
        self.assertNotIn("history", result["sessions"][0])

    def test_codex_command_completion_updates_the_running_phase(self):
        codex = agents.Codex()
        command = {"item": {"type": "command_execution", "command": "private"}}
        run = self.jobs["a"] = job("root", events=codex.parse({"type": "item.started", **command}, {}))
        run["agent"] = "codex"
        self.assertEqual(tasks.ai_sessions_overview({})["running"][0]["phase"], "tool")
        command["item"]["exit_code"] = 1
        result = codex.parse({"type": "item.completed", **command}, {})
        self.assertEqual(result[0]["k"], "toolerr")
        run["events"].extend(result)
        current = tasks.ai_sessions_overview({})["running"][0]
        self.assertEqual((current["phase"], current["tool"]), ("after", None))
        self.assertNotIn("private", str(current))

    def test_quiet_running_work_is_reported_as_stalled_unless_waiting_for_approval(self):
        quiet = self.jobs["a"] = job("one", events=[{"k": "tool", "name": "Bash"}])
        waiting = self.jobs["b"] = job("two")
        waiting["approvals"] = SimpleNamespace(pending={"x": {}})
        clock = 1000.0
        with patch.object(tasks.time, "monotonic", side_effect=lambda: clock):
            self.assertEqual([r["stalled"] for r in tasks.ai_sessions_overview({})["running"]], [0, 0])
            clock += tasks._SESSION_STALL + 5
            self.assertEqual([r["stalled"] for r in tasks.ai_sessions_overview({})["running"]], [tasks._SESSION_STALL + 5, 0])
            quiet["events"].append({"k": "delta", "text": "続き"})
            self.assertEqual(tasks.ai_sessions_overview({})["running"][0]["stalled"], 0)

    def test_new_replies_between_polls_and_after_restart(self):
        self.assertEqual(tasks.ai_sessions_overview({})["cursor"], "empty")
        self.jobs["old"] = job("old", done=True)
        self.assertEqual(tasks.ai_sessions_overview({"after": ["empty"]})["finished"][0]["job"], "old")
        self.jobs["a"] = job("one")
        first = tasks.ai_sessions_overview({})
        self.assertEqual(first["finished"], [])
        self.jobs["a"]["done"] = True
        self.jobs["b"] = job("two", done=True)
        result = tasks.ai_sessions_overview({"after": [first["cursor"]], "watch": ["a"]})
        self.assertEqual([s["job"] for s in result["finished"]], ["a", "b"])
        self.assertEqual(tasks.ai_sessions_overview({"after": [result["cursor"]]})["finished"], [])
        self.assertEqual(tasks.ai_sessions_overview({"after": ["previous-server"]})["finished"], [])


class SessionQueue(unittest.TestCase):
    def setUp(self):
        self.enterContext(patch.object(tasks, "GEN", Path(self.enterContext(TemporaryDirectory()))))
        self.enterContext(patch.object(tasks, "DATA", tasks.GEN))
        (tasks.DATA / "profile.yaml").write_text("chat_defaults: {claude: {max_running: 2}}\n")
        self.jobs = {}
        self.enterContext(patch.object(tasks, "CHAT_JOBS", self.jobs))
        self.started = []

        def start(body):
            if body.get("message") == "壊れた依頼":
                raise ValueError("フォルダが見つかりません")
            jid = f"job{len(self.started)}"
            self.started.append(body)
            self.jobs[jid] = {**job(None), "agent": body.get("agent", "claude")}
            return jid
        self.enterContext(patch.object(tasks, "chat_start_request", side_effect=start))

    def add(self, message, agent="claude", **chat):
        return tasks.ai_sessions_queue({"action": "add", "agent": agent, "cwd": "/work",
                                        "chat": {"message": message, "mode": "safe", "agent": agent, "secret": "x", **chat}})

    def test_full_slots_queue_requests_and_start_them_in_order_when_a_slot_frees(self):
        for i in range(2):
            self.jobs[f"busy{i}"] = job(None)
        self.assertIsNone(self.add("一件目")["job"])
        queue = self.add("二件目")["queue"]
        self.assertEqual([q["title"] for q in queue], ["一件目", "二件目"])
        self.assertEqual(self.add("Codex の依頼", agent="codex")["job"], "job0", "空いている AI はすぐ始める")
        self.jobs["busy0"]["done"] = True
        tasks._session_queue_dispatch()
        self.assertEqual([b["message"] for b in self.started], ["Codex の依頼", "一件目"])
        self.assertNotIn("secret", self.started[1])
        self.assertEqual([q["title"] for q in tasks.ai_sessions_overview({})["queue"]], ["二件目"])
        self.jobs["busy1"]["done"] = True
        self.assertEqual(tasks.ai_sessions_overview({})["queue"], [], "一覧の更新でも空き枠に始める")
        self.assertEqual(len(self.started), 3)

    def test_failed_reservation_waits_for_retry_and_can_be_cancelled(self):
        for i in range(2):
            self.jobs[f"busy{i}"] = job(None)
        self.add("壊れた依頼")
        self.add("次の依頼")
        self.jobs["busy0"]["done"] = True
        self.jobs["busy1"]["done"] = True
        tasks._session_queue_dispatch()
        broken, = tasks._session_queue_rows()
        self.assertEqual(broken["error"], "フォルダが見つかりません")
        self.assertEqual([b["message"] for b in self.started], ["次の依頼"])
        tasks._session_queue_dispatch()
        self.assertEqual(len(self.started), 1, "失敗した予約は自動で繰り返さない")
        self.assertEqual(tasks.ai_sessions_queue({"action": "retry", "id": broken["id"]})["queue"][0]["error"], "フォルダが見つかりません")
        self.assertEqual(tasks.ai_sessions_queue({"action": "cancel", "id": broken["id"]})["queue"], [])
        with self.assertRaises(ValueError):
            self.add("  ")


class SessionReview(unittest.TestCase):
    def setUp(self):
        self.enterContext(patch.object(tasks, "GEN", Path(self.enterContext(TemporaryDirectory()))))
        self.enterContext(patch.object(tasks, "_chat_session_rows", return_value=[]))
        self.send = self.enterContext(patch.object(tasks, "chat_start", return_value="new-job"))

    def record(self, key, sid=None, **fields):
        source = job(sid or key, done=True, events=[{"k": "tool", "name": "Read", "text": "internal"},
                                                  {"k": "text", "text": "返事 " + key}, {"k": "done", "ok": True}])
        source.update(user_request="本人の依頼 " + key, native=sid or key, reply_mode="safe",
                      reply_model="example", reply_effort="high")
        tasks._session_review_record(key, {**source, **fields})

    def queue(self, known="first", unread=()):
        return tasks.ai_sessions_overview({"review": [known], "unread": unread})

    def test_fifo_restart_new_arrivals_later_and_idempotent_ack(self):
        self.assertEqual(tasks.ai_sessions_count({}), {"count": 0})
        self.assertIsNone(self.queue()["review"]["head"])
        self.record("b", started="2026-12-01T10:09:00")
        self.record("a", started="2026-12-01T10:00:00")
        self.record("b")
        self.record("c")
        with patch.object(tasks, "CHAT_JOBS", {}):
            result = self.queue(unread=["b", "old"])
        self.assertEqual(result["older_unread"], ["old"])
        queue = result["review"]
        self.assertEqual((queue["count"], queue["head"]["job"], queue["head"]["request"], queue["head"]["result"]),
                         (3, "b", "本人の依頼 b", "返事 b"))
        self.assertNotIn("internal", str(queue))
        self.assertNotIn("result", self.queue("b")["review"]["head"])
        self.assertEqual(tasks.ai_sessions_review({"action": "later", "job": "b"})["head"]["job"], "a")
        ack = {"action": "seen", "job": "a"}
        for _ in range(2):
            self.assertEqual(tasks.ai_sessions_review(ack)["head"]["job"], "c")
        self.assertEqual(tasks.ai_sessions_review({"action": "seen", "job": "c"})["head"]["job"], "b")
        self.assertEqual(tasks.ai_sessions_review({"action": "seen", "job": "b"})["count"], 0)
        self.assertEqual(self.queue(unread=["b"])["older_unread"], [])
        self.send.assert_not_called()

    def test_reply_uses_specific_turn_and_settings_only_advances_on_success(self):
        self.record("one", "s")
        self.record("two", "s")
        # 同じ会話に新しい返事が届くと、古い返事は答えられないので判断待ちから外し、件数だけ残す。
        head = self.queue()["review"]
        self.assertEqual((head["count"], head["head"]["job"], head["head"]["can_reply"], head["head"]["earlier"]), (1, "two", True, 1))
        answer = {"action": "reply", "job": "one", "message": "火曜日にします"}
        with self.assertRaises(ValueError):
            tasks.ai_sessions_review(answer)
        self.send.assert_not_called()
        answer["job"] = "two"
        self.send.side_effect = ValueError("空き枠がありません")
        with self.assertRaisesRegex(ValueError, "空き枠"):
            tasks.ai_sessions_review(answer)
        self.assertEqual(self.queue()["review"]["head"]["job"], "two")
        self.send.side_effect = None
        self.assertEqual(tasks.ai_sessions_review(answer)["count"], 0)
        self.send.assert_called_with("火曜日にします", "s", "example", "safe", effort="high", active_session="s")
        with self.assertRaises(ValueError):
            tasks.ai_sessions_review(answer)
        self.assertEqual(self.send.call_count, 2)

    def test_original_request_survives_review_and_long_answer_keeps_last_question(self):
        ask = "来週の予定を照合し、候補を二つ出してほしい。"
        self.record("first", "s", new_thread=True, user_request=ask)
        tasks.ai_sessions_review({"action": "seen", "job": "first"})
        text = ("資料の確認結果。\n" * 2000) + "どちらを先に進めますか？"
        self.record("again", "s", user_request="その方向で。", events=[{"k":"text","text":text},{"k":"done","ok":True}])
        head = self.queue()["review"]["head"]
        self.assertEqual((head["purpose"], head["request"], head["result"]), (ask, "その方向で。", text))

    def test_conversation_can_review_its_latest_reply_without_advancing_other_work(self):
        sid = "10000000-1000-4000-8000-000000000001"
        other = "10000000-1000-4000-8000-000000000002"
        self.record("meeting", other, new_thread=True)
        self.record("draft", sid, new_thread=True)
        self.record("revision", sid)
        selected = {"conversation": [sid], "review": ["first"]}
        view = tasks.ai_sessions_overview(selected)
        self.assertEqual(view["review"]["head"]["job"], "meeting")
        self.assertEqual((view["turn"]["job"], view["turn"]["purpose"]), ("revision", "本人の依頼 draft"))
        self.assertEqual(tasks.ai_sessions_overview({**selected, "turn": ["revision"]})["turn"],
                         {"job": "revision", "can_reply": True})
        reply = {"session": sid, "job": "revision", "action": "reply", "message": "そこだけ直して"}
        for invalid in ({**reply, "job": "draft"}, {**reply, "session": other}):
            with self.assertRaises(ValueError):
                tasks.ai_sessions_review(invalid)
        self.send.assert_not_called()
        sent = tasks.ai_sessions_review(reply)
        self.assertEqual((sent["reply_job"], sent["read_session"], sent["count"], sent["head"]["job"]),
                         ("new-job", sid, 1, "meeting"))
        with self.assertRaises(ValueError):
            tasks.ai_sessions_review(reply)
        self.send.assert_called_once_with("そこだけ直して", sid, "example", "safe", effort="high", active_session=sid)
        # 確認が済んだ最新の返事を、同じ会話の古い未確認の返事に巻き戻さない。
        self.assertIsNone(tasks.ai_sessions_overview(selected)["turn"])
        self.record("final", sid)
        for _ in range(2):
            result = tasks.ai_sessions_review({"session": sid, "job": "final", "action": "seen"})
            self.assertEqual((result["head"]["job"], result["count"]), ("meeting", 1))

    def test_blocked_work_comes_first_and_reports_can_be_cleared_together(self):
        self.record("report", "r")
        self.record("failed", "f", events=[{"k": "done", "ok": False, "text": "失敗"}])
        self.record("question", "q", events=[{"k": "text", "text": "下書きです。\n\nどちらにしますか？"}, {"k": "done", "ok": True}])
        self.record("choices", "c", events=[{"k": "text", "text": "案です。\n\n```choices\n選ぶ\n- A\n- B\n```"}, {"k": "done", "ok": True}])
        self.record("report2", "r2")
        queue = self.queue()["review"]
        self.assertEqual((queue["head"]["job"], queue["head"]["kind"], queue["next"], queue["reports"], queue["count"]),
                         ("question", "question", "下書きの確認", 2, 5))
        tasks.ai_sessions_review({"action": "later", "job": "question"})
        self.assertEqual(self.queue()["review"]["head"]["job"], "choices")
        done = tasks.ai_sessions_review({"action": "reports"})
        self.assertEqual((sorted(done["read_sessions"]), done["count"], done["reports"], done["head"]["job"]),
                         (["r", "r2"], 3, 0, "choices"))
        self.assertEqual(tasks.ai_sessions_review({"action": "seen", "job": "choices"})["head"]["job"], "failed")

    def test_closed_conversation_and_replies_before_today_can_be_cleared(self):
        sid = "10000000-1000-4000-8000-00000000000a"
        other = "10000000-1000-4000-8000-00000000000b"
        self.record("q1", sid, events=[{"k": "text", "text": "どちらにしますか？"}, {"k": "done", "ok": True}])
        self.record("r1", sid)
        self.record("o1", other)
        done = tasks.ai_sessions_review({"action": "close", "session": sid})
        self.assertEqual((done["read_sessions"], done["count"], done["head"]["job"]), ([sid], 1, "o1"))
        # 終わりにする前から動いていた仕事の返事は出さず、あとで話しかけた返事は出す。
        self.record("late", sid, started="2000-01-01T00:00:00")
        self.assertEqual(self.queue()["review"]["count"], 1)
        self.record("again", sid, started="2999-01-01T00:00:00")
        self.record("again2", sid)
        self.assertEqual(self.queue()["review"]["count"], 2)
        with self.assertRaises(ValueError):
            tasks.ai_sessions_review({"action": "close", "session": "bad"})
        # 前日までに届いた返事は、種類を問わずまとめて確認できる。
        with tasks._session_review_db() as db:
            db.execute("UPDATE reviews SET arrived = '2000-01-01T00:00:00.000+09:00' WHERE job IN ('o1', 'again')")
        self.assertEqual(self.queue()["review"]["old"], 1)
        done = tasks.ai_sessions_review({"action": "old"})
        self.assertEqual((done["read_sessions"], done["count"], done["old"], done["head"]["job"]), ([other], 1, 0, "again2"))

    def test_changed_files_and_last_test_results_are_summarized(self):
        events = [
            {"k": "tool", "name": "Edit", "text": "/work/app/main.py", "path": "/work/app/main.py", "pending": True},
            {"k": "edit", "name": "Edit", "path": "/work/app/main.py", "add": 3, "del": 1},
            {"k": "edit", "name": "Edit", "path": "/work/app/main.py", "add": 2, "del": 0},
            {"k": "tool", "name": "Edit", "text": "/work/README.md", "path": "/work/README.md"},
            {"k": "tool", "name": "Read", "path": "/work/sub.py", "sub": "child"},
            {"k": "tool", "name": "Bash", "text": "python3 -m unittest tests.test_main"},
            {"k": "toolerr", "text": "FAILED"},
            {"k": "tool", "name": "Bash", "text": "node tests/app.browser.cjs x"},
            {"k": "toolerr", "text": "Timeout"},
            {"k": "tool", "name": "Bash", "text": "ls"},
            {"k": "toolerr", "text": "no such file"},
            {"k": "tool", "name": "Bash", "text": "python3 -m unittest tests.test_main"},
            {"k": "text", "text": "直しました。"}, {"k": "done", "ok": True}]
        self.record("code", "s", events=events)
        head = self.queue()["review"]["head"]
        self.assertEqual(head["work"], {"files": [{"path": "app/main.py", "add": 5, "del": 1}, {"path": "README.md", "add": 0, "del": 0}],
                                        "file_count": 2, "add": 5, "del": 1,
                                        "tests": [{"cmd": "python3 -m unittest tests.test_main", "ok": True},
                                                  {"cmd": "node tests/app.browser.cjs x", "ok": False}]})
        self.assertEqual(head["kind"], "failed", "落ちたままのテストがある報告は先に確認する")
        self.record("plain", "t")
        tasks.ai_sessions_review({"action": "seen", "job": "code"})
        self.assertNotIn("work", self.queue()["review"]["head"].get("work") or {})

    def test_older_queue_without_kind_is_upgraded(self):
        import sqlite3
        with sqlite3.connect(tasks.GEN / "session_reviews.sqlite3") as db:
            db.execute("""CREATE TABLE reviews (job TEXT PRIMARY KEY, session TEXT, native TEXT, title TEXT, cwd TEXT,
                agent TEXT, request TEXT, result TEXT, outcome TEXT, arrived TEXT, mode TEXT, model TEXT, effort TEXT, place INTEGER)""")
            db.execute("INSERT INTO reviews (job, session, result, outcome, place) VALUES ('old', 's', '報告', 'done', 1)")
            db.execute("INSERT INTO reviews (job, session, result, outcome, place) VALUES ('ask', 't', '進めますか？', 'done', 2)")
        self.assertEqual(self.queue()["review"]["head"]["job"], "ask")

    def test_reading_in_the_normal_chat_clears_that_conversation_only(self):
        sid = "10000000-1000-4000-8000-0000000000c1"
        other = "10000000-1000-4000-8000-0000000000c2"
        self.record("mine", sid)
        self.record("theirs", other)
        done = tasks.ai_sessions_review({"action": "read", "session": sid})
        self.assertEqual((done["read_sessions"], done["count"], done["head"]["job"]), ([sid], 1, "theirs"))
        self.assertEqual(tasks.ai_sessions_review({"action": "read", "session": sid})["read_sessions"], [], "二度目は何もしない")
        with self.assertRaises(ValueError):
            tasks.ai_sessions_review({"action": "read", "session": "bad"})
        # 読んだあとに届いた返事は、また判断待ちに出す（終わりにした会話とは違う）。
        self.record("later", sid)
        self.assertEqual(self.queue()["review"]["count"], 2)
        self.assertEqual(tasks.ai_sessions_count({}), {"count": 2})
        # スマホから（brief）は件数だけを返し、判断待ちの本文は返さない。
        brief = tasks.ai_sessions_review({"action": "read", "session": other, "brief": True})
        self.assertEqual(brief, {"count": 1, "read_sessions": [other]})

    def test_older_replies_in_the_same_conversation_are_merged(self):
        import sqlite3
        with sqlite3.connect(tasks.GEN / "session_reviews.sqlite3") as db:
            db.execute("""CREATE TABLE reviews (job TEXT PRIMARY KEY, session TEXT, native TEXT, title TEXT, cwd TEXT,
                agent TEXT, request TEXT, result TEXT, outcome TEXT, arrived TEXT, mode TEXT, model TEXT, effort TEXT, place INTEGER,
                kind TEXT, later INTEGER NOT NULL DEFAULT 0, work TEXT)""")
            for i, (job, sid) in enumerate([("a1", "s"), ("b1", "t"), ("a2", "s"), ("a3", "s")]):
                db.execute("INSERT INTO reviews (job, session, result, outcome, place, kind) VALUES (?, ?, '報告', 'done', ?, 'report')",
                           (job, sid, i + 1))
        queue = self.queue()["review"]
        self.assertEqual((queue["count"], queue["head"]["job"]), (2, "b1"))
        tasks.ai_sessions_review({"action": "seen", "job": "b1"})
        head = self.queue()["review"]["head"]
        self.assertEqual((head["job"], head["earlier"], head["can_reply"]), ("a3", 2, True))
        self.record("a4", "s")
        head = self.queue()["review"]["head"]
        self.assertEqual((head["job"], head["earlier"]), ("a4", 3))

    def test_task_is_linked_from_the_request_and_can_be_changed(self):
        sid, other = "10000000-1000-4000-8000-000000000001", "10000000-1000-4000-8000-000000000002"
        projects = [{"tasks": [{"id": "PROJ-1"}, {"id": "PROJ-2"}]}]
        self.enterContext(patch.object(tasks, "load_projects", return_value=projects))
        self.enterContext(patch.object(tasks, "chat_all_sessions", return_value=[{"id": sid}, {"id": other}]))
        self.enterContext(patch.object(tasks, "chat_agents", return_value=[]))
        self.record("one", sid, user_request="PROJ-9 ではなく PROJ-2 の見積を確認して")
        self.record("two", other, user_request="ほかの仕事")
        links = lambda: {s["id"]: s["task"] for s in tasks.ai_sessions_overview({"catalog": ["1"]})["sessions"]}
        self.assertEqual(links(), {sid: "PROJ-2", other: None})
        tasks.ai_sessions_task({"session": sid, "task": ""})
        self.record("three", sid, user_request="PROJ-1 もお願い")
        self.assertEqual(links()[sid], None, "本人が外したひも付けは自動で戻さない")
        self.assertEqual(tasks.ai_sessions_task({"session": other, "task": "PROJ-1"})["task"], "PROJ-1")
        self.assertEqual(links()[other], "PROJ-1")
        with self.assertRaises(ValueError):
            tasks.ai_sessions_task({"session": other, "task": "PROJ-404"})

    def test_compact_chat_preserves_attachments_model_and_speed(self):
        self.record("first", "other")
        self.record("selected", "same", native="active")
        images = [{"media_type": "image/png", "data": "sample"}]
        chat = {"message": "", "images": images, "model": "opus", "mode": "safe", "effort": "high", "service_tier": "fast"}
        request = {"action": "reply", "job": "selected", "session": "same", "chat": chat}
        result = tasks.ai_sessions_review(request)
        self.send.assert_called_once_with("", "same", "opus", "safe", None, None, images, None, None, "active", None, "high",
                                          request_id=None, local_controls=False, development=False, service_tier="fast")
        self.assertEqual((result["reply_job"], result["head"]["job"]), ("new-job", "first"))
        with self.assertRaises(ValueError):
            tasks.ai_sessions_review(request)
