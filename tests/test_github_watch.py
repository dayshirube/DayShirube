"""Regression tests for the PC-only Dependabot alert reader."""
import datetime as dt
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import github_watch as gh
import packs


class GitHubWatchTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.ws = Path(tmp.name)
        pack = self.ws / "packs/security-watch"
        pack.mkdir(parents=True)
        self.manifest = pack / "pack.yaml"
        self.manifest.write_text("id: security-watch\noptional_permissions: [github-watch]\n")
        (self.ws / "data").mkdir()
        (self.ws / "data/packs.yaml").write_text("enabled: [security-watch]\n")
        self.store = {"schema": 1, "assets": [{"id": "test"}], "github": {"repo": "ignored/forged"}}
        packs.store(self.ws, gh.PACK, self.store, write=True)
        self.job = dict(action="connect", repo="example/demo", hours=24, asset="test")
        self.start = dt.datetime(2026, 12, 1, tzinfo=dt.timezone.utc)
        self.query = Mock(return_value=([{"number": 1}], "ok"))

    def link(self):
        return gh.handle(self.ws, {"action":"list"})["links"].get("test")

    def tick(self, hours):
        gh.tick(self.ws, now=self.start + dt.timedelta(hours=hours), lookup=self.query)

    def connect(self):
        gh.handle(self.ws, self.job, now=self.start, lookup=self.query)

    def test_daily_retry_and_stop(self):
        self.tick(0)
        self.query.assert_not_called()
        self.connect()
        first = self.link()
        self.assertEqual(first["next"], "2026-12-02T00:00:00.000Z")
        self.tick(23)
        self.query.assert_called_once_with("example/demo")
        self.query.return_value = ([], "offline")
        self.tick(24)
        self.assertEqual(self.link()["rows"], first["rows"])
        self.assertEqual(self.link()["status"], "offline")
        self.assertEqual(self.link()["next"], "2026-12-02T01:00:00.000Z")
        self.query.return_value = ([], "ok")
        self.tick(25)
        self.assertEqual(self.link()["rows"], [])
        self.assertEqual(packs.store(self.ws, gh.PACK), self.store)
        gh.handle(self.ws, dict(action="disconnect", asset="test", revision=first["revision"]))
        self.tick(120)
        self.assertIsNone(self.link())
        self.assertEqual(self.query.call_count, 3)

    def test_weekly_and_disconnect_in_flight(self):
        self.job.update(hours=168)
        self.connect()
        self.tick(167)
        self.query.assert_called_once()
        def cancel(repo):
            gh.handle(self.ws, dict(action="disconnect", asset="test", revision=self.link()["revision"]))
            return [], "ok"
        self.query.side_effect = cancel
        self.tick(168)
        self.assertIsNone(self.link())

    def test_scope_and_revocation(self):
        for repo in ["../foo", "a/..", "a/b/other", "a/b?x", "https://example.org/x", "a/b\n", "--foo/bar"]:
            with self.assertRaises(ValueError):
                gh.handle(self.ws, dict(self.job, repo=repo), lookup=self.query)
        for args in [dict(asset="missing"),dict(hours=1),dict(action="refresh")]:
            with self.assertRaises(ValueError):
                gh.handle(self.ws, self.job | args, lookup=self.query)
        self.query.assert_not_called()
        self.connect()
        with self.assertRaises(ValueError):
            self.connect()
        self.manifest.write_text("id: security-watch\npermissions: [records]\n")
        with self.assertRaises(ValueError):
            self.tick(30)
        self.query.assert_called_once()

    @patch("github_watch.subprocess.run")
    def test_fixed_read_only_request_and_minimal_fields(self, run):
        alert = {"number": 42, "state": "open", "dependency": {"package": {"name":"demo", "ecosystem":"pip"}},
                 "security_advisory": {"summary":"Demo", "description":"private-sentinel", "severity":"high"}}
        run.return_value = subprocess.CompletedProcess([],0,json.dumps([alert]).encode(), b"")
        rows, status = gh.fetch("demo/repo")
        self.assertEqual(status,"ok")
        self.assertNotIn("private-sentinel",str(rows))
        command = run.call_args.args[0]
        self.assertEqual(command[:-1],["gh","api","--hostname","github.com","--method","GET"])
        self.assertTrue(command[-1].startswith("repos/demo/repo/dependabot/alerts?state=open&"))
        run.return_value.stdout = json.dumps([alert] * 81).encode()
        self.assertEqual(gh.fetch("demo/repo")[1], "partial")
        run.return_value.stdout = b'[{}]'
        self.assertEqual(gh.fetch("demo/repo")[1], "invalid")
        for message, status in [(b"HTTP 403", "auth"), (b"HTTP 404","not_found"),
                                (b"Dependabot alerts are disabled for this repository.", "disabled")]:
            run.return_value = subprocess.CompletedProcess([],1,b"",message)
            self.assertEqual(gh.fetch("demo/repo"), ([],status))

    @patch("github_watch.fetch_codeql")
    def test_opt_in_independent_retry_and_stop(self, code):
        self.connect()
        old = self.link()
        enable = dict(self.job, action="enable-codeql", revision=old["revision"])
        with self.assertRaises(ValueError):
            gh.handle(self.ws, dict(enable, repo="other/repo"), now=self.start, lookup=self.query)
        code.assert_not_called()
        code.return_value = ([{"number": 1}], "ok")
        gh.handle(self.ws, enable, now=self.start, lookup=self.query)
        self.assertEqual(self.link()["next"], old["next"])
        self.assertNotEqual(self.link()["revision"], old["revision"])
        code.return_value = ([], "offline")
        self.query.return_value = ([], "ok")
        self.tick(24)
        self.assertEqual(self.link()["codeql"]["rows"], [{"number": 1}])
        self.assertEqual(self.link()["codeql"]["status"], "offline")
        self.assertEqual(self.link()["rows"], [])
        code.return_value = ([], "ok")
        self.tick(25)
        self.assertEqual(self.query.call_count, 2)
        self.assertEqual(self.link()["codeql"]["rows"], [])
        gh.handle(self.ws, dict(enable, action="disable-codeql", revision=self.link()["revision"]))
        self.tick(50)
        self.assertNotIn("codeql", self.link())
        self.assertEqual(code.call_count, 3)
        self.assertEqual(self.query.call_count, 3)

    @patch("github_watch._page")
    def test_codeql_pages_and_redaction(self, page):
        alert = {"number": 1, "state": "open", "tool": {"name": "CodeQL"},
                 "rule": {"id": "example/check", "security_severity_level": "high", "help": "sentinel"},
                 "most_recent_instance": {"location": {"path": "example.js", "start_line": 2},
                                          "message": {"text": "sentinel"}}}
        first = [dict(alert, number=i) for i in range(1, 101)]
        page.side_effect = [(first, "ok"), ([dict(alert, number=i) for i in range(101, 194)], "ok")]
        rows, status = gh.fetch_codeql("example/demo")
        self.assertEqual((len(rows), status), (193, "ok"))
        self.assertNotIn("sentinel", str(rows))
        self.assertEqual(rows[0]["line"], 2)
        self.assertIn("code-scanning/alerts?state=open&tool_name=CodeQL&per_page=100&page=2", page.call_args.args[0])
        page.side_effect = [(first, "ok"), ([], "auth")]
        self.assertEqual(gh.fetch_codeql("example/demo"), ([], "auth"))
        page.side_effect = [(first, "ok"), ([alert], "ok")]
        self.assertEqual(gh.fetch_codeql("example/demo")[1], "partial")
        page.side_effect = [([dict(alert, tool={"name":"other"})], "ok")]
        self.assertEqual(gh.fetch_codeql("example/demo"), ([], "invalid"))
        page.side_effect = [([], "ok"), ([], "ok"), ([], "ok"), ([{"error": ""}], "ok")]
        self.assertEqual(gh.fetch_codeql("example/demo"), ([], "unverified"))
        self.assertEqual(gh.fetch_codeql("example/demo"), ([], "ok"))
