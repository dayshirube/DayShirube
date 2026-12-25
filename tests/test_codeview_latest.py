"""The code screen's "changes" tab when the change is already committed (tools/codeview.py latest_commit)."""
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import codeview


class LatestCommitTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.top = Path(tmp.name).resolve()
        self.f = self.top / "main.tf"
        self.git("init", "-q", "-b", "main")
        self.commit("one\n", "first")

    def git(self, *args):
        subprocess.run(["git", "-C", str(self.top), "-c", "user.name=t", "-c", "user.email=t@example.com",
                        "-c", "commit.gpgsign=false", *args], check=True, capture_output=True)

    def commit(self, text, subject):
        self.f.write_text(text)
        self.git("add", ".")
        self.git("commit", "-q", "-m", subject)

    def test_commit_on_another_branch_is_shown_with_its_branch(self):
        self.git("checkout", "-q", "-b", "feature/x")
        self.commit("two\n", "second")
        self.git("checkout", "-q", "main")
        res = codeview.changes(self.f)
        self.assertFalse(res["changed"])
        self.assertEqual((res["latest"]["subject"], res["latest"]["in_head"], res["latest"]["branch"]), ("second", False, "feature/x"))
        self.assertEqual([f["rel"] for f in res["latest"]["files"]], ["main.tf"])

    def test_commit_on_the_current_branch(self):
        self.commit("two\n", "second")
        latest = codeview.changes(self.f)["latest"]
        self.assertEqual((latest["subject"], latest["in_head"], latest["branch"]), ("second", True, None))

    def test_uncommitted_change_wins(self):
        self.f.write_text("edited\n")
        res = codeview.changes(self.f)
        self.assertTrue(res["changed"])
        self.assertIsNone(res["latest"])


if __name__ == "__main__":
    unittest.main()
