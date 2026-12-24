"""Daily Trends: isolated screens, private editions and CLI behavior."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import Mock, patch
import runpy

CORE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(CORE / "tools"))
import packs

ID = "trend-watch"
DATE = "2026-01-01"


class Trends(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.ws = Path(temp.name)
        self.data = self.ws / "data"
        self.issues = self.data / ID / "editions"
        self.issues.mkdir(parents=True)
        self.state = self.data / "packs.yaml"
        self.state.write_text('{"installed_official":["trend-watch"]}', encoding="utf-8")

    def test_morning_transfer_stops_before_reading_the_queue_without_consent(self):
        with patch.dict(os.environ, BRIDGE_HOME=str(self.ws)):
            main = runpy.run_path(str(CORE / "packs/trend-watch/skills/trend/study.py"))["main"]
        status = Mock(return_value=subprocess.CompletedProcess([], 0, "off"))
        load = Mock(return_value={})
        main.__globals__.update(tasks=status, load=load)
        self.assertEqual(main(["send"]), 0)
        status.assert_called_once_with("learn-note", "--status")
        load.assert_not_called()
        self.assertEqual(main(["send", "--manual"]), 0)
        load.assert_called_once()
        status.return_value.stdout = "on"
        self.assertEqual(main(["send"]), 0)
        self.assertEqual(load.call_count, 2)

    def test_private_files_and_disabled_reader(self):
        self.assertTrue(packs.mobile_screen_pack(self.ws, ID))
        self.assertFalse(packs.packs_by_id(self.ws)[ID]["forkable"])
        self.assertIn('packFrame({"pack": "trend-watch"', packs.bundle(self.ws, "scripts"))
        self.assertEqual(packs.frame_file(self.ws, ID, "editions/index.js")[0], b"TREND.index([]);")
        html, _, policy = packs.frame_file(self.ws, ID, "index.html")
        self.assertIn(b"../../pack-blocks.js", html)
        self.assertIn("sandbox allow-scripts", policy)
        self.assertIn("connect-src 'none'", policy)
        folder = self.issues / DATE
        folder.mkdir()
        (folder / "movie.webm").write_bytes(b"video")
        (folder / "other.js").write_bytes(b"private")
        body, mime, _ = packs.frame_file(self.ws, ID, f"editions/{DATE}/movie.webm")
        self.assertEqual((body, mime), (b"video", "video/webm"))
        for rel in ("../packs.yaml", f"{DATE}/other.js", f"{DATE}/../index.js", "bad/edition.js"):
            with self.assertRaises(PermissionError):
                packs.frame_file(self.ws, ID, "editions/" + rel)
        self.state.write_text('{"installed_official":[]}', encoding="utf-8")
        self.assertFalse(packs.mobile_screen_pack(self.ws, ID))
        with self.assertRaises(PermissionError):
            packs.frame_file(self.ws, ID, "editions/index.js")

    def test_redirected_media_is_refused(self):
        try:
            (self.issues / "index.js").symlink_to(self.state)
        except OSError:
            self.skipTest("Cannot create symlinks")
        with self.assertRaises(PermissionError):
            packs.frame_file(self.ws, ID, "editions/index.js")

    def test_existing_workspace_reader_keeps_its_permissions(self):
        local = self.ws / "packs" / ID
        local.mkdir(parents=True)
        (local / "pack.yaml").write_text("id: trend-watch\nscreens: [{route: trend-watch, title: Trends, file: index.html}]\n")
        (local / "index.html").write_bytes(b"legacy")
        (local / "server.py").write_bytes(b"ignored")
        for active in (True, False):
            self.state.write_text(json.dumps({"installed_official": [], "enabled": [ID] if active else []}))
            reader, = [p for p in packs.list_packs(self.ws) if p["id"] == ID]
            self.assertFalse(reader["official"] or reader["server"] or reader["error"])
            self.assertEqual(reader["enabled"], active)
            self.assertIn(ID, packs.hook_selection(self.ws)[0])
            if active:
                self.assertIn(b"legacy", packs.frame_file(self.ws, ID, "index.html")[0])

    @unittest.skipUnless(shutil.which("node"), "Node.js required")
    def test_history_deep_links_and_invalid_draft(self):
        def run(*args, body=None, check=True):
            return subprocess.run([sys.executable, str(CORE / "tools/tasks.py"), "trends", *args],
                                  env={**os.environ, "BRIDGE_HOME": str(self.ws), "PYTHONUTF8": "1"},
                                  cwd=CORE, input=body, capture_output=True, encoding="utf-8", check=check, timeout=20)

        self.assertEqual(json.loads(run("voice", "--stories").stdout), [])
        folder = self.issues / DATE
        folder.mkdir()
        story = dict(id="one", title="Headline", theme="Test", slot="work", blocks=[dict(type="p", text="Fact")])
        issue = json.dumps(dict(date=DATE, stories=[story]))
        (folder / "edition.js").write_text(f"TREND.edition({issue});")
        index = self.issues / "index.js"
        index.write_text(f"TREND.index([{issue}]);")
        before = index.read_bytes()
        self.assertIn("Headline", run("check", "--history", "2026-01-02").stdout)
        self.assertNotEqual(run("check", DATE, check=False).returncode, 0)
        self.assertEqual(index.read_bytes(), before)
        key = DATE + "/one"
        self.assertEqual(json.loads(run("voice", "--stories").stdout)[0]["key"], key)
        answer = dict(angle="基礎から知る", question="How?", answer="Detail",
                      sources=[dict(title="Source", url="https://example.org/")])
        run("deep", "save", key, "-", body=json.dumps(answer))
        saved, = (self.data / "pack-store" / ID / ("group-deep-" + DATE)).glob("*.json")
        result = json.loads(run("deep", "context", key, saved.stem).stdout)
        self.assertEqual(result["parents"][0]["answer"], "Detail")
        self.assertEqual(index.read_bytes(), before)
