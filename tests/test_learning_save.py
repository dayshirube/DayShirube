"""The automatic learning note commit must leave other work alone."""

import datetime as dt
from pathlib import Path
import re
import runpy
import subprocess
import tempfile
import unittest
from unittest.mock import Mock
import yaml


ROOT = Path(__file__).resolve().parents[1]


class LearningSaveTest(unittest.TestCase):
    def test_auto_notes_require_consent_but_explicit_saves_still_work(self):
        save = Mock(return_value={"file": "sample", "line": "sample"})
        prefs = {}
        cli = runpy.run_path(str(ROOT / "packs/learning/server.py"), init_globals={
            "pack_register": lambda *args, **kwargs: None, "load_profile": lambda: {"preferences": prefs},
            "yaml": yaml, "refresh_outputs": Mock(),
        })["_learn_note_cli"]
        cli.__globals__["learn_note"] = save
        args = ["tasks", "learn-note", "topic", "question", "gist"]
        for value in (None, "true", False, 1):
            prefs.update(auto_learning_notes=value, auto_worklog=True, token_coach_history=True)
            self.assertEqual(cli(args), 1)
            save.assert_not_called()
        prefs["auto_learning_notes"] = True
        self.assertEqual(cli(args), 0)
        prefs["auto_learning_notes"] = False
        self.assertEqual(cli(args), 1)
        self.assertEqual(cli(args[:2] + ["--manual"] + args[2:]), 0)
        self.assertEqual(save.call_count, 2)
        save.assert_called_with("topic", "question", "gist", "")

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
