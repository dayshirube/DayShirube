"""Time spent in chats (tools/attention.py): seconds per turn, call-backs, and what is kept."""
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing, redirect_stdout
import io
import json
from pathlib import Path
import sqlite3
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import attention

T = 1_800_000_000


class AttentionTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.ws = Path(folder.name) / "workspace"
        (self.ws / ".bridge").mkdir(parents=True)
        attention._switch(self.ws).write_text('{"on": true}')
        self.runs = []

    def run_ai(self, job, start, end=None, chat="x", approvals=(), **more):
        self.runs = [r for r in self.runs if r["job"] != job]
        self.runs.append({"job": job, "session": chat, "agent": "claude", "model": "opus", "started": T + start,
                          "ended": None if end is None else T + end,
                          "steps": [{"at": T + a, "phase": "approval"} for a in approvals], **more})
        (self.ws / ".bridge/chat-activity.json").write_text(json.dumps({"schema": 1, "updated": T, "runs": self.runs}))

    def beat(self, start, end, chat="x", *, read=0, compose=0, left=False, engaged=True, op=None, **more):
        """The screen was in front from start to end; the last action was at op (default: end)."""
        return attention.report(self.ws, {
            "chat": chat, "start_ago": end - start, "op_ago": end - (end if op is None else op), "left": left,
            "engaged": engaged, "read": [min(read, c) for c in attention.CAPS],
            "compose": [min(compose, c) for c in attention.CAPS], **more}, now=T + end)

    def turn(self, job="a"):
        return next(t for t in attention.rows(self.ws) if t["job"] == job)

    def test_off_by_default_and_on_in_the_dev_sample(self):
        attention._switch(self.ws).unlink()
        self.assertEqual(self.beat(0, 10, read=10), {"enabled": False})
        self.assertFalse((self.ws / ".bridge/attention.sqlite3").exists())
        (self.ws.parent / ".dayshirube-dev").touch()
        self.assertTrue(attention.enabled(self.ws))
        with redirect_stdout(io.StringIO()):
            attention.cli(self.ws, ["off"])
        self.assertFalse(attention.enabled(self.ws))

    def test_one_call_back_for_a_late_review(self):
        """The example of the design: 30 seconds now, 90 seconds half an hour later."""
        self.beat(0, 30, compose=30)
        self.run_ai("a", 31)
        self.beat(30, 35, read=0, left=True)
        self.run_ai("a", 31, 900)
        self.beat(1800, 1850, read=50)
        self.beat(1850, 1890, read=40, left=True)
        t = self.turn()
        self.assertEqual((attention.seconds(t), t["call_backs"], t["back_300"], t["near_returns"]), (120, 1, 1, 0))

    def test_staying_until_the_reply_is_not_a_call_back(self):
        self.beat(0, 10, compose=10)
        self.run_ai("a", 10)
        self.beat(10, 25, read=15)
        self.run_ai("a", 10, 30)
        self.beat(25, 40, read=15, left=True)
        t = self.turn()
        self.assertEqual((attention.seconds(t), t["call_backs"], t["near_returns"]), (40, 0, 0))

    def test_opening_without_acting_waits_for_the_first_action(self):
        self.beat(0, 10, compose=10)
        self.run_ai("a", 10)
        self.beat(10, 12, left=True)
        self.run_ai("a", 10, 300)
        self.beat(900, 915, read=15, engaged=False, op=900)
        self.assertEqual(self.turn()["call_backs"], 0)
        self.beat(915, 930, read=15)
        self.beat(930, 945, read=15)
        self.assertEqual(self.turn()["call_backs"], 1)

    def test_moving_from_another_chat_is_only_recorded(self):
        for chat in ("x", "y"):
            self.beat(0, 10, chat, compose=10)
            self.run_ai(chat, 10, chat=chat)
            self.beat(10, 12, chat, left=True)
        for chat in ("x", "y"):
            self.run_ai(chat, 10, 300, chat=chat)
        self.beat(900, 920, "y", read=20)
        self.beat(920, 940, "x", read=20)
        self.assertEqual([(self.turn(c)["call_backs"], self.turn(c)["near_returns"]) for c in ("y", "x")], [(1, 0), (0, 1)])

    def test_working_on_something_else_first_ends_the_absence(self):
        self.beat(0, 10, compose=10)
        self.run_ai("a", 10)
        self.beat(10, 12, left=True)
        self.run_ai("a", 10, 300)
        self.beat(900, 930, "new", compose=30)
        self.run_ai("n", 930, chat="new")
        self.beat(930, 931, "new")
        self.beat(931, 950, read=19)
        self.assertEqual((self.turn()["call_backs"], self.turn()["near_returns"]), (0, 1))

    def test_other_screens_of_the_app_count_as_being_here(self):
        self.beat(0, 10, compose=10)
        self.run_ai("a", 10)
        self.beat(10, 200, None)
        self.run_ai("a", 10, 150)
        self.beat(200, 210, read=10)
        self.assertEqual((self.turn()["call_backs"], self.turn()["near_returns"]), (0, 1))

    def test_leaving_the_desk_and_approvals(self):
        self.beat(0, 10, compose=10)
        self.run_ai("a", 10)
        self.beat(10, 135, read=120, op=12)   # the window stays in front, last action at 12
        self.run_ai("a", 10, approvals=(400,))
        self.beat(1000, 1010, read=10)
        t = self.turn()
        self.assertEqual((t["call_backs"], t["read_60"], t["read_120"]), (1, 70, 130))

    def test_a_new_chat_whose_id_came_after_leaving(self):
        self.beat(0, 20, None, left=True)
        self.run_ai("a", 20, 600)
        self.beat(300, 310, None)   # something else in between makes the turn first
        attention.report(self.ws, {"chat": "x", "wrote": [20, 20, 20], "voice": False}, now=T + 311)
        self.beat(311, 312, None, left=True)
        self.beat(900, 905, read=5)
        t = self.turn()
        self.assertEqual((attention.seconds(t), t["call_backs"]), (25, 1))

    def test_one_run_is_one_turn_and_old_runs_are_ignored(self):
        self.run_ai("old", -500, -400)
        self.beat(0, 10, compose=10)
        self.run_ai("a", 10)
        self.beat(10, 20, read=10)
        self.runs.append({**self.runs[-1], "agent": "codex", "started": T + 25})   # handed over
        self.run_ai("b", 60)
        self.beat(20, 70, read=5)
        self.assertEqual([t["job"] for t in attention.rows(self.ws)], ["a", "b"])

    def test_model_name_is_completed_but_a_hand_over_keeps_the_first_ai(self):
        self.beat(0, 1)
        self.run_ai("a", 1)
        self.beat(1, 5, read=4)
        self.assertEqual(self.turn()["model"], "opus")
        self.run_ai("a", 1, model="claude-opus-5-6")
        self.beat(5, 10, read=5)
        self.assertEqual(self.turn()["model"], "claude-opus-5-6")
        self.run_ai("a", 1, 60, model=None)
        self.beat(60, 70, read=10)
        self.assertEqual(self.turn()["model"], "claude-opus-5-6")
        self.run_ai("a", 1, 80, agent="codex", model="gpt-5.6-sol")
        self.beat(80, 90, read=10)
        self.assertEqual((self.turn()["agent"], self.turn()["model"]), ("claude", "claude-opus-5-6"))

    def test_busy_stretches_join_and_leave_out_idle_time(self):
        def busy():
            with sqlite3.connect(self.ws / ".bridge/attention.sqlite3") as db:
                return [(a - T, b - T) for a, b in db.execute("SELECT since, until FROM busy ORDER BY since")]
        self.beat(0, 30, compose=30)
        self.beat(70, 100, chat="y", read=30)            # another chat, 40 seconds later: the same stretch
        self.beat(100, 400, chat="y", read=60, op=110)   # idle from 110: counted until 170
        self.assertEqual(busy(), [(0, 170)])
        self.beat(400, 415, read=0, engaged=False)       # in front, nobody there
        self.beat(2000, 2015, chat=None, read=15)        # another screen of the app
        self.beat(3000, 3015, read=15)
        self.assertEqual(busy(), [(0, 170), (3000, 3015)])
        with redirect_stdout(io.StringIO()):
            attention.cli(self.ws, ["clear", "--yes"])
        self.assertEqual(busy(), [])

    def question_turns(self, next_start, *, first="a", busy=()):
        self.beat(0, 10, compose=10)
        self.run_ai(first, 10, 20)
        self.beat(10, 20, read=10)
        with closing(attention._open(self.ws)) as db:
            db.executemany("INSERT INTO busy (since, until) VALUES (?, ?)",
                           [(T + start, T + end) for start, end in busy])
        self.run_ai("next", next_start)

    def test_question_requires_at_least_sixty_seconds_away(self):
        self.question_turns(79)
        self.assertEqual(self.beat(79, 80), {"enabled": True, "ask": None})
        self.assertEqual(self.turn()["asked"], 0)

    def test_question_subtracts_only_busy_overlap_and_includes_sixty_seconds(self):
        self.question_turns(120, busy=((25, 55), (110, 130)))
        self.assertEqual(self.beat(120, 121), {"enabled": True, "ask": "a", "away": 60})

    def test_busy_overlap_can_reduce_away_below_sixty_seconds(self):
        self.question_turns(120, busy=((25, 56), (110, 130)))
        self.assertIsNone(self.beat(120, 121)["ask"])
        self.assertEqual(self.turn()["asked"], 0)

    def test_question_does_not_start_after_ten_minutes(self):
        self.question_turns(80)
        self.assertIsNone(self.beat(681, 681)["ask"])
        self.assertEqual(self.turn()["asked"], 0)

    def test_question_skips_jobs_outside_the_sample(self):
        self.question_turns(80, first="b")
        self.assertEqual(attention.ASK_EVERY, 3)
        self.assertIsNone(self.beat(80, 81)["ask"])

    def test_question_persists_until_answered(self):
        self.question_turns(80)
        self.assertEqual(self.beat(80, 81)["away"], 60)
        self.assertEqual(self.beat(700, 701)["ask"], "a")
        with self.assertRaises(ValueError):
            attention.report(self.ws, {"answer": 5, "job": "a"})
        attention.report(self.ws, {"answer": 0, "job": "a"})
        self.assertEqual(self.beat(702, 703), {"enabled": True, "ask": None})
        self.assertEqual((self.turn()["outside"], self.turn()["closed"], self.turn()["asked"]), (0, 0, 1))

    def test_question_persists_until_closed_without_an_answer(self):
        self.question_turns(80)
        self.assertEqual(self.beat(80, 81)["ask"], "a")
        self.assertEqual(self.beat(700, 701)["ask"], "a")
        attention.report(self.ws, {"close": True, "job": "a"})
        attention.report(self.ws, {"answer": 300, "job": "a"})
        self.assertIsNone(self.beat(702, 703)["ask"])
        self.assertEqual((self.turn()["outside"], self.turn()["closed"], self.turn()["asked"]), (None, 1, 1))

    def test_question_stops_when_another_turn_starts(self):
        self.question_turns(80)
        self.assertEqual(self.beat(80, 81)["ask"], "a")
        self.run_ai("later", 90)
        self.assertIsNone(self.beat(90, 91)["ask"])
        self.assertEqual(self.turn()["asked"], 1)

    def test_legacy_database_migrates_concurrently_without_losing_records(self):
        path = self.ws / ".bridge/attention.sqlite3"
        with closing(sqlite3.connect(path)) as db:
            old_schema = attention.SCHEMA.replace(",\n    closed INTEGER NOT NULL DEFAULT 0", "")
            db.executescript(old_schema)
            db.execute("INSERT INTO turns (job, chat, started, asked, outside) VALUES ('a', 'x', ?, 1, 300)", (T,))
            db.commit()
        with ThreadPoolExecutor(max_workers=8) as workers:
            records = list(workers.map(attention.rows, [self.ws] * 8))
        for rows in records:
            self.assertEqual(len(rows), 1)
            self.assertEqual((rows[0]["job"], rows[0]["asked"], rows[0]["outside"], rows[0]["closed"]), ("a", 1, 300, 0))

    def test_voice_and_unseen_turns_are_not_measured(self):
        self.beat(0, 10, compose=10, voice=True)
        self.run_ai("a", 10, 20)
        self.run_ai("phone", 30, 40, chat="p")
        self.beat(40, 50, None)
        s = attention.summary(attention.rows(self.ws))
        self.assertEqual((s["turns"], s["measured"], s["voice"]), (2, 0, 1))

    def test_rejects_bad_numbers_and_keeps_no_titles(self):
        self.run_ai("a", 5, title="秘密の会話", cwd="/secret")
        good = {"chat": "x", "start_ago": 10, "op_ago": 0, "read": [0, 0, 0], "compose": [0, 0, 0]}
        for bad in ({"start_ago": -1}, {"read": [1, 2]}, {"compose": ["1", 1, 1]}, {"chat": 5}, {"op_ago": float("nan")}):
            with self.assertRaises(ValueError):
                attention.report(self.ws, {**good, **bad}, now=T + 10)
        self.beat(0, 10, compose=10)
        dump = "\n".join(sqlite3.connect(self.ws / ".bridge/attention.sqlite3").iterdump())
        self.assertIn("'opus'", dump)
        self.assertNotIn("秘密", dump)
        self.assertNotIn("/secret", dump)


if __name__ == "__main__":
    unittest.main()
