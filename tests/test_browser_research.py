"""Run the web-only runner against a local stand-in, without a provider account."""
from pathlib import Path
import base64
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

    def test_pdf_escapes_content_and_cleans_up(self):
        paths = []

        def render(html, dest):
            self.assertIn('default-src \'none\'', html)
            self.assertIn('&lt;script&gt;', html)
            self.assertNotIn('<script>', html)
            self.assertIn('<header>DayShirube　/　Report</header>', html)
            self.assertIn('<aside><b>Summary</b><p>A &amp; B</p></aside>', html)
            self.assertIn('<h2><span>01</span>Table</h2>', html)
            self.assertIn('<th>対象</th>', html)
            self.assertIn('href="https://example.org/?x=1&amp;y=2"', html)
            paths.append(dest)
            dest.write_bytes(b"%PDF-test")

        result = research.report_pdf([{"kind": "title", "label": "Report", "text": "Comparison"},
                                      {"kind": "body", "role": "summary", "label": "Summary", "text": "A & B"},
                                      {"kind": "heading", "number": "01", "text": "Table"},
                                      {"kind": "table", "rows": [["対象"], ["<script>"]]},
                                      {"kind": "source", "url": "https://example.org/?x=1&y=2",
                                       "text": "Link"}], render)
        self.assertEqual(base64.b64decode(result["pdf"]), b"%PDF-test")
        self.assertFalse(paths[0].parent.exists())

    def test_pdf_rejects_invalid_blocks_before_render(self):
        for block in [{"kind": "html", "text": "<p>no</p>"}, {"kind": "body", "text": "a" * 5000},
                      {"kind": "table", "rows": [["header"], ["a", "b"]]},
                      {"kind": "source", "url": "file:///tmp/ignored", "text": "File"}]:
            with self.subTest(kind=block["kind"]), self.assertRaises(ValueError):
                research.report_pdf([block], self.fail)

    def test_pdf_figures_use_plain_text_and_bounded_bar_widths(self):
        item = {"name": "A < B", "text": "25%", "percent": 25}
        charts = {"kind": "charts", "scale": "0 to max",
                  "charts": [{"title": "<script>", "items": [item, dict(item, percent=100)]}]}
        evidence = {"kind": "evidence", "from": "A&B", "to": "<script>"}

        def render(html, dest):
            self.assertIn('style="width:25%"', html)
            self.assertIn('A &lt; B', html)
            self.assertIn('A&amp;B', html)
            self.assertNotIn('<script>', html)
            dest.write_bytes(b"%PDF-test")

        research.report_pdf([charts, evidence], render)
        for value in (True, -1, 101, None, '20%;color:red', float("nan")):
            item["percent"] = value
            with self.subTest(percent=value), self.assertRaises(ValueError):
                research.report_pdf([charts], self.fail)

    def test_pdf_rejects_external_or_invalid_plot_data(self):
        item = {"name": "A", "text": "50%", "percent": 50}
        chart = {"type": "pie", "title": "Mix", "items": [item, item]}
        for image in ("https://example.org/img", "%%%invalid", None,
                      base64.b64encode(b"<svg/>").decode("ascii"), "A" * 500001):
            with self.subTest(size=len(image or "")), self.assertRaises(ValueError):
                research.report_pdf([{"kind": "charts", "scale": "Mix",
                                      "charts": [dict(chart, png=image)]}], self.fail)

    def test_comparison_cells_stay_with_their_source(self):
        source = REPORT["findings"][0]
        entry = dict(source, subject=" Demo ", criteria=[
            {"label": " Price ", "value": " 12 EUR/month "}, None,
            {"label": "Seats", "value": 0}, {"label": "", "value": "wrong"}])
        raw = dict(REPORT, findings=[dict(entry, url="file:///ignore"), entry,
                                     dict(entry, subject=""), dict(entry, criteria="bad"), source])
        rows = research.parse_report(json.dumps(raw))["findings"]
        self.assertEqual(len(rows), 4)
        self.assertEqual(rows[0], dict(source, date="", subject="Demo",
                                       criteria=[{"label": "Price", "value": "12 EUR/month"}]))
        for row in rows[1:]:
            self.assertEqual(row, dict(source, date=""))

    def test_comparison_size_limits(self):
        pair = {"label": "l" * 99, "value": "v" * 500}
        entry = dict(REPORT["findings"][0], subject="s" * 180, criteria=[pair] * 10)
        data = research.parse_report(json.dumps(dict(REPORT, findings=[entry] * 9)))
        self.assertEqual(len(data["findings"]), 6)
        row = data["findings"][0]
        self.assertEqual(len(row["subject"]), 120)
        self.assertEqual(row["criteria"], [{"label": "l" * 60, "value": "v" * 220}] * 5)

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

    def test_page_questions_have_no_web_or_tools(self):
        cmd = research.command("codex", sys.executable, offline=True)
        self.assertIn('web_search="disabled"', cmd)
        self.assertNotIn('web_search="live"', cmd)
        claude = research.command("claude", sys.executable, offline=True)
        self.assertEqual(claude[claude.index("--tools")+1], "")
        self.assertNotIn("--allowedTools", claude)
        output = json.dumps({"type": "item.completed", "item": {"type": "agent_message", "text": "Brief [1]"}})
        with patch.object(research, "command", return_value=[sys.executable, "-c",
                "import sys; assert 'sample' in sys.stdin.read(); print(sys.argv[1])", output]) as make:
            result = self.finish(self.call(action="ask", agent="codex", question="Why?", pages=["sample"]))
            make.assert_called_once_with("codex", sys.executable, offline=True)
        self.assertEqual(result["answer"], "Brief [1]")
        self.assertEqual(result["searches"], 0)
        self.assertNotIn("report", result)
        self.assertNotIn("sample", str(result))

    def test_page_question_limits(self):
        for pages in [[], [""], ["a"]*9, ["x"*6001], ["x"*6000]*5, [42], "string"]:
            with self.assertRaises(ValueError):
                self.call(action="ask", agent="claude", question="Why?", pages=pages)
        for q in ["", " ", "x"*1001]:
            with self.assertRaises(ValueError):
                self.call(action="ask", agent="codex", question=q, pages=["sample"])
        with patch.object(research, "redact", return_value="hidden"), self.assertRaises(ValueError):
            self.call(action="ask", agent="codex", question="Why?", pages=["sample"])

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
