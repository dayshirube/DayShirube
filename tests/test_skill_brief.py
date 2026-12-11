import json
import os
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

TOOLS = Path(__file__).resolve().parents[1] / "tools"
sys.path.insert(0, str(TOOLS))
import harness
import skill_grow


class SkillBrief(unittest.TestCase):
    def setUp(self):
        root = Path(self.enterContext(TemporaryDirectory()))
        self.workspace = root / "workspace"
        self.folder = root / "project"
        self.folder.mkdir()
        (self.workspace / "data").mkdir(parents=True)
        (self.workspace / "tools").mkdir()
        (self.workspace / "data/profile.yaml").write_text("preferences:\n  skill_grow: true\n")
        (self.workspace / "tools/tasks.py").write_text("print('- TEST-1 Read the project notes')\n")
        self.enterContext(patch.dict(os.environ, {"BRIDGE_HOME": str(self.workspace)}))
        os.environ.pop("DAYSHIRUBE_CHAT_JOB", None)
        self.guidance = skill_grow.guidance({"preferences": {"skill_grow": True}})
        self.assertTrue(self.guidance)

    def hook(self, script, cwd, chat_job=None):
        env = dict(os.environ)
        if chat_job:
            env["DAYSHIRUBE_CHAT_JOB"] = chat_job
        result = subprocess.run(
            [sys.executable, str(TOOLS / "hooks" / script)], input=json.dumps({"cwd": str(cwd)}),
            cwd=cwd, env=env, text=True, capture_output=True, check=True,
        )
        return json.loads(result.stdout)["hookSpecificOutput"]["additionalContext"]

    def test_hooks_leave_skill_guidance_to_the_chat(self):
        for script, cwd, brief_text in (
            ("session_brief.py", self.workspace, "今日"),
            ("folder_brief.py", self.folder, "TEST-1 Read the project notes"),
        ):
            with self.subTest(script=script):
                terminal = self.hook(script, cwd)
                chat = self.hook(script, cwd, chat_job="test-chat")
                self.assertEqual(terminal.count(self.guidance), 1)
                self.assertNotIn(self.guidance, chat)
                self.assertIn(brief_text, chat)

    def test_chat_guard_only_adds_the_briefing(self):
        guard = harness.ChatGuard(self.workspace)
        self.assertIn(self.guidance, guard.brief())
        chat = guard.brief(chat_job="test-chat")
        self.assertNotIn(self.guidance, chat)
        self.assertIn("今日", chat)
