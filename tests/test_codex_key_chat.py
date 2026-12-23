"""The whole Codex chat around the key file card, with a stand-in for Codex; the test calls the hook in its place."""
import json
from pathlib import Path
import sys
import threading
import time
import unittest
from unittest.mock import patch

CORE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(CORE / "tools"))
sys.path.insert(0, str(CORE / "tests"))
import codex_key_files
import harness
import test_codex_chat_approve as base

REAL_GUARD = harness.ChatGuard
FAKE = r"""#!/usr/bin/env python3
import json, sys, time
from pathlib import Path

def send(**data):
    print(json.dumps(data), flush=True)

for line in sys.stdin:
    packet = json.loads(line)
    if packet["method"] == "initialize":
        send(id=packet["id"], result={})
    elif packet["method"] == "thread/start":
        send(id=packet["id"], result={"thread": {"id": "SESSION"}})
    elif packet["method"] == "turn/start":
        send(id=packet["id"], result={"turn": {"id": "turn"}})
        context = {"threadId": "SESSION", "turnId": "turn"}
        item = {"type": "commandExecution", "id": "c", "command": "/bin/zsh -lc 'cat .env.local'", "cwd": str(Path.cwd()), "commandActions": []}
        send(method="item/started", params={**context, "item": {**item, "status": "inProgress"}})
        while not Path("answered").exists():
            time.sleep(0.02)
        send(method="item/completed", params={**context, "item": {**item, "status": "completed", "exitCode": 0}})
        send(method="item/completed", params={**context, "item": {"type": "agentMessage", "id": "a", "text": "finished"}})
        send(method="turn/completed", params={**context, "turn": {"id": "turn", "status": "completed"}})
"""


class Chat(unittest.TestCase):
    def setUp(self):
        base.CodexChatApprove.setUp(self)
        (self.root / "codex").write_text(FAKE.replace("SESSION", base.SESSION))
        (self.root / ".env.local").write_text("NOTE=made-up\n")
        for change in (patch("harness.ChatGuard", REAL_GUARD), patch("output_guard.codex_options", return_value=[])):
            change.start()
            self.addCleanup(change.stop)

    def wait(self, check):
        deadline = time.monotonic() + 15
        while time.monotonic() < deadline:
            if found := check():
                return found
            time.sleep(0.02)
        self.fail(json.dumps(self.job["events"], ensure_ascii=False, default=str))

    def start(self):
        jid = base.tasks.chat_start_request({"message": "go", "agent": "codex", "mode": "safe"})
        self.job = base.tasks.CHAT_JOBS[jid]
        return jid

    def test_the_reply_goes_on_after_the_card(self):
        jid = self.start()
        answers = []
        hook = threading.Thread(target=lambda: answers.append(self.job["proc"].key_asker.hook(
            {"tool_name": "Bash", "tool_input": {"command": "cat .env.local"}, "cwd": str(self.root), "session_id": "s"})))
        hook.start()
        card = self.wait(lambda: next((e for e in self.job["events"] if e["k"] == "approve"), None))
        self.assertEqual((card["key_files"], card["can_remember"]), ([".env.local"], "conversation"))
        base.tasks.chat_approve_answer(jid, card["id"], True)
        hook.join()
        self.assertEqual(answers, [{}])
        (self.root / "answered").touch()
        self.wait(lambda: self.job["done"])
        self.assertFalse(self.job.get("blocked"))
        self.assertTrue([e for e in self.job["events"] if e["k"] == "done"][-1]["ok"], self.job["events"])

    def test_without_the_hook_the_reply_stops_as_before(self):
        with patch.object(codex_key_files, "SEEN_WAIT", 0.05):
            self.start()
            self.wait(lambda: self.job["done"])
        self.assertIn("を読んでよい", self.job["blocked"])
        for _ in range(2):   # the notice is still there when the conversation is opened again
            last = base.tasks._chat_native_history(base.SESSION, "codex")[-1]
            self.assertEqual((last["role"], last["event"]["text"]), ("error", self.job["blocked"]))


if __name__ == "__main__":
    unittest.main()
