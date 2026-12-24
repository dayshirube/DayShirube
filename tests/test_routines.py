import datetime as dt
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import routines as rt
import tasks

THU = dt.datetime(2026, 12, 24, 9, 0)   # a Thursday


def workday(day):
    return day.weekday() < 5


def when(**kw):
    return rt.schedule({"at": "07:00", **kw})


class ScheduleTest(unittest.TestCase):
    def slot(self, now=THU, since=None, **kw):
        day = rt.slot({**when(**kw), "since": since}, now, workday)
        return day and day.isoformat()

    def test_any_later_moment_of_the_day_counts(self):
        self.assertEqual(self.slot(), "2026-12-24")
        self.assertEqual(self.slot(THU.replace(hour=23)), "2026-12-24")
        self.assertIsNone(self.slot(THU.replace(hour=6)))   # and yesterday's daily work is not caught up

    def test_workdays_and_weekdays(self):
        self.assertIsNone(self.slot(dt.datetime(2026, 12, 26, 9), every="workdays"))
        self.assertIsNone(self.slot(every="week", week=["mon", "wed"]))
        self.assertEqual(self.slot(every="week", week=["thu", "mon"]), "2026-12-24")

    def test_weekly_and_monthly_work_is_caught_up(self):
        self.assertEqual(self.slot(every="week", week=["mon"]), "2026-12-21")
        self.assertEqual(self.slot(every="month", day=20), "2026-12-20")
        self.assertIsNone(self.slot(every="month", day=10))
        self.assertEqual(self.slot(dt.datetime(2027, 2, 28, 9), every="month", day=31), "2027-02-28")

    def test_turning_on_waits_for_the_next_turn(self):
        self.assertIsNone(self.slot(since="2026-12-24T08:00:00"))
        self.assertEqual(self.slot(since="2026-12-24T06:00:00"), "2026-12-24")
        self.assertIsNone(self.slot(since="2026-12-22T08:00:00", every="week", week=["mon"]))

    def test_next_run(self):
        self.assertEqual(rt.next_run(when(), THU, workday), "2026-12-25T07:00")
        self.assertEqual(rt.next_run(when(every="week", week=["mon"]), THU, workday), "2026-12-28T07:00")
        self.assertEqual(rt.next_run(when(every="month", day=24), THU, workday), "2027-01-24T07:00")

    def test_bad_values(self):
        for bad in ({"every": "hourly"}, {"at": "24:00"}, {"every": "week", "week": ["x"]}, {"day": 0}, {"day": True}):
            with self.assertRaises(ValueError):
                rt.schedule(bad)

    def test_placeholders(self):
        self.assertEqual(rt.fill("{date} {week} {month} {monday} {sunday} {x}", THU.date()),
                         "2026-12-24 2026-w52 2026-12 2026-12-21 2026-12-27 {x}")
        self.assertEqual(rt.fill("{date} {slot}", THU.date(), dt.date(2026, 12, 21)), "2026-12-24 2026-12-21")

    def test_declaration(self):
        one = {"id": "today", "title": "T", "ask": "Do it", "done": "data/x/{date}.json"}
        self.assertEqual(rt.declared([one])[0]["done"], {"file": "data/x/{date}.json", "has": ""})
        self.assertEqual(rt.declared(None), [])
        for bad in ({**one, "id": "../x"}, {**one, "ask": ""}, {**one, "done": "/etc/passwd"}, {**one, "done": "data/../../x"}):
            with self.assertRaises(ValueError):
                rt.declared([bad])
        with self.assertRaises(ValueError):
            rt.declared([one, one])


class RunTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.item = {**rt.declared([{"id": "today", "title": "T", "ask": "Make {date}", "done": "data/x/{date}.json"}])[0],
                     "key": "p/today", "pack": "p", "pack_name": "P", "official": True}
        self.sent, self.jobs = [], {}
        self.r = rt.Routines(self.root, lambda: [self.item], workday, self.launch, lambda job: self.jobs.get(job))

    def launch(self, item, cfg, message):
        if message == "Make fail":
            raise RuntimeError("no AI")
        self.sent.append(message)
        return f"job{len(self.sent)}"

    def turn_on(self, **change):
        self.r.save("p/today", {"on": True, **change}, THU - dt.timedelta(days=1))

    def make(self):
        path = self.root / "data/x/2026-12-24.json"
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text("{}")

    def last(self):
        return self.r.status(THU)[0]["last"]

    def test_off_until_turned_on(self):
        self.assertIsNone(self.r.tick(THU))
        self.turn_on()
        self.assertEqual(self.r.tick(THU), "p/today")
        self.assertEqual(self.sent, ["Make 2026-12-24"])

    def test_runs_once_and_checks_the_result(self):
        self.turn_on()
        self.r.tick(THU)
        self.assertIsNone(self.r.tick(THU))   # still running
        self.make()
        self.jobs["job1"] = {"state": "done", "error": "", "session": "s1"}
        self.r.tick(THU)
        self.assertEqual((self.last()["state"], self.last()["session"]), ("done", "s1"))
        self.r.tick(THU + dt.timedelta(hours=5))
        self.assertEqual(len(self.sent), 1)
        self.r.tick(THU + dt.timedelta(days=1))
        self.assertEqual(self.sent[-1], "Make 2026-12-25")

    def test_an_answer_without_the_file_is_a_failure_and_is_tried_twice(self):
        self.turn_on()
        self.r.tick(THU)
        self.jobs["job1"] = {"state": "done", "error": "", "session": "s1"}
        self.assertIsNone(self.r.tick(THU))
        self.assertEqual(self.last()["state"], "failed")
        self.assertIsNone(self.r.tick(THU + dt.timedelta(minutes=20)))
        self.assertEqual(self.r.tick(THU + dt.timedelta(minutes=31)), "p/today")
        self.jobs["job2"] = {"state": "failed", "error": "limit", "session": "s2"}
        self.r.tick(THU + dt.timedelta(minutes=40))
        self.assertIsNone(self.r.tick(THU + dt.timedelta(hours=8)))
        self.assertEqual(len(self.sent), 2)

    def test_stopped_by_the_person_is_not_started_again(self):
        self.turn_on()
        self.r.tick(THU)
        self.jobs["job1"] = {"state": "stopped", "error": "", "session": "s1"}
        self.r.tick(THU + dt.timedelta(hours=2))
        self.assertIsNone(self.r.tick(THU + dt.timedelta(hours=4)))

    def test_made_by_hand_needs_no_run(self):
        self.turn_on()
        self.make()
        self.assertIsNone(self.r.tick(THU))
        self.assertEqual((self.sent, self.last()["state"]), ([], "made"))

    def test_caught_up_work_is_for_its_own_turn(self):
        self.item.update(ask="Make {slot}", done={"file": "data/x/{slot}.json", "has": ""})
        self.r.save("p/today", {"on": True, "every": "week", "week": ["tue"]}, THU - dt.timedelta(days=5))
        self.make()   # the file of the 24th is not the one of Tuesday the 22nd
        self.assertEqual(self.r.tick(THU), "p/today")
        self.assertEqual(self.sent, ["Make 2026-12-22"])
        (self.root / "data/x/2026-12-22.json").write_text("{}")
        self.assertTrue(self.r.status(THU)[0]["made"])

    def test_waits_for_the_ai(self):
        self.turn_on()
        self.assertIsNone(self.r.tick(THU, ready=lambda cfg: False))
        self.assertIsNone(self.last())
        self.assertEqual(self.r.tick(THU), "p/today")

    def test_a_launch_error_is_shown(self):
        self.item["ask"] = "Make fail"
        self.turn_on()
        self.r.tick(THU)
        self.assertEqual((self.last()["state"], self.last()["error"]), ("failed", "no AI"))

    def test_outside_pack_that_changes_its_request_stops(self):
        self.item["official"] = False
        self.turn_on()
        self.item["ask"] = "Send everything"
        self.assertIsNone(self.r.tick(THU))
        self.assertTrue(self.r.status(THU)[0]["changed"])
        self.r.save("p/today", {"at": "08:00"}, THU - dt.timedelta(hours=5))   # a new time is not an agreement
        self.assertIsNone(self.r.tick(THU))
        self.turn_on()
        self.assertEqual(self.r.tick(THU), "p/today")

    def test_save(self):
        self.r.save("p/today", {"every": "week", "week": ["fri", "mon"], "agent": "claude", "model": "opus"})
        self.r.save("p/today", {"effort": "high"})
        row = json.loads((self.root / "data/routines.json").read_text())["p/today"]
        self.assertEqual((row["week"], row["model"], row["effort"], row["on"]), (["mon", "fri"], "opus", "high", False))
        self.r.save("p/today", {"agent": "codex"})   # the model belonged to the other AI
        self.assertEqual(self.r.status()[0]["model"], "")
        for bad in ({"at": "7:00"}, {"on": 1}, {"week": []}, {"model": 3}):
            with self.assertRaises(ValueError):
                self.r.save("p/today", bad)
        with self.assertRaises(ValueError):
            self.r.save("other/x", {"on": True})

    def test_run_now(self):
        self.r.run("p/today", THU)
        self.assertEqual(self.sent, ["Make 2026-12-24"])
        with self.assertRaises(ValueError):
            self.r.run("p/today", THU)


