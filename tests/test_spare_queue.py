import os
from pathlib import Path
import sys
import tempfile
import time
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import spare_queue as sq

NOW = 1_800_000_000.0
FAKE = """#!{python}
import json, sys, time
sys.stdin.read()
for line in {events!r}:
    print(json.dumps(line), flush=True)
time.sleep({sleep})
"""


def limits(week=0.5, reset=3600, short=0.1, **extra):
    return {"billing": "subscription", "at": "2027-01-15T00:00:00", "unifiedWindows": {
        "seven_day": {"utilization": week, "resetsAt": NOW + reset},
        "five_hour": {"utilization": short, "resetsAt": NOW + 600}}, **extra}


class QuotaTest(unittest.TestCase):
    def reason(self, **kw):
        return sq.blocked(sq.claude_quota(limits(**kw), NOW), NOW)

    def test_conditions(self):
        self.assertEqual(self.reason(), "")
        self.assertEqual(self.reason(reset=25 * 3600), "early")
        self.assertEqual(self.reason(week=0.81), "low")
        self.assertEqual(self.reason(short=0.5), "short")
        self.assertEqual(self.reason(reset=-1), "unknown")
        self.assertEqual(self.reason(billing="api"), "unknown")
        self.assertEqual(self.reason(isUsingOverage=True), "unknown")

    def test_expired_short_window_is_unused(self):
        data = limits(short=0.9)
        data["unifiedWindows"]["five_hour"]["resetsAt"] = NOW - 1
        self.assertEqual(sq.claude_quota(data, NOW)["short"], 0)

    def test_codex_windows_are_told_apart_by_length(self):
        week = {"usedPercent": 40, "windowDurationMins": 10080, "resetsAt": NOW + 60}
        short = {"usedPercent": 70, "windowDurationMins": 300, "resetsAt": NOW + 60}
        only_week = sq.codex_quota({"rateLimits": {"primary": week}}, NOW)
        self.assertEqual((only_week["left"], only_week["short"]), (0.6, 0))
        self.assertEqual(sq.blocked(sq.codex_quota({"rateLimits": {"primary": short, "secondary": week}}, NOW), NOW), "short")
        self.assertIsNone(sq.codex_quota({"rateLimits": {"primary": short}}, NOW))


@unittest.skipIf(os.name == "nt", "uses a script as the fake CLI")
class QueueTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve()
        (self.root / "work").mkdir()
        self.chats = False
        self.quota = {"left": 0.5, "reset": time.time() + 3600, "short": 0.0, "observed": 0}
        self.spare = sq.Spare(self.root, binaries=lambda a: str(self.root / a), quotas=lambda a: self.quota,
                              folders=lambda: [str(self.root / "work")], chats_running=lambda: self.chats)
        self.spare.last_chat = 0

    def fake(self, events, sleep=0):
        for agent in ("claude", "codex"):
            file = self.root / agent
            file.write_text(FAKE.format(python=sys.executable, events=events, sleep=sleep), encoding="utf-8")
            file.chmod(0o755)

    def add(self, text="Review", **kw):
        return self.spare.add(text, folder=str(self.root / "work"), **({"agent": "claude"} | kw))

    def finish(self):
        deadline = time.time() + 10
        while self.spare.running() and time.time() < deadline:
            time.sleep(0.02)
        self.assertFalse(self.spare.running())

    def test_result_is_kept_until_decided_and_counted(self):
        self.fake([{"type": "result", "result": "- one\n- two\n- three\n## Candidates\nnone"}])
        ident = self.add()
        self.assertEqual(self.spare.tick(), ident)
        self.finish()
        row, = self.spare.results()
        self.assertEqual(sq.conclusion(row["result"]), ["one", "two", "three"])
        self.assertIn(f"spare decide {ident} yes|no", sq.text_brief([row]))
        self.spare.decide(ident, "used")
        self.assertEqual(self.spare.results(), [])
        self.assertEqual(self.spare.status()["stats"], {"done": 1, "used": 1})

    def test_measure_retry_and_cache(self):
        self.fake([{"type":"result", "is_error":True, "result":"broken"}])
        ident = self.add()
        self.spare.tick()
        self.finish()
        self.spare.retry(ident)
        self.fake([{"type":"result", "result":"ok", "usage":{
            "input_tokens":20, "cache_read_input_tokens":30, "output_tokens":10}}])
        self.spare.tick()
        self.finish()
        row, = self.spare.status()["runs"]
        self.assertEqual((row["runs"], row["retries"], row["tokens"], row["measured"]), (2,1,60,1))
        self.assertGreaterEqual(row["seconds"], 0)

    def test_waits_for_chats_and_a_quiet_period(self):
        self.add()
        now = time.time()
        self.chats = True
        self.assertIsNone(self.spare.tick(now))
        self.chats = False
        self.assertIsNone(self.spare.tick(now + sq.QUIET_SECONDS - 1))
        self.assertEqual(self.spare.wait, "chat")

    def test_two_starts_a_day_even_after_failures(self):
        self.fake([{"type": "result", "is_error": True, "result": "broken"}])
        for _ in range(3):
            self.add()
        for _ in range(2):
            self.assertTrue(self.spare.tick())
            self.finish()
        self.assertIsNone(self.spare.tick())
        self.assertEqual(self.spare.wait, "max")
        self.assertEqual([i["error"] for i in self.spare.status()["items"]], ["broken", "broken", ""])

    def test_stops_at_half_of_the_short_window(self):
        self.fake([{"type": "rate_limit_event", "rate_limit_info": {"unifiedWindows": {"five_hour": {"utilization": 0.5}}}}], sleep=60)
        self.add()
        self.spare.tick()
        self.finish()
        item, = self.spare.status()["items"]
        self.assertEqual((item["state"], item["error"]), ("failed", "5時間枠の半分に達したので止めました"))

    def test_paused_queue_does_not_start(self):
        self.add()
        self.spare.pause(True)
        self.assertIsNone(self.spare.tick())
        self.assertEqual(self.spare.wait, "paused")

    def test_rejects_unknown_folders_and_codex_for_the_web(self):
        for kw in ({"folder": str(self.root)}, {"folder": ""}, {"kind": "web", "agent": "codex"}):
            with self.assertRaises(ValueError):
                self.spare.add("x", **kw)

    def test_commands_cannot_write(self):
        files = sq.command("claude", "claude", {"kind": "files"}, "/w", Path("/a"))
        web = sq.command("claude", "claude", {"kind": "web"}, "/w", Path("/a"))
        self.assertEqual(files[files.index("--tools") + 1], "Read,Grep,Glob")
        self.assertEqual(web[web.index("--tools") + 1], "WebSearch,WebFetch")
        self.assertIn("--restricted", files)
        codex = sq.command("codex", "codex", {"kind": "files"}, "/w", Path("/a"))
        self.assertEqual(codex[codex.index("--sandbox") + 1], "read-only")


if __name__ == "__main__":
    unittest.main()
