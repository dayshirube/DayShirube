"""The automatic learning note commit must leave other work alone."""

import datetime as dt
from pathlib import Path
import re
import runpy
import subprocess
import tempfile
import unittest


ROOT = Path(__file__).resolve().parents[1]


class LearningSaveTest(unittest.TestCase):
    def test_note_commits_only_the_inbox_and_log(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)

            def git(*args):
                return subprocess.check_output(
                    ["git", "-C", folder, *args], text=True,
                ).strip()

            git("init", "-q")
            git("config", "user.name", "Fixture")
            git("config", "user.email", "fixture@example.org")
            subject = root / "sample"
            subject.mkdir()
            (subject / "map.yaml").write_text("subject: sample\n", encoding="utf-8")
            git("add", "sample/map.yaml")
            git("commit", "-qm", "Initial fixture")
            (root / "staged.md").write_text("A staged draft\n", encoding="utf-8")
            git("add", "staged.md")
            (root / "untracked.md").write_text("An untracked draft\n", encoding="utf-8")

            pack = runpy.run_path(
                str(ROOT / "packs" / "learning" / "server.py"),
                init_globals={"Path": Path, "dt": dt, "re": re, "pack_register": lambda *args, **kwargs: None},
            )
            note = pack["learn_note"]
            note.__globals__["learning_dir"] = lambda: root
            note("sample", "Fixture question", "Fixture answer", day=dt.date(2026, 12, 22))

            self.assertEqual(git("diff-tree", "--no-commit-id", "--name-only", "-r", "HEAD").splitlines(),
                             ["sample/inbox.md", "sample/log/2026-12-22.md"])
            self.assertEqual(git("diff", "--cached", "--name-only"), "staged.md")
            self.assertEqual(git("ls-files", "--others", "--exclude-standard"), "untracked.md")
            self.assertEqual(git("log", "-1", "--format=%s"), "Record learning note")