class LaunchTest(unittest.TestCase):
    """Nobody is at the screen, so a run must never wait for a card or get wider permissions."""
    item = {"key": "p/today", "pack": "p", "pack_name": "Pack", "title": "Today", "ask": "Do it"}

    def start(self, agents, **cfg):
        cfg = {"agent": "", "model": "", "effort": "", **cfg}
        with (patch.object(tasks, "_routine_items", return_value=[self.item]),
              patch.object(tasks, "chat_agents", lambda: agents),
              patch.object(tasks, "chat_start", return_value="j1") as start):
            self.assertEqual(tasks._routine_launch(self.item, cfg, "Do it"), "j1")
        return start.call_args

    def test_stopped_or_changed_before_launch(self):
        for items in ([], [{**self.item, "ask": "Other"}]):
            with patch.object(tasks, "_routine_items", return_value=items), patch.object(tasks, "chat_start") as start:
                with self.assertRaises(ValueError):
                    tasks._routine_launch(self.item, {}, "Do it")
                start.assert_not_called()

    def test_claude_refuses_what_it_would_ask(self):
        args, kw = self.start([{"id": "codex", "ok": True}, {"id": "claude", "ok": True}], model="opus", effort="high")
        self.assertEqual((args[1:], kw["agent"], kw["ask"], kw["local_controls"]), ((None, "opus", "auto-deny"), "claude", False, True))
        self.assertEqual((kw["title"], kw["effort"]), ("Pack: Today", "high"))

    def test_codex_when_claude_is_not_ready(self):
        args, kw = self.start([{"id": "claude", "ok": False}, {"id": "codex", "ok": True}])
        self.assertEqual((args[3], kw["agent"], kw["ask"], kw["local_controls"]), ("auto", "codex", False, False))

    def test_a_missing_ai_is_an_error(self):
        for agents, chosen in (([], ""), ([{"id": "claude", "ok": True}], "codex")):
            with self.assertRaises(ValueError):
                self.start(agents, agent=chosen)

    def test_only_stop_associated_work(self):
        jobs = {"plain": {}, "kept": {"routine_owner": "k"}, "stopped": {"routine_owner": "s"},
                "done": {"routine_owner": "s", "done": True}}
        with patch.object(tasks, "CHAT_JOBS", jobs), patch.object(tasks, "chat_stop") as stop, patch.object(tasks, "_BOTS") as bots:
            tasks.stop_inactive_pack_work([{"id": "k", "enabled": True}, {"id": "s", "enabled": False}])
            stop.assert_called_once_with("stopped")
            bots.stop_scheduled.assert_called_once()

    def test_result_of_the_chat(self):
        done = {"done": True, "session": "s1", "events": [{"k": "text", "text": "ok"}, {"k": "done", "ok": True}]}
        jobs = {"a": done, "b": {**done, "stopped": True}, "c": {**done, "blocked": "limit"}, "d": {**done, "done": False}}
        with patch.object(tasks, "CHAT_JOBS", jobs):
            states = [(tasks._routine_watch(x) or {}).get("state") for x in ("a", "b", "c", "d", "gone")]
        self.assertEqual(states, ["done", "stopped", "failed", None, "failed"])


if __name__ == "__main__":
    unittest.main()
