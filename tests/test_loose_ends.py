"""Conversations that stopped halfway: which are read, what is asked and what the answers do (tools/loose_ends.py)."""
import datetime as dt
import json
from pathlib import Path
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import loose_ends as le

NOW = dt.datetime(2026, 12, 27, 7, 0)


def session(sid, hours, **more):
    return {"id": sid, "title": f"Talk {sid}", "cwd": "/w", "app": True, "updated": (NOW - dt.timedelta(hours=hours)).isoformat(), **more}


def empty():
    return {"seen": {}, "items": [], "off": {}}


def found(kind="yours", **more):
    return {"kind": kind, "what": "Garden plan", "stopped": "Waiting for a choice", "next": "Choose one", **more}


class CandidatesTest(unittest.TestCase):
    def ids(self, rows, state=None):
        return [x["id"] for x in le.candidates(rows, state or empty(), NOW)]

    def test_only_quiet_conversations_the_newest_first(self):
        rows = [session("old", 24 * 15), session("b", 60), session("a", 25), session("fresh", 3), session("run", 30, running=True)]
        self.assertEqual(self.ids(rows), ["a", "b"])

    def test_work_started_by_a_program_is_left_out(self):
        rows = [session("bot", 30, bot_request="x"), session("child", 30, parent="p"), session("sdk", 30, app=False, entry="sdk-cli"),
                session("terminal", 30, app=False, entry="cli")]
        self.assertEqual(self.ids(rows), ["terminal"])

    def test_read_again_only_after_it_went_on(self):
        x, state = session("a", 30), empty()
        le.record(state, x, None, "", NOW)
        self.assertEqual(self.ids([x], state), [])
        self.assertEqual(self.ids([session("a", 26)], state), ["a"])

    def test_utc_times_are_compared_in_local_time(self):
        at = (NOW - dt.timedelta(hours=25)).astimezone(dt.timezone.utc).isoformat().replace("+00:00", "Z")
        self.assertEqual(self.ids([session("a", 0, updated=at)]), ["a"])


class ExcerptTest(unittest.TestCase):
    def test_the_first_request_and_the_end(self):
        got = le.excerpt([{"role": "user", "text": "Plan it"}, {"role": "assistant", "text": "Old"}, {"role": "user", "text": "Go on"},
                          {"role": "tool", "name": "Bash", "text": "ls"}, {"role": "assistant", "text": "x" * 3000 + "end"}])
        self.assertEqual((got["first_request"], got["last_requests"]), ("Plan it", ["Go on"]))
        self.assertEqual(len(got["last_reply"]), 1500)
        self.assertTrue(got["last_reply"].endswith("end"))

    def test_nothing_when_a_task_has_the_record_or_it_ran_unattended(self):
        said = {"role": "user", "text": "Plan it"}
        for command in ("python3 tools/tasks.py worklog WEB-1 --log x", 'python3 "/a/tasks.py" achieve WEB "x"'):
            self.assertIsNone(le.excerpt([said, {"role": "tool", "text": "short", "cmd": command}]))
        self.assertIsNotNone(le.excerpt([said, {"role": "tool", "text": "grep worklog tasks.py"}]))
        self.assertIsNone(le.excerpt([{"role": "user", "text": "x\n" + le.UNATTENDED}]))
        self.assertIsNone(le.excerpt([]))

    def test_the_mark_of_unattended_work_is_the_one_in_use(self):
        source = (Path(le.__file__).parent / "parts" / "42_routines.py").read_text(encoding="utf-8")
        self.assertIn(le.UNATTENDED, source.replace('"\n    "', ""))


class ParseTest(unittest.TestCase):
    def test_only_usable_rows_are_kept(self):
        rows = [{"n": 1, **found()}, {"n": 2, "kind": "done"}, {"n": 3, "kind": "yours"}, {"n": 4, "kind": "other"}, {"n": 9, "kind": "done"},
                {"n": True, "kind": "done"}, {"n": 1, "kind": "done"}, "x"]
        got = le.parse("```json\n" + json.dumps({"items": rows}) + "\n```", 4)
        self.assertEqual({n: x["kind"] for n, x in got.items()}, {1: "yours", 2: "done"})

    def test_an_unreadable_answer_is_an_error(self):
        for text in ("", "sorry", '{"items": 3}', "[]"):
            with self.assertRaises(ValueError):
                le.parse(text, 1)


