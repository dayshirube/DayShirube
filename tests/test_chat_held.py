"""A reply ends although a background command goes on; the next message uses the same process (tools/chat_held.py).

The process is a small stand-in that speaks the lines of Claude Code 2.1: START starts a background command."""
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import time
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import chat_approve
import chat_approve_stdio
import chat_held
import tasks

SID = "0f4b7a52-9f0e-4a53-8d0a-3d0f4b7a5290"
CLI = r'''#!%s
import json, os, sys, threading, time
out, running, cost = threading.Lock(), {}, 0
def say(**line):
    with out: print(json.dumps(line), flush=True)
def tasks(): say(type="system", subtype="background_tasks_changed", tasks=[{"task_id": t} for t in running])
def reply(text):
    global cost
    cost += 1
    say(type="assistant", message={"id": f"m{cost}", "content": [{"type": "text", "text": text}]})
    say(type="result", is_error=False, total_cost_usd=cost, duration_ms=1)
def init(): say(type="system", subtype="init", session_id="%s", model="test")
def end(task, status):
    key = running.pop(task)
    say(type="system", subtype="task_notification", task_id=task, tool_use_id=key, status=status)
    tasks()
for line in sys.stdin:
    j = json.loads(line)
    if j["type"] == "control_request":
        end(j["request"]["task_id"], "stopped")
        continue
    text = " ".join(c.get("text", "") for c in j["message"]["content"])
    if "RACE" in text:      # the command ends just before the CLI gets to the message
        end("t1", "completed"); init(); reply("app ended")
    init()
    if j.get("uuid"): say(type="user", uuid=j["uuid"], isReplay=True, message={"role": "user", "content": j["message"]["content"]})
    if "START" in text:
        say(type="assistant", message={"id": "m0", "content": [{"type": "tool_use", "id": "u1", "name": "Bash",
            "input": {"command": "serve", "description": "demo app", "run_in_background": True}}]})
        running["t1"] = "u1"; tasks()
        say(type="system", subtype="task_started", task_id="t1", tool_use_id="u1")
        say(type="user", message={"content": [{"type": "tool_result", "tool_use_id": "u1", "content": "ok"}]})
    if "FINISH" in text:
        def later():   # the test lets the command end once the reply has settled (a file "finish" beside this script)
            go = os.path.join(os.path.dirname(os.path.abspath(sys.argv[0])), "finish")
            while not os.path.exists(go): time.sleep(.02)
            end("t1", "completed"); init(); reply("app ended")
        threading.Thread(target=later).start()
    reply(f"{os.getpid()} {text}")
while running: time.sleep(.05)
''' % (sys.executable, SID)


