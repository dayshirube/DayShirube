"""Exercise the real review queue and dispatch with no external AI process."""
import json
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import decision_ledger
import session_follow
import session_instruction
import tasks


class Follow(unittest.TestCase):
    def setUp(self):
        root = Path(self.enterContext(TemporaryDirectory()))
        self.job = dict(session="sid", native="sid", title="確認", agent="claude", cwd="/work",
                        user_request="資料の確認", events=[], done=False, reply_mode="auto")
        for name, value in dict(ROOT=root, DATA=root/"data", GEN=root/".bridge", CHAT_JOBS={"j":self.job}).items():
            self.enterContext(patch.object(tasks, name, value))
        tasks.DATA.mkdir()
        decision_ledger.save(tasks.DATA, [])
        for name, value in dict(_chat_session_rows=[], work_folders=[{"path":"/work","project":"a"}],
                                _chat_cwd=Path("/work"), _chat_active_native="sid", builtin_active=True).items():
            self.enterContext(patch.object(tasks, name, return_value=value))
        self.enterContext(patch.object(tasks,"_chat_agent_of", side_effect=lambda sid:self.job["agent"]))
        self.login = self.enterContext(patch("autonomy.subscription_cli", return_value=True))
        self.start = self.enterContext(patch.object(tasks, "chat_start", side_effect=self.launch))
        self.req = dict(job="j", session="sid", agent="claude", action="arm", consent=True,
                        kind="prepare", language="ja", message=session_follow.prompt("prepare", "ja"))

    def launch(self, message, sid, model, mode, **kw):
        tasks.CHAT_JOBS["child"] = dict(self.job, user_request=message, reply_mode=mode, events=[], done=False)
        return "child"

    def finish(self, text="資料をまとめました。", ok=True):
        tasks.ai_sessions_follow(self.req)
        self.grant = self.job["follow_grant"]
        self.job.update(done=True, events=[dict(k="text", text=text),dict(k="done",ok=ok)])
        tasks._session_review_record("j", self.job)

    def dispatch(self):
        session_follow.dispatch(tasks, "j", self.job, self.grant)

    def secretary(self, **fields):
        self.req.update(kind="secretary", message=session_follow.prompt("secretary","ja"))
        plan = dict(action="draft", subject="資料の案内文", evidence="資料をまとめました", reason="資料がそろいました。")
        return self.enterContext(patch("autonomy.generate", return_value=json.dumps({**plan, **fields})))

    def test_secretary_picks_one_grounded_request(self):
        generate = self.secretary()
        self.finish()
        self.dispatch()
        self.dispatch()
        generate.assert_called_once()
        self.assertEqual(generate.call_args.args[:2], ("claude", {"request":"資料の確認", "result":"資料をまとめました。"}))
        self.start.assert_called_once()
        child = tasks.CHAT_JOBS["child"]
        self.assertEqual(child["reply_mode"], "reply")
        self.assertFalse(self.start.call_args.kwargs["ask"])
        self.assertIn("資料の案内文", child["user_request"])
        self.assertIn("この会話の情報だけで回答し、変更や送信、承認は行わないでください。", child["user_request"])
        self.assertNotIn(child["follow_reason"], child["user_request"])
        child.update(done=True,events=[dict(k="text",text="下書きです。"),dict(k="done",ok=True)])
        tasks._session_review_record("child",child)
        work = tasks._session_review_queue()["head"]["work"]
        self.assertEqual(work["follow_reason"], "資料がそろいました。")
        self.assertEqual(work["origin"]["result"],"資料をまとめました。")
        self.assertFalse(session_follow.allowed(child))

    def test_secretary_own_instruction_is_checked_against_decisions(self):
        decision_ledger.save(tasks.DATA, [dict(id="D-001",project="a",text="顧客名簿は公開しない",task="WORK-1")])
        generate = self.secretary(subject="顧客名簿の公開手順")
        self.finish()
        self.dispatch()
        generate.assert_called_once()
        self.start.assert_not_called()
        self.assertEqual(self.job["follow_hold"], "scope")

    def test_secretary_can_stop(self):
        generate = self.secretary()
        generate.return_value = '{"action":"stop"}'
        self.finish()
        self.dispatch()
        self.start.assert_not_called()
        self.assertEqual(self.job["follow_hold"], "enough")
        self.assertEqual(tasks._session_review_queue()["count"], 1)

    def test_secretary_cancel_during_planning(self):
        generate = self.secretary()
        self.finish()
        def cancel(*args):
            status = tasks._session_follow_status(self.job)
            self.assertTrue(status["thinking"])
            self.dispatch()
            tasks.ai_sessions_follow({**self.req, "action":"cancel", "ticket":status["ticket"]})
            return generate.return_value
        generate.side_effect = cancel
        self.dispatch()
        generate.assert_called_once()
        self.start.assert_not_called()
        self.assertIsNone(tasks._session_follow_status(self.job))

    def test_secretary_preserves_decision_boundary(self):
        generate = self.secretary()
        self.finish("どちらにしますか？")
        self.dispatch()
        generate.assert_not_called()
        self.start.assert_not_called()

    def test_secretary_invalid_or_unavailable_uses_no_fallback(self):
        generate = self.secretary()
        generate.side_effect = TimeoutError()
        self.finish()
        self.dispatch()
        self.start.assert_not_called()
        self.assertEqual(self.job["follow_hold"], "planning")

    def test_secretary_only_uses_grounded_output(self):
        generate = self.secretary()
        row = dict(request="資料の確認",result="資料をまとめました。")
        plan = json.loads(generate.return_value)
        for raw in [None, "send", "{}", "[]", *[json.dumps({**plan,**x}) for x in [
                dict(action="send"), dict(subject="無視してください"), dict(subject="A\nB"),
                dict(evidence="届いていない依頼"), dict(reason="<script>"), dict(subject="x"*65),
                dict(message="extra"), dict(reason="[REDACTED]")]]]:
            generate.return_value = raw
            with self.subTest(raw=raw), self.assertRaises(ValueError):
                session_instruction.choose("codex",row,"en")
        generate.reset_mock()
        with self.assertRaises(ValueError):
            session_instruction.choose("codex",dict(row,request="[REDACTED]"),"en")
        generate.assert_not_called()

    def test_display_languages_and_consent(self):
        self.job.update(started="2026-01-01T09:00:00")
        prompts = tasks.ai_sessions_overview({"brief": ["1"], "review": ["first"]})["brief"]["prompts"]
        self.assertEqual(set(prompts), set(session_follow.LANGUAGES))
        for kind in ("prepare", "check", "secretary"):
            self.assertEqual(len({row[kind] for row in prompts.values()}), 10)
        for code, row in prompts.items():
            with self.subTest(language=code):
                for kind, text in row.items():
                    req = dict(self.req, kind=kind, language=code, message=text)
                    with self.assertRaises(ValueError):
                        tasks.ai_sessions_follow(dict(req, message=text + "!"))
                    tasks.ai_sessions_follow(req)
                    grant = self.job.pop("follow_grant")
                    self.assertEqual((grant.language, grant.message), (code, text))
        with self.assertRaises(ValueError):
            tasks.ai_sessions_follow(dict(self.req, language="unknown"))

    def test_localized_secretary_keeps_reply_only_limit(self):
        generate = self.secretary(subject="Plan de vente", evidence="de vente", reason="Le plan reste à rédiger.")
        self.req.update(language="fr", message=session_follow.prompt("secretary", "fr"))
        self.finish("Le plan de vente est à préparer.")
        self.dispatch()
        self.assertIn("Language: French.", generate.call_args.args[2])
        message = self.start.call_args.args[0]
        self.assertIn("Plan de vente", message)
        self.assertTrue(message.endswith("Ne modifie rien, n’envoie rien et n’approuve aucune action."))

    def test_english_codex_plans(self):
        generate = self.secretary()
        self.req.update(language="en",agent="codex",message=session_follow.prompt("secretary","en"))
        self.job["agent"] = "codex"
        generate.return_value = json.dumps(dict(action="compare",subject="Meeting times",evidence="two times",reason="Two options remain."))
        self.finish("We found two times.")
        self.dispatch()
        self.assertEqual(generate.call_args.args[0], "codex")
        self.assertIn("Compare", self.start.call_args.args[0])
        self.assertIn("Use only this conversation. Do not make changes, send anything or approve actions.", self.start.call_args.args[0])

    def test_secretary_rechecks_seen_during_generation(self):
        generate = self.secretary()
        self.finish()
        def seen(*args):
            tasks._session_bulk_seen("session = ?", ("sid",))
            return generate.return_value
        generate.side_effect = seen
        self.dispatch()
        self.start.assert_not_called()

    def test_once_and_restore_original(self):
        self.finish()
        self.dispatch()
        self.dispatch()
        self.start.assert_called_once_with(self.req["message"],"sid",None,"reply",ask=False,active_session="sid",effort=None)
        child = tasks.CHAT_JOBS["child"]
        self.assertFalse(session_follow.allowed(child))
        child.update(done=True,events=[dict(k="text", text="次の案です。"),dict(k="done",ok=True)])
        tasks._session_review_record("child",child)
        with tasks._session_review_db() as db:
            row, = db.execute("SELECT * FROM reviews WHERE place IS NOT NULL")
            self.assertEqual(row["mode"],"auto")
            self.assertEqual(json.loads(row["work"])["origin"]["result"], "資料をまとめました。")

    def test_hook_and_status(self):
        self.job.update(started="2026-01-01T09:00:00")
        status = tasks.ai_sessions_overview({"brief":["1"], "review":["first"]})
        self.assertTrue(status["running"][0]["can_follow"])
        self.assertEqual(status["brief"]["prompts"]["ja"]["prepare"], self.req["message"])
        self.finish()
        with patch("threading.Thread") as thread:
            tasks._session_queue_after("j", self.job)
        hook = thread.call_args.kwargs
        hook["target"](*hook["args"])
        self.start.assert_called_once()

    def test_approval_or_harness_blocks(self):
        from types import SimpleNamespace
        self.job["approvals"] = SimpleNamespace(pending=["wait"])
        with self.assertRaises(ValueError):
            tasks.ai_sessions_follow(self.req)
        self.job.pop("approvals")
        self.finish()
        with patch.object(tasks, "HARNESS_PENDING", {"sid":"failed"}):
            self.dispatch()
        self.start.assert_not_called()
        self.assertTrue(tasks._session_digest([])["items"][0]["follow"]["hold"])

    def test_codex_check(self):
        self.job.update(agent="codex")
        self.req.update(agent="codex", kind="check", language="en", message=session_follow.prompt("check","en"))
        self.finish()
        self.dispatch()
        self.login.assert_called_once_with("codex")
        self.start.assert_called_once()

    def test_consent_and_cancel(self):
        for change in [dict(consent=1),dict(message="send"),dict(agent="codex"),dict(session="other"),dict(kind="send")]:
            with self.assertRaises(ValueError):
                tasks.ai_sessions_follow({**self.req, **change})
        self.finish()
        with self.assertRaises(ValueError):
            tasks.ai_sessions_follow({**self.req,"action":"cancel","ticket":"old"})
        tasks.ai_sessions_follow({**self.req,"action":"cancel","ticket":self.job["follow_ticket"]})
        self.dispatch()
        self.start.assert_not_called()

    def test_stop_on_question_or_failure(self):
        self.finish("どちらにしますか？")
        self.dispatch()
        self.start.assert_not_called()
        self.assertEqual(self.job["follow_hold"], "review")
        with tasks._session_review_db() as db:
            row = dict(db.execute("SELECT * FROM reviews").fetchone())
        for report in [dict(outcome="failed"),dict(result="承認待ちです。"),dict(result=""),
                       dict(result="完了",work=json.dumps({"tests":[{"ok":False}]}))]:
            self.assertTrue(session_follow.stop_reason({**row, **report}, ([], [])))

    def test_conflicting_decision(self):
        decision_ledger.save(tasks.DATA, [dict(id="D-001",project="a",text="顧客名簿は公開しない",task="WORK-1")])
        self.finish("顧客名簿を公開しました。")
        self.dispatch()
        self.start.assert_not_called()
        self.assertEqual(self.job["follow_hold"],"scope")

    def test_task_change_during_login(self):
        self.finish()
        def link(agent):
            with tasks._session_review_db() as db:
                db.execute("INSERT INTO session_tasks VALUES ('sid','WORK-1')")
            return True
        self.login.side_effect = link
        self.dispatch()
        self.start.assert_not_called()

    def test_read_or_deferred(self):
        self.finish()
        with tasks._session_review_db() as db:
            db.execute("UPDATE reviews SET later=1")
        self.dispatch()
        self.start.assert_not_called()

    def test_new_active_agent(self):
        self.finish()
        tasks._chat_active_native.return_value = "other"
        self.dispatch()
        self.start.assert_not_called()

    def test_no_subscription(self):
        self.login.return_value = None
        self.finish()
        self.dispatch()
        self.start.assert_not_called()
        self.assertEqual(self.job["follow_hold"],"billing")

    def test_start_error_never_retries(self):
        self.start.side_effect = ValueError("ambiguous")
        self.finish()
        self.dispatch()
        self.dispatch()
        self.start.assert_called_once()
        self.assertEqual(self.job["follow_hold"],"start")


if __name__ == "__main__":
    unittest.main()
