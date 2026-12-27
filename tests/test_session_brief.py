"""Read-only session triage and isolated model integration."""
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import decision_ledger
import session_brief
import tasks


class Brief(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(TemporaryDirectory()))
        for name, path in [("GEN", self.root / ".bridge"), ("ROOT", self.root), ("DATA", self.root / "data")]:
            self.enterContext(patch.object(tasks, name, path))
        tasks.DATA.mkdir()
        self.enterContext(patch.object(tasks, "_chat_session_rows", return_value=[]))
        self.enterContext(patch.object(tasks, "CHAT_JOBS", {}))
        self.enterContext(patch.object(tasks, "work_folders", return_value=[{"path": "/work", "project": "a"}]))
        self.rule = {"id":"D-001", "project":"a", "text":"顧客名簿は公開しない", "task":"WORK-1"}
        decision_ledger.save(tasks.DATA, [self.rule])

    def record(self, key, result, agent="codex", events=()):
        tasks._session_review_record(key, dict(session=key, agent=agent, title=key, cwd="/work/sub",
            user_request="名簿の確認", done=True, events=[*events, {"k":"text", "text":result}, {"k":"done","ok":True}]))

    def overview(self):
        return tasks.ai_sessions_overview({"review":["first"],"brief":["1"]})["brief"]["items"]

    def test_focus_and_scope(self):
        self.record("a", "顧客名簿を公開しました。\n\n```choices\n次はどうしますか？\n- A\n- B\n```")
        self.record("b", "顧客名簿は公開しません。\n\nどの形式にしますか？", "claude")
        with patch("decide.call") as call:
            a,b = self.overview()
            call.assert_not_called()
        self.assertEqual((a["state"],b["state"]), ("optional","question"))
        self.assertEqual(a["conflict"]["id"], "D-001")
        self.assertIsNone(b["conflict"])
        self.assertEqual(b["ask"], "どの形式にしますか？")
        self.assertEqual(tasks.ai_sessions_count({})["count"], 2)
        for extra in [dict(dropped="2026-12-01"), dict(project="other")]:
            decision_ledger.save(tasks.DATA, [{**self.rule, **extra}])
            self.assertIsNone(self.overview()[0]["conflict"])
        decision_ledger.save(tasks.DATA, [self.rule, {**self.rule,"id":"D-002","replaces":["D-001"],"text":"顧客名簿を公開する"}])
        self.assertIsNone(self.overview()[0]["conflict"])

    def test_failure_survives_choices_and_corrupt_ledger(self):
        self.record("a","どちらですか？", events=[{"k":"tool","name":"Bash","text":"npm test"}, {"k":"toolerr"}])
        decision_ledger.path(tasks.DATA).write_text("invalid: [")
        self.assertEqual(self.overview()[0]["state"], "failed")

    def test_unrelated_and_proposal(self):
        for line in ["予定表を公開しました。", "顧客名簿を公開しますか？", "顧客名簿は非公開です。", "顧客名簿は公開しなかった。"]:
            self.assertIsNone(session_brief.conflict([self.rule],[line]), line)

    def test_running_and_task_changes(self):
        self.record("a", "資料を確認しました。")
        run = {"id":"a", "request":"顧客名簿を公開して", "cwd":"/work/sub"}
        self.assertFalse(tasks._session_digest([run])["items"])
        self.assertEqual(run["conflict"]["id"], "D-001")
        self.record("b", "顧客名簿を公開しました。")
        self.assertIsNotNone(self.overview()[1]["conflict"])
        with tasks._session_review_db() as db:
            db.execute("INSERT INTO session_tasks VALUES ('b', '')")
        self.assertIsNone(self.overview()[1]["conflict"])
        with tasks._session_review_db() as db:
            db.execute("UPDATE session_tasks SET task = 'WORK-1' WHERE session = 'b'")
        self.assertIsNotNone(self.overview()[1]["conflict"])
        tasks.ai_sessions_review({"action":"seen", "job":"a"})
        self.assertEqual([r["job"] for r in self.overview()], ["b"])

    def test_incomplete_answer_and_no_user_data_in_error(self):
        self.record("a", "送信先を教えてください。")
        self.assertEqual(self.overview()[0]["state"], "question")
        with patch("decide._key", return_value="fixture"), patch("decide._record"), \
                patch("decide.call", return_value=({"answers":[{"choice":"unknown"}]},.1)):
            with self.assertRaisesRegex(ValueError, "AIによる確認"):
                tasks.ai_sessions_review({"action":"inspect","job":"a","consent":True})
        self.assertEqual(tasks.ai_sessions_count({})["count"], 1)

    def test_explicit_semantic_check_only(self):
        self.record("a","顧客名簿を公開しました。")
        req = {"action":"inspect","job":"a"}
        with patch("decide.call",return_value=({"answers":[{"choice":v} for v in ("optional","s0","r0")]},.2)) as call, \
                patch("decide._key",return_value="fixture"), patch("decide._record") as usage:
            with self.assertRaises(ValueError):
                tasks.ai_sessions_review(req)
            req["consent"] = True
            with patch.object(tasks, "bridge_ai_enabled", return_value=False), self.assertRaises(ValueError):
                tasks.ai_sessions_review(req)
            call.assert_not_called()
            result = tasks.ai_sessions_review(req)
            self.assertIn("D-001",result["rule"])
            self.assertEqual(result["point"],"顧客名簿を公開しました。")
            usage.assert_called_once()
            tasks.ai_sessions_review({"action":"seen","job":"a"})
            with self.assertRaises(ValueError):
                tasks.ai_sessions_review(req)
            call.assert_called_once()


if __name__ == "__main__":
    unittest.main()
