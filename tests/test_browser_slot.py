import os
from pathlib import Path
import select
import shutil
import subprocess
import sys
import tempfile
import unittest

SOURCE = Path(__file__).resolve().parent / "browser_slot.py"


@unittest.skipIf(os.name == "nt", "no fcntl")
class BrowserSlotTest(unittest.TestCase):
    def setUp(self):
        # A copy with its own slots: never compete with the tests of other sessions
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.tests = self.checkout("main")
        (self.root / "main/.git").mkdir()

    def checkout(self, name):
        tests = self.root / name / "tests"
        (tests / "browser-slots").mkdir(parents=True)
        shutil.copy(SOURCE, tests)
        for n in "12":
            (tests / "browser-slots" / n).write_text("")
        return tests

    def start(self, tests=None, **env):
        kept = {k: v for k, v in os.environ.items() if k != "DAYSHIRUBE_TEST_SLOT"}
        p = subprocess.Popen([sys.executable, "-B", str((tests or self.tests) / "browser_slot.py")], env={**kept, **env},
                             stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        self.addCleanup(p.__exit__, None, None, None)
        self.addCleanup(p.kill)
        return p

    def said(self, stream):
        self.assertTrue(select.select([stream], [], [], 20)[0], "nothing was said")
        return stream.readline()

    def test_the_next_one_waits_until_a_slot_is_free(self):
        first, second = self.start(), self.start()
        self.assertEqual((self.said(first.stdout), self.said(second.stdout)), (b"ok\n", b"ok\n"))
        third = self.start()
        self.assertIn(b"waiting", self.said(third.stderr))
        self.assertFalse(select.select([third.stdout], [], [], 1)[0])
        first.stdin.close()
        self.assertEqual(self.said(third.stdout), b"ok\n")

    def test_a_killed_test_frees_its_slot(self):
        held = [self.start(), self.start()]
        for p in held:
            self.said(p.stdout)
        held[0].kill()
        self.assertEqual(self.said(self.start().stdout), b"ok\n")

    def test_a_worktree_shares_the_slots_of_the_main_checkout(self):
        other = self.checkout("other")
        (self.root / "other/.git").write_text(f"gitdir: {self.root}/main/.git/worktrees/other\n")
        for p in (self.start(), self.start(other)):
            self.assertEqual(self.said(p.stdout), b"ok\n")
        self.assertIn(b"waiting", self.said(self.start(other).stderr))

    def test_a_test_whose_starter_holds_a_slot_does_not_take_another(self):
        for p in (self.start(), self.start()):
            self.said(p.stdout)
        self.assertEqual(self.said(self.start(DAYSHIRUBE_TEST_SLOT="1").stdout), b"ok\n")

    def test_without_slots_a_test_still_runs(self):
        shutil.rmtree(self.tests / "browser-slots")
        self.assertEqual(self.said(self.start().stdout), b"ok\n")


if __name__ == "__main__":
    unittest.main()
