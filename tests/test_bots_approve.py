"""AI bot の「次回も許可」: 承認した種類のコマンドを定義の auto_approve に足し、次の結果からは聞かずに実行する。"""
from sandbox_skip import outside_sandbox  # noqa: E402  (tests/sandbox_skip.py)
import json
import time
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import bots

DEF = "name: 見張り役\nicon: 🔭\nenabled: false\nrole: |\n  見張る\n"


def run_with(rid, *props):
    return {"id": rid, "bot": "watcher", "name": "見張り役", "icon": "🔭", "trigger": "手動", "at": "2026-12-05T10:00:00",
            "state": "done", "summary": "", "proposals": [{"title": t, "state": "pending", "command": c} for t, c in props]}


class ApproveAlways(unittest.TestCase):
    def setUp(self):
        self.tmp = TemporaryDirectory()
        ws = Path(self.tmp.name)
        (ws / "data" / "bots").mkdir(parents=True)
        (ws / "data" / "bots" / "watcher.yaml").write_text(DEF, encoding="utf-8")
        self.b = bots.Bots(ws)
        self.calls = []
        self.b._tasks = lambda args: self.calls.append(args) or "ok"

    def tearDown(self):
        self.tmp.cleanup()

    def test_remember_and_auto_run(self):
        self.b._save_inbox([run_with("r1", ("記録", ["worklog", "PROJ-1", "--log", "x"]))])
        self.b.approve_always("r1", 0)
        self.assertEqual(self.b.get("watcher")["auto_approve"], ["worklog"])
        self.assertEqual(len(self.calls), 1)
        # 次の結果: worklog は聞かずに実行、set-status は確認待ちのまま
        self.b._save_inbox([*self.b.inbox(), run_with("r2", ("記録", ["worklog", "PROJ-2", "--log", "y"]),
                                                       ("状態", ["set-status", "PROJ-2", "done"]))])
        run = self.b._auto_approve(self.b.get("watcher"), next(r for r in self.b.inbox() if r["id"] == "r2"))
        self.assertEqual([p["state"] for p in run["proposals"]], ["done", "pending"])
        self.assertTrue(run["proposals"][0]["auto"])
        self.b.forget_approve("watcher", "worklog")
        self.assertEqual(self.b.get("watcher")["auto_approve"], [])

    def test_only_commands(self):
        r = run_with("r1")
        r["proposals"] = [{"title": "文面", "state": "pending", "draft": "こんにちは"}]
        self.b._save_inbox([r])
        with self.assertRaises(ValueError):
            self.b.approve_always("r1", 0)

# 発言を読み、承認の窓口に Bash の許可を問い合わせ、答えを result に書く（tests/test_chat_approve.py と同じ偽の claude）
FAKE = r"""#!/usr/bin/env python3
import json, os, sys
from urllib.request import Request, urlopen
first = json.loads(sys.stdin.readline())
config = json.loads(sys.argv[sys.argv.index("--mcp-config") + 1])["mcpServers"]["dayshirube_approval"]
def rpc(method, params):
    data = json.dumps({"jsonrpc": "2.0", "id": 1, "method": method, "params": params}).encode()
    req = Request(config["url"], data, {k: os.path.expandvars(v) for k, v in config["headers"].items()})
    with urlopen(req, timeout=8) as r:
        return json.load(r)["result"]
call = rpc("tools/call", {"name": "ask", "arguments": {"tool_name": "Bash", "input": {"command": "git push"}}})
r = json.loads(call["content"][0]["text"])
print(json.dumps({"type": "result", "is_error": False, "session_id": "s1", "result": r["behavior"] + ":" + first["message"]["content"][-1]["text"]}), flush=True)
sys.stdin.read()
"""


