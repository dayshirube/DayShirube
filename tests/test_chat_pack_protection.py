"""Exercise the chat reader with a fake provider and actual pack rules."""
import json
import unittest
from unittest.mock import patch

import test_codex_chat_approve as chat
import harness


class PackChat(unittest.TestCase):
    def setUp(self):
        self.fixture = chat.CodexChatApprove()
        self.addCleanup(self.fixture.doCleanups)
        guard = harness.ChatGuard
        self.fixture.setUp()
        root = self.fixture.root
        for directory in ["other", "locked"]:
            (root / "packs" / directory).mkdir(parents=True)
        (root / "data/harness.yaml").write_text("protect: [packs/locked/index.html]\ndisable: [brief, after_edit]\n")
        self.enterContext(patch.object(harness, "ChatGuard", guard))

    def run_chat(self, cwd, command):
        script = chat.FAKE.replace("rg price docs/spec.md", command).replace(
            '"command": command,\n                "commandActions"', f'"command": command, "cwd": {str(cwd)!r},\n                "commandActions"')
        (self.fixture.root / "codex").write_text(script)
        return chat.tasks.chat_start("作業行を確認して", None, None, "safe", title="test", agent="codex")

    def test_other_pack_continues_to_next_action(self):
        job = self.run_chat(self.fixture.root, "cd packs/other; pwd; ls; cat index.html; ls")
        chat.tasks.chat_approve_answer(job, self.fixture.approve(job)["id"], False)
        events = self.fixture.wait(job, lambda r: r["done"])
        self.assertTrue(events[-1]["ok"])
        self.assertFalse(chat.tasks.CHAT_JOBS[job].get("blocked"))
        turn = json.loads((self.fixture.root / "turn.json").read_text())
        self.assertIn("packs/locked/index.html", turn["input"][0]["text"])

    def test_protected_command_past_display_cutoff(self):
        job = self.run_chat(self.fixture.root / "packs/locked", "echo " + "x" * 190 + "; cat index.html")
        events = self.fixture.wait(job, lambda r: r["done"])
        self.assertFalse(any(e["k"] == "approve" for e in events))
        self.assertIn("パック", chat.tasks.CHAT_JOBS[job]["blocked"])
