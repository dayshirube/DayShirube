"""Run the web-only runner against a local stand-in, without a provider account."""
from pathlib import Path
import json
import os
import sys
import time
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import browser_research as research
import remote

REPORT = {"summary": "Brief", "findings": [{"fact": "Fact", "url": "https://example.org/item", "title": "Source"}],
          "questions": ["Next?"]}


def stub(agent, exe):
    return [sys.executable, "-c", """
import sys, json, os, time
text = sys.stdin.read()
assert not os.listdir(".")
assert "OPENAI_API_KEY" not in os.environ
if "wait_here" in text:
    time.sleep(20)
if "no_search" not in text:
    print(json.dumps({"type":"item.completed","item":{"type":"web_search"}}))
print(json.dumps({"type":"item.completed","item":{"type":"agent_message","text":sys.argv[1]}}))
""", json.dumps(REPORT)]


class ResearchTests(unittest.TestCase):
    def setUp(self):
        self.enterContext(patch.object(research, "_jobs", {}))
        self.addCleanup(research._shutdown)

    def call(self, **req):
        return research.handle(req, lambda agent: sys.executable)

    def finish(self, job):
        for _ in range(150):
            result = self.call(action="status", id=job["id"])
            if result["state"] != "running":
                return result
            time.sleep(.02)
        self.fail("job did not finish")

    def test_web_only(self):
        self.assertFalse(remote.full_ok("POST", "/api/browser-research"))
        cmd = research.command("codex", sys.executable)
        for token in ("read-only", "--ignore-rules", "--ignore-user-config", "shell_tool", "mcp_servers={}",
                      'web_search="live"', "apps", "plugins", "--ephemeral"):
            self.assertIn(token, cmd)
        c = research.command("claude", sys.executable)
        self.assertEqual(c[c.index("--tools")+1], "WebSearch,WebFetch")
        self.assertIn("--strict-mcp-config", c)

    def test_invalid(self):
        for topic in ["", "x"*401]:
            with self.assertRaises(ValueError):
                self.call(action="start", agent="codex", topic=topic)
        with self.assertRaises(ValueError):
            self.call(action="start", agent="unknown", topic="topic")
        self.assertEqual(self.call(action="status", id="gone")["state"], "lost")

    def test_only_valid_sources(self):
        items = [{"url": url, "fact": "x"} for url in ("javascript:foo", "http://localhost/", "https://10.0.0.1/",
                 "https://example.org@127.0.0.1/", "https://x.local/", "https://a.example\\@example.org/")]
        data = {"findings": items}
        with self.assertRaises(ValueError):
            research.parse_report(json.dumps(data))
        items.extend(REPORT["findings"])
        valid = research.parse_report("```json\n" + json.dumps(data) + "\n```")
        self.assertEqual(len(valid["findings"]), 1)

    @patch.object(research, "command", stub)
    @patch.dict(os.environ, {"OPENAI_API_KEY": "fake"})
    def test_job_isolation_and_search(self):
        job = self.call(action="start", agent="codex", topic="demo")
        done = self.finish(job)
        self.assertEqual(done["state"], "done", done)
        self.assertEqual(done["searches"], 1)
        self.assertEqual(done["report"]["questions"], ["Next?"])
        self.assertEqual(self.call(action="forget", id=job["id"])["state"], "forgotten")
        self.assertEqual(self.call(action="status", id=job["id"])["state"], "lost")
        failed = self.finish(self.call(action="start", agent="codex", topic="no_search"))
        self.assertEqual(failed["state"], "failed")
        self.assertNotIn("report", failed)

    @patch.object(research, "command", stub)
    def test_stop_and_busy(self):
        job = self.call(action="start", agent="codex", topic="wait_here")
        with self.assertRaises(ValueError):
            self.call(action="start", agent="codex", topic="second")
        self.assertEqual(self.call(action="stop", id=job["id"])["state"], "stopped")
        self.assertEqual(self.finish(job)["state"], "stopped")

    @patch.object(research, "TIMEOUT", .25)
    @patch.object(research, "command", stub)
    def test_timeout(self):
        failed = self.finish(self.call(action="start", agent="codex", topic="wait_here"))
        self.assertEqual(failed["state"], "failed")
        self.assertNotIn("report", failed)

    def test_claude_stream(self):
        events = [{"type":"assistant","message":{"content":[{"type":"tool_use","name":"WebSearch"}]}},
                  {"type":"result","result":json.dumps(REPORT)}]
        stream = "\n".join(map(json.dumps, events))
        with patch.object(research, "command", return_value=[sys.executable,"-c","import sys; print(sys.argv[1])",stream]):
            done = self.finish(self.call(action="start",agent="claude",topic="demo"))
        self.assertEqual(done["state"],"done",done)
        self.assertEqual(done["searches"],1)


if __name__ == "__main__":
    unittest.main()
