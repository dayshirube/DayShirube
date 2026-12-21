"""Exercise the chat reader with a fake provider and actual pack rules."""
import json
import shlex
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
        shell = "/bin/zsh -lc " + shlex.quote(command)
        script = chat.FAKE.replace('"/bin/zsh -lc \'rg price docs/spec.md\'"', repr(shell)).replace(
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

    def test_python_edit_in_other_pack_continues(self):
        job = self.run_chat(self.fixture.root, 'W=$PWD; cd "$W/packs/other" || exit; ' + self.python_edit())
        chat.tasks.chat_approve_answer(job, self.fixture.approve(job)["id"], False)
        self.assertTrue(self.fixture.wait(job, lambda r: r["done"])[-1]["ok"])
        self.assertFalse(chat.tasks.CHAT_JOBS[job].get("blocked"))

    @staticmethod
    def python_edit():
        return ("python3 - <<'PY'\nfrom pathlib import Path\n" + "# padding\n" * 150
                + "p = Path('index.html')\np.write_text(p.read_text().replace('a', 'b'))\nPY")

    def test_same_python_edit_in_locked_pack_stops(self):
        job = self.run_chat(self.fixture.root, 'W=$PWD; cd "$W/packs/locked" || exit; ' + self.python_edit())
        self.fixture.wait(job, lambda r: r["done"])
        self.assertIn("パックが保護しているファイル", chat.tasks.CHAT_JOBS[job]["blocked"])

    def test_protected_command_past_display_cutoff(self):
        job = self.run_chat(self.fixture.root / "packs/locked", "echo " + "x" * 190 + "; cat index.html")
        events = self.fixture.wait(job, lambda r: r["done"])
        self.assertFalse(any(e["k"] == "approve" for e in events))
        self.assertIn("パック", chat.tasks.CHAT_JOBS[job]["blocked"])