class HeldProcess(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(TemporaryDirectory()))
        cli = self.root / "claude"
        cli.write_text(CLI)
        cli.chmod(0o755)
        for name, value in dict(ROOT=self.root, DATA=self.root / "data", GEN=self.root / ".bridge", CHAT_JOBS={}).items():
            self.enterContext(patch.object(tasks, name, value))
        tasks.DATA.mkdir()
        # The chat list, the usage limits and the logs are paths fixed when tasks.py loads: they would go to the real
        # workspace, and the reply fails when it has no data folder yet (a fresh clone).
        for name, file in dict(CHAT_SESSIONS="chat_sessions.json", CLAUDE_LIMITS="claude_limits.json", CHAT_LOGS="chat_logs").items():
            self.enterContext(patch.object(tasks, name, tasks.DATA / file))
        (tasks.DATA / "profile.yaml").write_text("{}\n")
        for name, value in dict(_claude_bin=str(cli), refresh_outputs=None, backup=None, notify_chat_completed=None,
                                _chat_claim_title=None, chat_history=[{}, {}]).items():
            self.enterContext(patch.object(tasks, name, return_value=value))
        self.notified = tasks.notify_chat_completed
        self.enterContext(patch.object(chat_approve, "watch_outside", return_value=(None, {})))
        # Kept processes are found by session id, and every test here uses the same one: start from none.
        self.enterContext(patch.dict(chat_held._live, clear=True))
        self.addCleanup(self.stop_all)

    def stop_all(self):
        for held in chat_held._all():
            held.end()
        for job in tasks.CHAT_JOBS.values():
            job["proc"].wait(5)
            self.until(lambda: job["done"] and "saving" not in job)

    def until(self, check):
        end = time.monotonic() + 8
        while not check():
            self.assertLess(time.monotonic(), end, "timed out")
            time.sleep(.01)

    def send(self, text, session=SID, mode="auto-deny", wait=True, **more):
        with tasks._CHAT_LOCK:
            jid = tasks._chat_start_claude(text, session, None, mode, self.root, None, None, thread=session,
                                           handoff_from=None, ask=True, **more)
        if wait:
            self.until(lambda: tasks.CHAT_JOBS[jid]["done"])
        return jid, tasks.CHAT_JOBS[jid]

    def text(self, job):
        return [e["text"] for e in job["events"] if e["k"] == "text"]

    def done(self, job):
        return [e for e in job["events"] if e["k"] == "done"]

    def test_the_reply_ends_and_the_next_message_keeps_the_command(self):
        first, job = self.send("START", None)
        self.assertTrue(self.done(job)[0]["ok"])
        self.assertIsNone(job["proc"].poll())
        self.assertEqual([(a["session"], a["id"], a["desc"]) for a in chat_held.apps()], [(SID, "u1", "demo app")])
        second, follow = self.send("next")
        self.assertNotEqual(first, second)
        self.assertIs(follow["proc"], job["proc"])
        self.assertEqual(len(chat_held.apps()), 1)
        self.assertIn("next", self.text(follow)[0])
        self.assertEqual((len(self.done(job)), len(self.done(follow))), (1, 1))
        self.assertEqual((self.done(job)[0]["cost"], self.done(follow)[0]["cost"]), (1, 1))   # not the total of the process
        self.assertEqual(self.notified.call_count, 2)
        self.assertEqual((follow["session"], follow["native"], follow["watch"]), (SID, SID, first))

    def test_one_command_stops_and_the_conversation_goes_on(self):
        _, job = self.send("START", None)
        with self.assertRaises(ValueError):
            chat_held.stop_app("another", "u1")
        chat_held.stop_app(SID, "u1")
        self.until(lambda: not chat_held.apps())
        self.assertIsNone(job["proc"].poll())
        with self.assertRaises(ValueError):
            chat_held.stop_app(SID, "u1")
        _, follow = self.send("next")
        self.assertIs(follow["proc"], job["proc"])
        job["proc"].wait(5)   # nothing runs any more, so the process ends with this reply

    def test_the_process_ends_some_time_after_its_last_command(self):
        with patch.object(chat_approve_stdio, "NEXT_TURN_SECONDS", .05):
            _, job = self.send("START", None)
            chat_held.stop_app(SID, "u1")
            job["proc"].wait(5)
        self.until(lambda: not chat_held._live)
        self.assertEqual((len(tasks.CHAT_JOBS), len(self.done(job))), (1, 1))

    def test_a_command_that_ends_starts_a_reply_of_its_own(self):
        _, job = self.send("START FINISH", None)
        (tasks.DATA.parent / "finish").touch()   # beside the stand-in CLI; a command that ends during the reply belongs to it
        self.until(lambda: len(tasks.CHAT_JOBS) == 2)
        own = list(tasks.CHAT_JOBS.values())[1]
        self.until(lambda: own["done"])
        self.assertEqual((self.text(own), own["continuation_history"], own["session"]), (["app ended"], 2, SID))
        self.assertNotIn("app ended", self.text(job))

    def test_a_reply_waits_for_its_own_message(self):
        self.send("START", None)
        _, follow = self.send("RACE")
        self.assertEqual(self.text(follow)[0], "app ended")
        self.assertIn("RACE", self.text(follow)[1])
        self.assertEqual((len(self.done(follow)), len(tasks.CHAT_JOBS)), (1, 2))

    def test_other_settings_need_a_new_process_and_say_so(self):
        _, job = self.send("START", None)
        _, follow = self.send("next", effort="high")
        self.assertIsNot(follow["proc"], job["proc"])
        self.assertIsNotNone(job["proc"].poll())
        self.assertIn({"k": "apps_ended", "names": ["demo app"]}, follow["events"])

    def test_a_hint_for_this_message_goes_along(self):
        self.send("START", None, extra_system="same")
        _, follow = self.send("next", extra_system="same")
        self.assertNotIn("system-reminder", self.text(follow)[0])
        _, follow = self.send("next", extra_system="other", skill_hint="use it")
        self.assertIn("<system-reminder>\nuse it\n\nother\n</system-reminder> next", self.text(follow)[0])

    def test_work_that_somebody_waits_for_ends_with_the_command(self):
        jid, job = self.send("START", None, wait=False)
        job["bot_request"] = "r1"
        time.sleep(.5)
        self.assertFalse(job["done"])
        tasks.chat_stop(jid)
        self.until(lambda: job["done"])
        self.assertTrue(self.done(job)[0]["stopped"])

    def test_waiting_processes_end_before_a_restart(self):
        _, job = self.send("START", None)
        chat_held.end_waiting()
        self.assertIsNotNone(job["proc"].poll())
        self.assertEqual(chat_held.apps(), [])


if __name__ == "__main__":
    unittest.main()
