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
