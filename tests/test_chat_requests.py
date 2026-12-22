"""Bot の承認から、チャットの実行と元の会話への結果返送まで。"""
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from pathlib import Path
import json
import sqlite3
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
from agents import Codex
from bots import Bots, parse_result
from chat_requests import ChatRequests
import tasks
import chat_delegation
import chat_development
import chat_outside
import chat_plan

REAL_CHAT_START = tasks.chat_start

SESSION = "10000000-1000-4000-8000-000000000001"
DESTINATION = "20000000-1000-4000-8000-000000000002"
BATCH = "2" * 32


class ChatRequestTest(unittest.TestCase):
    def setUp(self):
        root = Path(self.enterContext(TemporaryDirectory()))
        data = root / "data"
        data.mkdir()
        self.profile = data / "profile.yaml"
        self.profile.write_text("{}\n")
        self.queue = ChatRequests(root / ".bridge")
        self.bots = Bots(root)
        self.bots._save_inbox([{
            "id": "run-1", "bot": "secretary", "name": "秘書", "proposals": [
                {"title": "資料をまとめる", "ask": "資料をまとめてください", "state": "pending"},
                {"title": "報告案", "draft": "報告します", "state": "pending"},
            ],
        }])
        self.jobs = {}
        self.enterContext(patch.multiple(tasks, ROOT=root, DATA=data, GEN=self.queue.path.parent, CHAT_JOBS=self.jobs,
                                         bots_obj=lambda: self.bots,
                                         chat_agents=lambda: [{"id": "claude", "ok": True}],
                                         chat_all_sessions=lambda: [{"id": SESSION}, {"id": DESTINATION, "title": "確認担当"}],
                                         _chat_thread_id=lambda sid: sid,
                                         _chat_active_native=lambda sid: sid, _chat_agent_of=lambda sid: "claude",
                                         _chat_mentioned_dirs=lambda *_: [], claude_sessions=lambda: [],
                                         chat_history=lambda *_: [{"role": "user", "text": "元の会話"}]))
        self.start = self.enterContext(patch.object(tasks, "chat_start", side_effect=self.start_chat))

    def start_chat(self, *args, **kwargs):
        jid = str(len(self.jobs))
        self.jobs[jid] = {"session": args[1], "agent": kwargs.get("agent") or "claude", "done": False, "events": []}
        return jid

    def request(self):
        tasks.bot_chat_request("run-1", 0, "claude")

    def current(self):
        return self.queue.for_bot("secretary")[0]

    def test_approval_is_idempotent_and_result_returns_after_browser_closes(self):
        with ThreadPoolExecutor(max_workers=2) as threads:
            list(threads.map(lambda _: self.request(), range(2)))
        self.assertEqual(len(self.queue.for_bot("secretary")), 1)
        self.assertEqual(self.bots.inbox()[0]["proposals"][0]["state"], "approved")
        self.profile.write_text("chat_defaults: {claude: {max_running: 1}}\n")
        self.jobs["live"] = {"agent": "claude", "done": False}
        tasks.chat_requests_tick(self.queue)
        self.start.assert_not_called()
        self.assertEqual(self.current()["state"], "queued")
        self.jobs.clear()
        tasks.chat_requests_tick(self.queue)
        tasks.chat_requests_tick(self.queue)
        self.start.assert_called_once()
        self.assertEqual(self.start.call_args.args[1:], (None, None, "safe"))
        self.assertIn("資料をまとめてください", self.start.call_args.args[0])
        job = self.jobs["0"]
        self.assertTrue(job["auto_title"])
        self.assertEqual(job["user_request"], "資料をまとめてください")
        job["session"] = SESSION
        tasks.chat_requests_tick(self.queue)
        self.assertEqual(self.current()["state"], "running")
        self.assertEqual(self.queue.session_refs()[SESSION]["bot"], "secretary")
        job.update(done=True, events=[
            {"k": "text", "text": "これから編集します"},
            {"k": "tool", "name": "Edit"},
            {"k": "text", "text": "完了しました。 [資料](./report.md)"},
            {"k": "done", "ok": True},
        ])
        tasks.chat_requests_tick(self.queue)
        tasks.chat_requests_tick(self.queue)
        row = ChatRequests(self.queue.path.parent).for_bot("secretary")[0]
        self.assertEqual(row["result"], "完了しました。 [資料](./report.md)")
        self.assertEqual(row["state"], "done")
        self.start.assert_called_once()

    def test_restart_keeps_queue_and_interruption_requires_retry(self):
        self.request()
        self.queue.recover()
        self.assertEqual(self.current()["state"], "queued")
        tasks.chat_requests_tick(self.queue)
        self.jobs.clear()
        self.queue.recover()
        tasks.chat_requests_tick(self.queue)
        self.assertEqual(self.current()["state"], "interrupted")
        self.start.assert_called_once()
        self.queue.retry(self.current()["id"])
        self.start.side_effect = RuntimeError("起動できませんでした")
        tasks.chat_requests_tick(self.queue)
        self.assertEqual(self.current()["state"], "failed")
        self.assertEqual(self.current()["result"], "起動できませんでした")

    def test_queue_skips_full_agent_and_uses_other_agents_last_slot(self):
        targets = [{"kind": "new-chat", "id": agent, "message": "資料の確認"}
                   for agent in ("claude", "codex", "codex")]
        with patch.object(tasks, "chat_agents", return_value=[{"id": a, "ok": True} for a in ("claude", "codex")]):
            tasks.delegate_requests(self.batch_request(targets=targets))
        for agent, count in (("claude", 4), ("codex", 3)):
            for i in range(count):
                self.jobs[f"{agent}-{i}"] = {"agent": agent, "done": False}
        tasks.chat_requests_tick(self.queue)
        self.assertEqual([r["state"] for r in self.queue.batch_members(BATCH)], ["queued", "running", "queued"])
        self.jobs["claude-0"]["done"] = True
        tasks.chat_requests_tick(self.queue)
        self.assertEqual([r["state"] for r in self.queue.batch_members(BATCH)], ["running", "running", "queued"])

    def test_queued_request_reports_why_it_has_not_started(self):
        with patch.object(tasks, "chat_agents", return_value=[{"id": a, "ok": True} for a in ("claude", "codex")]):
            tasks.delegate_requests(self.batch_request(targets=[
                {"kind": "new-chat", "id": "codex", "message": "資料の確認"},
                {"kind": "chat", "id": DESTINATION, "message": "続きの確認"}]))

        def waits():
            rows = tasks.chat_bot_request_status([SESSION])["sessions"][SESSION]
            return {r["message"]: r.get("wait") for r in rows}

        self.assertEqual(waits(), {"資料の確認": None, "続きの確認": None})
        tasks.chat_requests_tick(self.queue, dispatch=False)
        self.assertEqual(waits(), {"資料の確認": "restart", "続きの確認": "restart"})
        for i in range(4):
            self.jobs[f"codex-{i}"] = {"agent": "codex", "done": False}
        self.jobs["busy"] = {"agent": "claude", "session": DESTINATION, "done": False}
        tasks.chat_requests_tick(self.queue)
        self.assertEqual(waits(), {"資料の確認": "slot", "続きの確認": "target"})
        self.start.assert_not_called()
        self.jobs.clear()
        tasks.chat_requests_tick(self.queue)
        self.assertEqual(waits(), {"資料の確認": None, "続きの確認": None})
        self.assertEqual(self.start.call_count, 2)

    def test_request_can_be_cancelled_until_it_starts_and_sent_again(self):
        agents = [{"id": "codex", "ok": True}]
        req = self.batch_request(targets=[{"kind": "new-chat", "id": "codex", "message": m} for m in ("絵", "図")])

        def cancel(rid, session=SESSION):
            return tasks.chat_bot_request({"action": "cancel-bot-request", "session": session, "request": rid})["requests"]

        with patch.object(tasks, "chat_agents", return_value=agents):
            tasks.delegate_requests(req)
            first, second = [r["id"] for r in self.queue.batch_members(BATCH)]
            with self.assertRaisesRegex(ValueError, "取り消せません"):
                cancel(first, DESTINATION)
            self.assertEqual([r["id"] for r in cancel(first)], [second])
            self.assertEqual(cancel(second), [])
            tasks.chat_requests_tick(self.queue)
            self.start.assert_not_called()   # neither the request nor the automatic resume runs
            self.assertEqual(self.queue.batches("waiting") + self.queue.batches("ready"), [])
            tasks.delegate_requests(req)
        first, second = [r["id"] for r in self.queue.batch_members(BATCH)]
        self.queue.claim(first)
        with self.assertRaisesRegex(ValueError, "取り消せません"):
            cancel(first)
        self.queue.bind(first, "first-child")
        self.queue.finish(first, "failed", "中断")
        self.queue.retry(first, SESSION)
        cancel(first)   # withdrawing a retry keeps the earlier attempt
        self.assertEqual(self.queue.child_refs(), {"first-child": SESSION})
        self.assertEqual(self.queue.batch_members(BATCH)[0]["state"], "interrupted")

    def test_only_ask_proposals_can_be_sent(self):
        with self.assertRaisesRegex(ValueError, "チャットで頼める案"):
            tasks.bot_chat_request("run-1", 1, "claude")
        self.assertEqual(self.queue.for_bot("secretary"), [])
        self.assertEqual(self.bots.inbox()[0]["proposals"][1]["state"], "pending")

    def define_bots(self):
        self.bots.dir.mkdir(parents=True)
        (self.bots.dir / "secretary.yaml").write_text("name: 秘書\nrole: 記録を確認する\n", encoding="utf-8")
        (self.bots.dir / "watcher.yaml").write_text("name: 見張り役\nrole: 予定を確認する\n", encoding="utf-8")
        self.bots.claude = "claude"

    def prepare_bot_request(self, *, auto_resume=True):
        self.define_bots()
        req = dict(action="bot-request", session=SESSION, bot="secretary", request="1" * 32,
                   message="期限を調査してください", auto_resume=auto_resume)
        self.assertEqual(tasks.chat_bot_request(req), tasks.chat_bot_request(req))
        return req

    def complete_bot(self, text, *, auto_resume=True):
        req = self.prepare_bot_request(auto_resume=auto_resume)
        service = self.bots

        def run_bot(bid, *, trigger, request):
            self.assertEqual(request["message"], req["message"])
            argv = service._argv(service.get(bid), request)
            self.assertEqual(argv[argv.index("-p") + 1], req["message"])
            self.assertEqual(argv[argv.index("--tools") + 1], "Read,Grep,Glob")
            self.assertIn("--strict-mcp-config", argv)
            self.assertNotIn("元の会話", argv)
            service._save_inbox([*service.inbox(), {"id": request["bot_run"], "bot": bid, "state": "done",
                                                   **parse_result(text, delegated=True)}])

        with patch.object(service, "start", side_effect=run_bot) as start_bot:
            service.running["other"] = None
            tasks.chat_requests_tick(self.queue)
            start_bot.assert_not_called()
            service.running.clear()
            tasks.chat_requests_tick(self.queue)
            start_bot.assert_called_once()
        return req["request"]

    def test_bot_result_resumes_same_session_once_when_chat_is_available(self):
        rid = self.complete_bot('```json\n{"summary":"期限は金曜日です","needs_approval":false}\n```')
        self.jobs["manual"] = {"session": SESSION, "agent": "claude", "done": False}
        tasks.chat_requests_tick(self.queue)
        self.start.assert_not_called()
        self.assertEqual(self.queue.for_session(SESSION)[0]["continuation"], "ready")
        self.jobs.clear()
        for i in range(4):
            self.jobs[f"other-{i}"] = {"agent": "claude", "done": False}
        tasks.chat_requests_tick(self.queue)
        self.assertEqual(self.queue.for_session(SESSION)[0]["continuation"], "ready")
        self.start.assert_not_called()
        for job in self.jobs.values():
            job["agent"] = "codex"
        tasks.chat_requests_tick(self.queue)
        tasks.chat_requests_tick(self.queue)
        self.start.assert_called_once()
        self.assertEqual(self.start.call_args.args[1:], (SESSION, None, "reply"))
        self.assertIn("期限は金曜日です", self.start.call_args.args[0])
        continued = self.jobs["4"]
        self.assertEqual(continued["bot_continuation"], rid)
        continued.update(done=True, events=[{"k": "text", "text": "続きです"}, {"k": "done", "ok": True}])
        tasks.chat_requests_tick(self.queue)
        self.assertEqual(self.queue.for_session(SESSION)[0]["continuation"], "done")
        self.assertEqual(self.queue.for_session(SESSION)[0]["result"], "期限は金曜日です")

    def test_bot_proposal_requires_approval_even_if_bot_marks_it_optional(self):
        self.complete_bot('```json\n{"summary":"更新を提案します","needs_approval":false,'
                          '"proposals":[{"title":"更新","ask":"資料を編集"}]}\n```')
        tasks.chat_requests_tick(self.queue)
        self.start.assert_not_called()
        self.assertEqual(self.queue.for_session(SESSION)[0]["continuation"], "approval")

    def test_result_without_auto_resume_stays_available(self):
        self.complete_bot('```json\n{"summary":"期限は金曜日です","needs_approval":false}\n```', auto_resume=False)
        tasks.chat_requests_tick(self.queue)
        self.start.assert_not_called()
        self.assertEqual(self.queue.for_session(SESSION)[0]["continuation"], "off")

    def test_restart_does_not_repeat_a_continuation_that_already_started(self):
        self.complete_bot('```json\n{"summary":"期限は金曜日です","needs_approval":false}\n```')
        tasks.chat_requests_tick(self.queue)
        self.assertEqual(self.queue.for_session(SESSION)[0]["continuation"], "running")
        self.jobs.clear()
        self.queue.recover()
        tasks.chat_requests_tick(self.queue)
        self.start.assert_called_once()
        row = self.queue.for_session(SESSION)[0]
        self.assertEqual(row["continuation"], "interrupted")
        self.assertEqual(row["result"], "期限は金曜日です")

    def test_stage_one_database_is_upgraded_without_losing_existing_request(self):
        self.queue.path.parent.mkdir(exist_ok=True)
        with closing(sqlite3.connect(self.queue.path)) as db:
            db.executescript("""
                CREATE TABLE requests (
                    id TEXT PRIMARY KEY, bot TEXT, bot_name TEXT, run TEXT, proposal INTEGER, title TEXT,
                    message TEXT, agent TEXT, at TEXT, state TEXT NOT NULL DEFAULT 'queued', session TEXT, result TEXT,
                    UNIQUE(run, proposal)
                );
                INSERT INTO requests VALUES ('old', 'secretary', '秘書', 'run-1', 0, 'title',
                     'request', 'claude', '2026-11-30', 'done', 'session-1', 'previous result');
            """)
        self.assertEqual(self.current()["result"], "previous result")
        self.prepare_bot_request()
        self.assertEqual(len(self.queue.for_bot("secretary")), 1)
        self.assertEqual(len(self.queue.for_session(SESSION)), 1)

    def test_codex_continuation_preserves_session_and_limits_tools(self):
        with patch("codex_setup.is_managed", return_value=False):
            argv = Codex().argv("codex", "調査結果", SESSION, None, "reply", tasks.ROOT, tasks.ROOT, [], "")
        self.assertEqual(argv[-3:], ["resume", SESSION, "調査結果"])
        self.assertEqual(argv[argv.index("--sandbox") + 1], "read-only")
        self.assertIn("--ignore-user-config", argv)
        self.assertIn("shell_tool", argv)
        self.assertIn("mcp_servers={}", argv)
        self.assertNotIn("sandbox_workspace_write.network_access=true", argv)

    def batch_request(self, *, auto_resume=True, targets=None):
        return dict(action="delegate", session=SESSION, request=BATCH, auto_resume=auto_resume,
                    targets=targets or [
                        {"kind": "bot", "id": "watcher", "message": "期限の確認"},
                        {"kind": "chat", "id": DESTINATION, "message": "資料の確認"},
                    ])

    def test_chat_waits_for_bot_and_existing_chat_then_resumes_once(self):
        self.define_bots()
        req = self.batch_request()
        self.assertEqual(tasks.delegate_requests(req), tasks.delegate_requests(req))
        changed = self.batch_request(targets=[{"kind": "bot", "id": "watcher", "message": "違う依頼"}])
        with self.assertRaisesRegex(ValueError, "別の依頼"):
            tasks.delegate_requests(changed)
        self.assertEqual(len(self.queue.batch_members(BATCH)), 2)
        self.jobs["busy"] = {"session": DESTINATION, "agent": "claude", "done": False}

        def report(bid, *, trigger, request):
            self.bots._save_inbox([{**request, "id": request["bot_run"], "state": "done",
                                   "summary": "bot の結果", "needs_approval": False}])

        with patch.object(self.bots, "start", side_effect=report):
            tasks.chat_requests_tick(self.queue)
            tasks.chat_requests_tick(self.queue)
        self.start.assert_not_called()
        self.assertEqual(self.queue.batches("waiting")[0]["id"], BATCH)
        self.jobs.clear()
        tasks.chat_requests_tick(self.queue)
        self.start.assert_called_once()
        self.assertEqual(self.start.call_args.args[1:], (DESTINATION, None, "reply"))
        self.assertEqual(self.queue.for_session(DESTINATION)[0]["session"], SESSION)
        self.jobs["0"].update(done=True, events=[{"k": "text", "text": "既存チャットの結果"}, {"k": "done", "ok": True}])
        for _ in range(3):
            tasks.chat_requests_tick(self.queue)
        self.assertEqual(self.start.call_count, 2)
        self.assertEqual(self.start.call_args.args[1:], (SESSION, None, "reply"))
        self.assertIn("bot の結果", self.start.call_args.args[0])
        self.assertIn("既存チャットの結果", self.start.call_args.args[0])

    def test_failed_batch_member_is_retried_without_repeating_successful_members(self):
        self.define_bots()
        tasks.delegate_requests(self.batch_request())
        bot, chat = self.queue.batch_members(BATCH)
        self.queue.claim(bot["id"])
        self.queue.finish(bot["id"], "done", "bot の結果")
        self.queue.claim(chat["id"])
        self.queue.finish(chat["id"], "failed", "失敗")
        self.queue.update_batches()
        self.assertEqual(self.queue.batches("blocked")[0]["id"], BATCH)
        self.queue.retry(chat["id"], SESSION)
        self.assertEqual([r["id"] for r in self.queue.waiting()], [chat["id"]])
        self.assertFalse(self.queue.waiting(bots=True))
        self.queue.claim(chat["id"])
        self.queue.finish(chat["id"], "done", "チャットの結果")
        self.queue.update_batches()
        self.assertEqual(self.queue.batches("ready")[0]["id"], BATCH)
        self.queue.batch_state(BATCH, "ready", "running")
        self.queue.recover()
        self.assertEqual(self.queue.batches("interrupted")[0]["id"], BATCH)
        self.assertFalse(self.queue.batches("ready"))

    def test_bot_proposal_can_delegate_to_other_bot_and_summarize_once(self):
        self.define_bots()
        req = self.batch_request(targets=[{"kind": "bot", "id": "watcher", "message": "期限を確認"}])
        req.update(run="run-1", index=0)
        tasks.delegate_requests(req, origin_bot="secretary")
        tasks.delegate_requests(req, origin_bot="secretary")
        self.request()  # 同じ案の「チャットで頼む」を再送しても、追加で起動しない
        self.assertEqual(len(self.queue.for_bot("secretary")), 1)

        def report(bid, *, trigger, request):
            self.bots._save_inbox([*self.bots.inbox(), {"id": request["bot_run"], "state": "done",
                                                     "summary": "期限は金曜です", "needs_approval": False}])

        with patch.object(self.bots, "start", side_effect=report) as runner:
            for _ in range(4):
                tasks.chat_requests_tick(self.queue)
        first, followup = runner.call_args_list
        self.assertEqual(first.args, ("watcher",))
        self.assertEqual(first.kwargs["request"]["source_bot"], "secretary")
        self.assertEqual(followup.args, ("secretary",))
        self.assertIn("期限は金曜です", followup.kwargs["request"]["message"])
        self.assertEqual(self.queue.batches("done")[0]["result"], "期限は金曜です")

    def test_batch_with_bot_proposal_waits_for_review(self):
        self.define_bots()
        tasks.delegate_requests(self.batch_request())
        bot, chat = self.queue.batch_members(BATCH)
        self.queue.claim(bot["id"])
        self.queue.finish_bot(bot["id"], {"state": "done", "summary": "編集案", "needs_approval": True})
        self.queue.claim(chat["id"])
        self.queue.finish(chat["id"], "done", "報告")
        tasks.chat_requests_tick(self.queue)
        self.start.assert_not_called()
        self.assertEqual(self.queue.batches("approval")[0]["id"], BATCH)

    def test_chat_can_start_new_chat_in_same_folder_and_resume(self):
        agents = [{"id": "claude", "ok": True}, {"id": "codex", "label": "Codex", "ok": True}]
        req = self.batch_request(targets=[{"kind": "new-chat", "id": "codex", "message": "絵を作って"},
                                          {"kind": "new-chat", "id": "codex", "message": "図も作って"}])
        with patch.multiple(tasks, chat_agents=lambda: agents, _chat_cwd=lambda project, native: Path("/origin")):
            self.assertEqual(tasks.delegate_requests(req, local_controls=True),
                             tasks.delegate_requests(req, local_controls=True))   # 同じ ID の再送は1件
            self.assertEqual([r["target_name"] for r in self.queue.batch_members(BATCH)], ["新しいチャット（Codex）"] * 2)
            tasks.chat_requests_tick(self.queue)
        self.assertEqual(self.start.call_count, 2)
        self.assertTrue(all(call.kwargs["ask"] for call in self.start.call_args_list))
        call = self.start.call_args_list[0]
        self.assertEqual(call.args[1:4], (None, None, "safe"))
        self.assertEqual((call.kwargs["agent"], call.kwargs["folder"]), ("codex", Path("/origin")))
        for jid in ("0", "1"):
            self.assertEqual(self.jobs[jid]["continuation_history"], 1)
            self.jobs[jid]["session"] = f"child-{jid}"
        tasks.chat_requests_tick(self.queue)
        self.assertEqual(self.queue.child_refs(), {"child-0": SESSION, "child-1": SESSION})
        for jid in ("0", "1"):
            self.jobs[jid].update(done=True, events=[{"k": "text", "text": f"結果{jid}"}, {"k": "done", "ok": True}])
        for _ in range(3):
            tasks.chat_requests_tick(self.queue)
        self.assertEqual(self.start.call_count, 3)
        self.assertEqual(self.start.call_args.args[1:], (SESSION, None, "reply"))
        self.assertIn("結果0", self.start.call_args.args[0])
        self.assertEqual(self.queue.child_refs(), {"child-0": SESSION, "child-1": SESSION})   # 一覧で親の下に出す
        self.assertEqual({r["session"] for r in self.queue.batch_members(BATCH)}, {SESSION})
        missing = self.batch_request(targets=[{"kind": "new-chat", "id": "gemini", "message": "確認"}])
        missing["request"] = "3" * 32
        with self.assertRaisesRegex(ValueError, "CLI"):
            tasks.delegate_requests(missing)

    def test_request_cannot_enable_approvals_without_local_pc(self):
        req = self.batch_request(targets=[{"kind": "new-chat", "id": "codex", "message": "資料の確認",
                                          "ask_approval": True}])
        with patch.object(tasks, "chat_agents", return_value=[{"id": "codex", "ok": True}]):
            tasks.delegate_requests(req)
            tasks.delegate_requests(req, local_controls=True)
            tasks.chat_requests_tick(self.queue)
        self.assertEqual(self.start.call_count, 1)
        self.assertFalse(self.start.call_args.kwargs["ask"])

    def remembered_turn(self, mode="auto"):
        self.jobs["person"] = {"session": SESSION, "done": True, "agent": "claude", "reply_agent": "claude",
                               "person_sent": True, "reply_mode": mode, "reply_model": "sonnet", "reply_effort": "high"}
        self.jobs["reply"] = {"session": SESSION, "done": True, "agent": "claude", "reply_agent": "claude",
                              "person_sent": True, "reply_mode": "reply"}

    def ready_delegation(self, *, local=True, request=None):
        req = request or self.batch_request(targets=[{"kind": "new-chat", "id": "claude", "message": "Review"}])
        tasks.delegate_requests(req, local_controls=local)
        for row in self.queue.batch_members(req["request"]):
            self.assertTrue(self.queue.claim(row["id"]))
            self.queue.bind(row["id"], DESTINATION)
            self.queue.finish(row["id"], "done", "Reviewed")
        self.queue.update_batches()

    def test_resume_uses_server_settings_after_restart_and_marks_sources_before_start(self):
        self.remembered_turn("allow-all")
        req = self.batch_request(targets=[{"kind": "new-chat", "id": "claude", "message": "Review"}])
        req.update(mode="unrestricted", model="opus", effort="low", resume_settings={"mode": "unrestricted"})
        self.ready_delegation(request=req)
        chat_outside.mark_delegation(tasks.ROOT, DESTINATION, [], "docs.example")
        self.jobs.clear()
        queue = ChatRequests(self.queue.path.parent)
        queue.recover()

        def start(*args, **kwargs):
            self.assertEqual(chat_outside.status(tasks.ROOT, SESSION), ["delegated result", "docs.example"])
            return self.start_chat(*args, **kwargs)

        self.start.side_effect = start
        tasks.chat_requests_tick(queue)
        tasks.chat_requests_tick(queue)
        self.start.assert_called_once()
        self.assertEqual(self.start.call_args.args[1:], (SESSION, "sonnet", "auto"))
        self.assertEqual(self.start.call_args.kwargs, {"effort": "high", "local_controls": True, "delegation_resume": True})
        self.assertIn("差分を自分で確かめ", self.start.call_args.args[0])

    def test_resume_eligibility_checks_modes_and_every_member(self):
        self.remembered_turn()
        self.ready_delegation()
        batch, members = self.queue.batch(BATCH), self.queue.batch_members(BATCH)
        for mode, expected in [("safe", "safe"), ("auto", "auto"), ("auto-deny", "auto-deny"),
                               ("allow-all", "auto"), ("unrestricted", "auto")]:
            with self.subTest(mode=mode):
                saved = json.loads(batch["resume_settings"])
                updated = {**batch, "resume_settings": json.dumps({**saved, "mode": mode})}
                self.assertEqual(chat_delegation.resume_options(updated, members, "claude")["mode"], expected)
        for origin, rows, agent in [
            ({**batch, "resume_settings": None}, members, "claude"),
            ({**batch, "origin_bot": "helper"}, members, "claude"),
            (batch, [{**members[0], "state": "failed"}], "claude"),
            (batch, [{**members[0], "target_chat": DESTINATION}], "claude"),
            (batch, [{**members[0], "direction": "chat-to-bot"}], "claude"),
            (batch, members, "codex"),
        ]:
            with self.subTest(origin=origin, rows=rows, agent=agent):
                self.assertIsNone(chat_delegation.resume_options(origin, rows, agent))
        with patch.object(tasks, "_chat_agent_of", return_value="codex"):
            tasks.chat_requests_tick(self.queue)
        self.assertEqual(self.start.call_args.args[1:], (SESSION, None, "reply"))

    def test_remote_cannot_enable_tool_resume_with_a_local_turn_in_history(self):
        self.remembered_turn()
        self.ready_delegation(local=False)
        self.assertIsNone(self.queue.batch(BATCH)["resume_settings"])
        tasks.chat_requests_tick(self.queue)
        self.assertEqual(self.start.call_args.args[1:], (SESSION, None, "reply"))
        self.assertIn("delegated result", chat_outside.status(tasks.ROOT, SESSION))

    def test_bot_and_existing_chat_results_cannot_capture_pc_permissions(self):
        self.remembered_turn()
        self.ready_delegation(request=self.batch_request(
            targets=[{"kind": "chat", "id": DESTINATION, "message": "Review"}]))
        self.assertIsNone(self.queue.batch(BATCH)["resume_settings"])
        tasks.chat_requests_tick(self.queue)
        self.assertEqual(self.start.call_args.args[1:], (SESSION, None, "reply"))

    def test_failed_source_mark_blocks_resume_and_opt_out_leaves_no_mark(self):
        self.remembered_turn()
        self.ready_delegation()
        with patch("chat_outside._save", side_effect=OSError("Marker storage unavailable")):
            tasks.chat_requests_tick(self.queue)
        self.start.assert_not_called()
        row = self.queue.batch(BATCH)
        self.assertEqual((row["state"], row["error"]), ("failed", "Marker storage unavailable"))
        chat_delegation.mark_result(tasks.ROOT, {"preferences": {"outside_guard": False}}, SESSION, [])
        self.assertEqual(chat_outside.status(tasks.ROOT, SESSION), [])

    def test_fresh_send_approval_does_not_reuse_prior_send_approval(self):
        event = {"tool_name": "Bash", "tool_input": {"command": "git push origin topic"}}
        normal = chat_outside.Guard(tasks.ROOT, lambda: SESSION, lambda _: None, can_allow=True)
        normal.allow(["git push origin"])
        chat_delegation.mark_result(tasks.ROOT, {}, SESSION, [])
        self.assertEqual(normal.hook(event), {})
        fresh = chat_outside.Guard(tasks.ROOT, lambda: SESSION, lambda _: None, can_allow=True, fresh_sends=True)
        self.assertEqual(fresh.hook(event)["hookSpecificOutput"]["permissionDecision"], "ask")
        self.assertEqual(fresh.card("Bash", event["tool_input"]), (["delegated result"], []))

    def test_old_batch_schema_preserves_rows_and_adds_resume_settings(self):
        self.queue.path.parent.mkdir(exist_ok=True)
        with closing(sqlite3.connect(self.queue.path)) as db:
            db.executescript("""
                CREATE TABLE request_batches (
                    id TEXT PRIMARY KEY, origin_chat TEXT, origin_bot TEXT, proposal_run TEXT, proposal_index INTEGER,
                    state TEXT NOT NULL, error TEXT, bot_run TEXT, result TEXT, UNIQUE (proposal_run, proposal_index)
                );
                INSERT INTO request_batches (id, state, result) VALUES ('old', 'done', 'Previous result');
            """)
        old = self.queue.batch("old")
        self.assertEqual(old["result"], "Previous result")
        self.assertIsNone(old["resume_settings"])

    def test_tool_resume_launch_matches_normal_claude_arguments(self):
        def mentioned(message, _cwd):
            return ["/outside"] if "/outside" in message else []

        with patch.multiple(tasks, _claude_bin=lambda: "claude", load_ui=lambda: {"language": "ja"},
                            _chat_cwd=lambda *_: tasks.ROOT, _chat_mentioned_dirs=mentioned), \
                patch("chat_approve._listen", return_value=12345), \
                patch("skill_pick.for_claude", return_value=("", None, None)) as pick, \
                patch("chat_plan.saved", return_value=chat_plan.FULL), \
                patch("journal_owner.launch", side_effect=OSError("Captured launch")) as launch:
            for message, options in [("Continue", {}), ("Review the result mentioning /outside", {"delegation_resume": True})]:
                with self.assertRaisesRegex(OSError, "Captured launch"):
                    REAL_CHAT_START(message, SESSION, "sonnet", "auto", effort="high", local_controls=True, **options)
        pick.assert_called_once()
        first, second = [call.args[1] for call in launch.call_args_list]
        self.assertEqual(first, second)

    def test_handed_over_files_are_named_in_the_resumed_message_but_never_in_the_persons_own(self):
        held = {"branch": "main", "reason": "Awaiting review", "files": {}}
        baseline = ("main", "0" * 40, set(), {}, {"child.txt": "0" * 40})
        calls = []

        def start(message, *_args, **options):
            calls.append((message, options["extra_system"]))
            return "started"

        with patch.multiple(tasks, _claude_bin=lambda: "claude", load_ui=lambda: {"language": "ja"},
                            _chat_cwd=lambda *_: tasks.ROOT, _chat_start_claude=start), \
                patch("chat_development.source", return_value=tasks.ROOT), \
                patch("chat_development.managed", return_value=False), \
                patch("chat_development.load_held", return_value=held), \
                patch("chat_development.direct_start", return_value=baseline), \
                patch("skill_pick.for_claude", return_value=("", None, None)):
            for options in ({}, {"delegation_resume": True}):
                REAL_CHAT_START("Continue", SESSION, "sonnet", "auto", effort="high", local_controls=True, **options)
        (typed, typed_system), (resumed, resumed_system) = calls
        self.assertEqual(typed, "Continue")
        self.assertIn("child.txt", typed_system)
        self.assertIn("child.txt", resumed)
        self.assertNotIn("child.txt", resumed_system)

    def test_unusual_git_state_does_not_stop_the_delegated_work(self):
        batch = {"resume_settings": "{}"}
        with patch("chat_development.direct_start", side_effect=subprocess.CalledProcessError(1, "git")), \
                patch("sys.stderr"):
            self.assertEqual(chat_delegation.child_baseline(tasks.ROOT, tasks.ROOT, batch),
                             (None, chat_delegation.TRANSFER_ERROR))
        self.assertEqual(chat_delegation.child_baseline(None, tasks.ROOT, batch), (None, None))

    def test_pc_request_dispatches_child_with_server_owned_handoff_context(self):
        self.remembered_turn()
        req = self.batch_request(targets=[{"kind": "new-chat", "id": "claude", "message": "Review"}])
        tasks.delegate_requests(req, local_controls=True)
        with patch.object(tasks, "_chat_cwd", return_value=tasks.ROOT):
            tasks.chat_requests_tick(self.queue)
        call = self.start.call_args
        self.assertEqual(call.args[1:], (None, None, "safe"))
        self.assertNotIn("local_controls", call.kwargs)
        self.assertEqual(call.kwargs["delegation_child"], (SESSION, self.queue.batch(BATCH)))

    def test_child_handoff_uses_existing_commit_checks_and_preserves_overlap(self):
        repo = tasks.ROOT.resolve() / "repo"
        repo.mkdir()

        def git(*args):
            return subprocess.check_output(["git", "-C", str(repo), *args], text=True).strip()

        git("init", "-q")
        git("config", "user.name", "Fixture")
        git("config", "user.email", "fixture@example.com")
        git("config", "commit.gpgsign", "false")
        git("commit", "--allow-empty", "-qm", "Initial")
        head = git("rev-parse", "HEAD")
        baseline = chat_development.direct_start(repo)

        def report(names):
            hashes = {name: git("hash-object", name) for name in names}
            return [{"k": "text", "text": chat_development.DIRECT_PREFIX + json.dumps(hashes)},
                    {"k": "done", "ok": True}]

        for name in ("child.txt", "overlap.txt", "parent.txt", "other.txt"):
            (repo / name).write_text(name)
        previous = {"branch": baseline[0], "reason": "Prior turn", "files": {
            "parent.txt": {"base": None, "digest": git("hash-object", "parent.txt")}}}
        chat_development.save_held(tasks.ROOT, SESSION, previous)
        child = {"cwd": str(repo), "development_baseline": baseline, "delegation_origin": SESSION,
                 "events": report(["child.txt", "parent.txt", "overlap.txt"]), "activity_started": 1}
        self.jobs["other"] = {"cwd": str(repo), "activity_started": 1, "events": [{"k": "edit", "path": "overlap.txt"}]}
        tasks._chat_commit_development(child, 0)
        self.assertEqual(git("rev-parse", "HEAD"), head)
        self.assertEqual(child["transfer_error"], "overlap")
        held = chat_development.load_held(tasks.ROOT, SESSION)
        self.assertEqual(set(held["files"]), {"child.txt", "parent.txt"})
        self.assertEqual(held["files"]["parent.txt"], previous["files"]["parent.txt"])

        resume = chat_development.direct_start(repo, held)
        tasks._chat_commit_development({"cwd": str(repo), "session": SESSION, "development_baseline": resume,
                                        "held_at_start": held, "events": report(["child.txt"]),
                                        "activity_started": 2}, 0)
        self.assertEqual(git("show", "--format=", "--name-only", "HEAD"), "child.txt")
        self.assertEqual(set(chat_development.load_held(tasks.ROOT, SESSION)["files"]), {"parent.txt"})
        self.assertIn("?? other.txt", git("status", "--short"))

    def test_retried_child_links_to_the_new_session(self):
        req = self.batch_request(targets=[{"kind": "new-chat", "id": "claude", "message": "資料の確認"}])
        tasks.delegate_requests(req)
        rid = self.queue.batch_members(BATCH)[0]["id"]
        self.queue.claim(rid)
        self.queue.bind(rid, "first-child")
        self.queue.finish(rid, "failed", "中断")
        self.queue.retry(rid, SESSION)
        self.assertIsNone(self.queue.for_session(SESSION)[0]["child_session"])
        self.queue.claim(rid)
        self.queue.bind(rid, "next-child")
        self.assertEqual(self.queue.for_session(SESSION)[0]["child_session"], "next-child")
        self.assertEqual(self.queue.child_refs(), {"first-child": SESSION, "next-child": SESSION})

    def test_rejects_self_and_duplicate_recipients_atomically(self):
        self.define_bots()
        with self.assertRaisesRegex(ValueError, "自分自身"):
            tasks.delegate_requests(self.batch_request(targets=[{"kind": "chat", "id": SESSION, "message": "確認"}]))
        target = {"kind": "bot", "id": "watcher", "message": "確認"}
        with self.assertRaisesRegex(ValueError, "重複"):
            tasks.delegate_requests(self.batch_request(targets=[target, target]))
        self.assertEqual(self.queue.for_session(SESSION), [])


class ChatWorkspaceArgsTest(unittest.TestCase):
    def test_outside_workspace_adds_dir_and_tasks_rules(self):
        with TemporaryDirectory() as ws, TemporaryDirectory() as other, patch.object(tasks, "ROOT", Path(ws)):
            ws = Path(ws).resolve()
            for mode in ("safe", "auto"):
                args, hint = tasks._chat_workspace_args(mode, Path(other))
                self.assertEqual(args[:2], ["--add-dir", str(ws)])
                self.assertIn(f"Bash(python3 {tasks.APP.resolve() / 'tools' / 'tasks.py'} *)", args)
                self.assertIn(f"Bash(BRIDGE_HOME={ws} python3 {tasks.APP.resolve() / 'tools' / 'tasks.py'} *)", args)
                self.assertIn(str(ws), hint)
            inside, hint = tasks._chat_workspace_args("auto", ws)
            self.assertNotIn("--add-dir", inside)
            self.assertEqual(hint, "")
            self.assertEqual(tasks._chat_workspace_args("reply", Path(other)), ([], ""))


if __name__ == "__main__":
    unittest.main()