class SayWithApproval(unittest.TestCase):
    @outside_sandbox
    def test_card_allow(self):
        with TemporaryDirectory() as tmp:
            ws = Path(tmp)
            (ws / "data" / "bots").mkdir(parents=True)
            (ws / "data" / "bots" / "watcher.yaml").write_text(DEF, encoding="utf-8")
            fake = ws / "claude"
            fake.write_text(FAKE)
            fake.chmod(0o755)
            asked = []
            b = bots.Bots(ws, claude=str(fake), on_ask=lambda bot, card: asked.append((bot["id"], card["name"])))
            b.say("watcher", "押して", system="", tools=[])
            for _ in range(100):
                cards = [x for x in b.thread("watcher") if x.get("role") == "approve" and x.get("open")]
                if cards:
                    break
                time.sleep(0.05)
            self.assertEqual(cards[0]["name"], "Bash")
            b.answer_ask("watcher", cards[0]["id"], True)
            for _ in range(100):
                if "chat:watcher" not in b.running:
                    break
                time.sleep(0.05)
            msgs = b.chat_log("watcher")["msgs"]
            self.assertEqual([m["role"] for m in msgs], ["user", "approve", "bot"])
            self.assertTrue(msgs[1]["answer"])
            self.assertEqual(msgs[2]["text"], "allow:押して")
            self.assertNotIn("watcher", b.asks)
            self.assertEqual(asked, [("watcher", "Bash")])   # OS の通知を出す呼び出し


# Codex App Server の偽物: ターンを始めたらコマンドの許可を求め、答え（accept / decline）を返事にする
FAKE_CODEX = r"""#!/usr/bin/env python3
import json, sys
def send(**p): print(json.dumps(p), flush=True)
def read():
    while True:
        p = json.loads(sys.stdin.readline())
        if "id" in p or p.get("method") != "initialized":
            return p
read(); send(id=1, result={})
read(); send(id=2, result={"thread": {"id": "t1"}})
turn = read(); send(id=3, result={"turn": {"id": "u1"}})
text = turn["params"]["input"][0]["text"].split("---")[-1].strip()
send(id=99, method="item/commandExecution/requestApproval",
     params={"threadId": "t1", "turnId": "u1", "itemId": "c1", "command": "git push", "cwd": "/tmp"})
decision = read()["result"]["decision"]
send(method="item/completed", params={"threadId": "t1", "turnId": "u1", "item": {"id": "m1", "type": "agentMessage", "text": decision + ":" + text}})
send(method="turn/completed", params={"threadId": "t1", "turnId": "u1", "turn": {"id": "u1", "status": "completed"}})
sys.stdin.read()
"""


class CodexSayWithApproval(unittest.TestCase):
    def test_card_deny(self):
        with TemporaryDirectory() as tmp:
            ws = Path(tmp)
            (ws / "data" / "bots").mkdir(parents=True)
            (ws / "data" / "bots" / "watcher.yaml").write_text(DEF + "chat_agent: codex\n", encoding="utf-8")
            fake = ws / "codex"
            fake.write_text(FAKE_CODEX)
            fake.chmod(0o755)
            b = bots.Bots(ws, claude=str(fake))
            b._chat_bin = lambda agent: str(fake)
            with patch("codex_chat.sqlite_args", return_value=[]):
                b.say("watcher", "押して", system="", tools=[])
                for _ in range(100):
                    cards = [x for x in b.thread("watcher") if x.get("role") == "approve" and x.get("open")]
                    if cards:
                        break
                    time.sleep(0.05)
                self.assertEqual(cards[0]["name"], "Bash")
                b.answer_ask("watcher", cards[0]["id"], False)
                for _ in range(100):
                    if "chat:watcher" not in b.running:
                        break
                    time.sleep(0.05)
            c = b.chat_log("watcher")
            self.assertEqual([m["role"] for m in c["msgs"]], ["user", "approve", "bot"])
            self.assertFalse(c["msgs"][1]["answer"])
            self.assertEqual(c["msgs"][2]["text"], "decline:押して")
            self.assertEqual((c["agent"], c["session"]), ("codex", "t1"))


if __name__ == "__main__":
    unittest.main()
