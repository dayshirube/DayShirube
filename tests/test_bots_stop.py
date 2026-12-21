"""Stopping a scheduled AI: the run ends as interrupted, without a failure notice, and the AI can run again."""
import os
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import time
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import bots

DEF = "name: Watcher\nicon: W\nenabled: true\nwhen:\n  - at: \"08:30\"\nrole: |\n  Watch\n"
FAKE = """#!{python}
import json, signal, subprocess, sys, time
from pathlib import Path
here = Path(__file__).parent
if (here / "stubborn").exists():
    signal.signal(signal.SIGTERM, signal.SIG_IGN)
if (here / "quick").exists():
    print(json.dumps({{"result": "Done", "session_id": "s"}}))
    sys.exit()
(here / "started").write_text("x")
time.sleep(60)
"""


@unittest.skipIf(os.name == "nt", "the stand-in for the CLI is a POSIX script")
class Stop(unittest.TestCase):
    def setUp(self):
        folder = TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.ws = Path(folder.name)
        (self.ws / "data" / "bots").mkdir(parents=True)
        (self.ws / "data" / "bots" / "watcher.yaml").write_text(DEF, encoding="utf-8")
        self.cli = self.ws / "claude"
        self.cli.write_text(FAKE.format(python=sys.executable), encoding="utf-8")
        self.cli.chmod(0o755)
        self.told = []
        self.b = bots.Bots(self.ws, claude=str(self.cli), on_done=lambda bot, run: self.told.append(run["state"]))

    def wait(self, ready):
        end = time.time() + 15
        while not ready():
            self.assertLess(time.time(), end, "timed out")
            time.sleep(.02)

    def finished(self):
        self.wait(lambda: not self.b.running)
        return self.b.inbox()[-1]

    def test_stop_while_working_then_run_again(self):
        self.b.start("watcher")
        self.wait((self.ws / "started").exists)
        proc = self.b.running["watcher"]
        self.assertTrue(self.b.stop("watcher"))
        run = self.finished()
        self.assertEqual((run["state"], run["error"], self.told), ("interrupted", "途中で止めました", []))
        self.assertIsNotNone(proc.poll())
        self.assertFalse(self.b.stop("watcher"))
        (self.ws / "quick").write_text("x")
        self.b.start("watcher")
        self.assertEqual(self.finished()["state"], "done")
        self.wait(lambda: self.told)
        self.assertEqual(self.told, ["done"])

    def test_stop_before_the_process_exists(self):
        real = bots.subprocess.Popen

        def late(*a, **kw):
            self.assertTrue(self.b.stop("watcher"))
            return real(*a, **kw)
        with patch.object(bots.subprocess, "Popen", side_effect=late):
            self.b.start("watcher")
            self.assertEqual(self.finished()["state"], "interrupted")

    def test_a_run_that_ignores_the_request_is_ended_by_force(self):
        (self.ws / "stubborn").write_text("x")
        with patch.object(bots, "STOP_GRACE", .2):
            self.b.start("watcher")
            self.wait((self.ws / "started").exists)
            self.b.stop("watcher")
            self.assertEqual(self.finished()["state"], "interrupted")

    def test_replies_and_other_bots_are_left_alone(self):
        self.b.running["chat:watcher"] = None
        self.assertFalse(self.b.stop("chat:watcher"))
        self.assertFalse(self.b.stop("nobody"))
        self.assertEqual(self.b.stopping, set())


if __name__ == "__main__":
    unittest.main()