class AskTest(unittest.TestCase):
    def setUp(self):
        self.rows = [session("a", 30), session("b", 40), session("c", 50)]
        self.state = empty()
        for x, kind in zip(self.rows, ("ai", "yours", "learn")):
            le.record(self.state, x, found(kind), "web", NOW)

    def ids(self, now=NOW, rows=None):
        return [x["chat"] for x in le.waiting(self.state, rows or self.rows, now)]

    def test_the_persons_turn_first_and_learning_is_not_asked(self):
        self.assertEqual(self.ids(), ["b", "a"])

    def test_a_conversation_that_went_on_or_is_gone_is_not_asked_about(self):
        self.assertEqual(self.ids(rows=[session("a", 1), self.rows[1]]), ["b"])
        self.assertEqual(self.ids(rows=[self.rows[0]]), ["a"])

    def test_later_comes_back(self):
        le.decide(self.state, "b", "later", NOW)
        self.assertEqual(self.ids(), ["a"])
        self.assertEqual(self.ids(NOW + dt.timedelta(days=le.LATER_DAYS, minutes=1)), ["b", "a"])

    def test_no_longer_needed_stays_away_even_after_it_went_on(self):
        le.decide(self.state, "b", "drop", NOW)
        self.assertEqual(self.ids(), ["a"])
        self.assertEqual(le.candidates([session("b", 25)], self.state, NOW), [])
        le.record(self.state, session("b", 25), found(), "", NOW)   # answered while the AI was reading
        self.assertEqual(self.ids(rows=[session("b", 25)]), [])

    def test_a_hidden_conversation_can_be_included_again(self):
        le.decide(self.state, "b", "hide", NOW)
        self.assertEqual(le.candidates([self.rows[1]], self.state, NOW), [])
        le.decide(self.state, "b", "show", NOW)
        self.assertEqual([x["id"] for x in le.candidates([self.rows[1]], self.state, NOW)], ["b"])

    def test_a_task_takes_it_over(self):
        le.decide(self.state, "a", "task", NOW, "WEB-1")
        self.assertEqual((self.ids(), self.state["off"]), (["b"], {"a": "WEB-1"}))

    def test_unknown_answers_are_refused(self):
        for chat, action in (("zzz", "later"), ("a", "erase")):
            with self.assertRaises(ValueError):
                le.decide(self.state, chat, action, NOW)

    def test_the_file_survives_and_a_broken_one_is_empty(self):
        with tempfile.TemporaryDirectory() as d:
            le.save(Path(d), self.state)
            self.assertEqual(le.load(Path(d)), self.state)
            (Path(d) / le.FILE).write_text("[1", encoding="utf-8")
            self.assertEqual(le.load(Path(d)), empty())

    def test_the_morning_check_names_the_talk_and_the_answers(self):
        rows = le.waiting(self.state, self.rows, NOW)
        text = le.text_brief(rows[:1], 1)
        for part in ("Garden plan", "Talk b", "Choose one", "loose-ends task|later|drop b", "ほか 1件"):
            self.assertIn(part, text)


class ReadTest(unittest.TestCase):
    """The connection to the conversations, with a stand-in for the AI (tools/parts/52_loose_ends.py)."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        now = dt.datetime.now()
        self.sessions = [{**session(f"s{i}", 0), "updated": (now - dt.timedelta(hours=30 + i)).isoformat()} for i in range(le.BATCH + 2)]
        source = (Path(le.__file__).parent / "parts" / "52_loose_ends.py").read_text(encoding="utf-8")
        self.ns = {"dt": dt, "Path": Path, "GEN": Path(self.tmp.name), "sys": sys, "work_folders": lambda: [{"path": "/w", "project": "web"}],
                   "chat_all_sessions": lambda rows=None: self.sessions, "claude_sessions_ready": lambda: ([], False),
                   "chat_history": lambda sid: [{"role": "user", "text": "Plan " + sid}, {"role": "assistant", "text": "Which one?"}],
                   "_chat_session_id": lambda sid: sid}
        exec(compile(source, "52_loose_ends.py", "exec"), self.ns)

    def answer(self, text):
        rows = json.loads(text[text.index("会話:\n") + 4:])
        return json.dumps({"items": [{"n": x["n"], **found()} for x in rows]})

    def test_every_batch_is_read_once(self):
        asked = []
        got = self.ns["_loose_read"](lambda text: asked.append(text) or self.answer(text), "ASK")
        self.assertEqual((len(asked), got), (2, {"read": le.BATCH + 2, "asked": le.BATCH + 2}))
        status = self.ns["loose_ends_status"]()
        self.assertEqual((len(status["items"]), status["total"], status["items"][0]["project"]), (le.SHOWN, le.BATCH + 2, "web"))
        self.assertFalse(self.ns["loose_ends_routine"]()["needed"]())
        self.assertEqual(self.ns["loose_ends_action"]({"chat": "s0", "action": "drop"})["total"], le.BATCH + 1)

    def test_a_failed_batch_is_read_the_next_time(self):
        calls = []

        def ask(text):
            calls.append(text)
            if len(calls) == 1:
                raise RuntimeError("offline")
            return self.answer(text)
        self.assertEqual(self.ns["_loose_read"](ask, "ASK")["read"], 2)
        self.assertTrue(self.ns["loose_ends_routine"]()["needed"]())

    def test_no_answer_at_all_is_a_failure(self):
        with self.assertRaises(ValueError):
            self.ns["_loose_read"](lambda text: "", "ASK")


if __name__ == "__main__":
    unittest.main()
