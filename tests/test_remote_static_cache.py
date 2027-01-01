"""外からの入口（tools/remote.py）: スマホの画面の部品（JS・CSS）に ETag を付け、変わっていなければ 304 で中身を送らない。API は覚えさせない"""
from sandbox_skip import outside_sandbox  # noqa: E402  (tests/sandbox_skip.py)
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from functools import partial
from pathlib import Path
import sys
import json
from types import SimpleNamespace
import re
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))

import remote
from release import version


def _serve(handler):
    srv = ThreadingHTTPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv


class RemoteStaticCacheTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        root = Path(folder.name)
        (root / "mobile.css").write_text("body{color:red}", encoding="utf-8")
        app = Path(__file__).resolve().parents[1] / "app"
        for asset in ("chat-image-editor.css", "js/core/chat-image-editor.js"):
            target = root / asset
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes((app / asset).read_bytes())
        (root / "skin").mkdir()
        (root / "skin" / "skin-sumi.css").write_text(":root{--accent:#c0392b}", encoding="utf-8")
        (root / "api").mkdir()
        (root / "api" / "health").write_text('{"ok":true}', encoding="utf-8")
        (root / "api" / "ai-sessions").mkdir()
        (root / "api" / "ai-sessions" / "count").write_text('{"count":2}', encoding="utf-8")
        quiet = type("Q", (SimpleHTTPRequestHandler,), {"log_message": lambda *a: None})
        self.app = _serve(partial(quiet, directory=str(root)))
        self.addCleanup(self.app.shutdown)
        p = patch.object(remote, "device_of", return_value={"id": "d1"})
        p.start(); self.addCleanup(p.stop)
        p = patch.object(remote, "touch", lambda *a: None)
        p.start(); self.addCleanup(p.stop)
        handler = remote.make_handler(root, self.app.server_address[1])
        handler.log_message = lambda *a: None
        self.gate = _serve(handler)
        self.addCleanup(self.gate.shutdown)
        self.base = f"http://127.0.0.1:{self.gate.server_address[1]}"

    def get(self, path, headers=None):
        req = urllib.request.Request(self.base + path, headers={"Cookie": f"{remote.COOKIE}=t", **(headers or {})})
        try:
            with urllib.request.urlopen(req) as r:
                return r.status, r.headers, r.read()
        except urllib.error.HTTPError as e:
            return e.code, e.headers, e.read()

    @outside_sandbox
    def test_static_file_revalidates_with_etag(self):
        status, h, body = self.get("/mobile.css")
        self.assertEqual((status, body), (200, b"body{color:red}"))
        self.assertEqual(h["Cache-Control"], "no-cache")
        tag = h["ETag"]
        self.assertTrue(tag)
        status, _, body = self.get("/mobile.css", {"If-None-Match": tag})
        self.assertEqual((status, body), (304, b""))
        status, _, body = self.get("/mobile.css", {"If-None-Match": '"other"'})
        self.assertEqual(status, 200)

    @outside_sandbox
    def test_api_is_not_cached(self):
        status, h, _ = self.get("/api/health")
        self.assertEqual(status, 200)
        self.assertEqual(h["Cache-Control"], "no-store")
        self.assertIsNone(h["ETag"])

    @outside_sandbox
    def test_mobile_connection_only_reports_current_device(self):
        with patch.object(remote, "device_of", return_value={
            "id": "d1", "name": "試験端末", "hash": "private", "full": False,
        }):
            status, headers, body = self.get("/api/mobile-connection")
            self.assertEqual(status, 200)
            self.assertEqual(headers["Cache-Control"], "no-store")
            self.assertEqual(json.loads(body), {
                "computer": remote.socket.gethostname(), "os": remote.computer_os(), "registered": True, "device": "試験端末",
                "version": version(), "cloud_url": "https://app.dayshirube.com",
                "trial_open": False, "cloud_key_rejected": False,
            })
            with patch.dict(remote._BG, cloud=SimpleNamespace(key_rejected=True)):
                self.assertTrue(json.loads(self.get("/api/mobile-connection")[2])["cloud_key_rejected"])
            self.assertEqual(self.get("/api/mobile-connection?device=other")[0], 400)
            with patch("cloud_link.load", return_value={"url": "https://cloud.example.test", "token": "private"}), \
                    patch("account.trial_open", return_value=True):
                status, _, body = self.get("/api/mobile-connection")
                self.assertEqual(status, 200)
                self.assertEqual(json.loads(body)["cloud_url"], "https://cloud.example.test")
                self.assertTrue(json.loads(body)["trial_open"])
                self.assertNotIn(b"private", body)
            with patch("cloud_link.load", return_value={"url": "https://user:private@example.com", "token": "private"}):
                status, _, body = self.get("/api/mobile-connection")
                self.assertEqual(status, 200)
                self.assertIsNone(json.loads(body)["cloud_url"])
                self.assertNotIn(b"private", body)
        with patch.object(remote, "device_of", return_value=None):
            self.assertEqual(self.get("/api/mobile-connection")[0], 401)

    @outside_sandbox
    def test_chat_image_editor_files_pass_for_mobile_device(self):
        for path in ("/chat-image-editor.css", "/js/core/chat-image-editor.js"):
            with self.subTest(path=path):
                status, headers, body = self.get(path)
                self.assertEqual(status, 200)
                self.assertTrue(headers["ETag"])
                self.assertIn(b"chat-image-editor", body)

    @outside_sandbox
    def test_review_count_passes_without_queries(self):
        self.assertEqual(self.get("/api/ai-sessions/count")[::2], (200, b'{"count":2}'))
        self.assertEqual(self.get("/api/ai-sessions/count?session=x")[0], 403, "件数だけを通す")
        self.assertEqual(self.get("/api/ai-sessions")[0], 404, "判断待ちの本文は外に出さない")


    @outside_sandbox
    def test_selected_skin_css_passes(self):
        """設定の「見た目」で選んだ着せ替え（/skin/<id>.css）はスマホからも読める。問い合わせ付き・ほかの形は通さない"""
        self.assertEqual(self.get("/skin/skin-sumi.css")[::2], (200, b":root{--accent:#c0392b}"))
        self.assertEqual(self.get("/skin/skin-sumi.css?x=1")[0], 404)
        self.assertEqual(self.get("/skin/../mobile.css")[0], 404, "フォルダをさかのぼる形は通さない")
        self.assertEqual(self.get("/skin/Bad_ID.css")[0], 404)
        self.assertEqual(self.get("/skin/skin-sumi.js")[0], 404)


class RemoteReviewReadTest(unittest.TestCase):
    def test_only_read_with_a_session_passes_and_asks_for_the_count(self):
        sid = "10000000-1000-4000-8000-0000000000a1"
        self.assertEqual(remote._post_ok("/api/ai-sessions/review", {"action": "read", "session": sid}),
                         {"action": "read", "session": sid, "brief": True})
        for bad in ({"action": "seen", "job": "x"}, {"action": "reply", "job": "x", "message": "m"}, {"action": "close", "session": sid},
                    {"action": "read", "session": "../x"}, {"action": "read", "session": sid, "message": "m"}):
            self.assertIsNone(remote._post_ok("/api/ai-sessions/review", bad), bad)


class RemoteRecapTest(unittest.TestCase):
    def test_summary_request_keeps_only_bounded_text(self):
        body = {"action": "recap", "turns": [{"user": "u" * 2000, "reply": "r" * 5000, "path": "/x"}],
                "agent": "claude", "language": "ja-JP", "mode": "auto"}
        self.assertEqual(remote._post_ok("/api/chat", body),
                         {"action": "recap", "turns": [{"user": "u" * 1000, "reply": "r" * 2600}], "agent": "claude", "language": "ja-JP"})
        for bad in ({"turns": []}, {"turns": body["turns"] * 9}, {"turns": ["x"]}, {"turns": [{"user": "u"}]}, {"agent": None}):
            self.assertIsNone(remote._post_ok("/api/chat", {**body, **bad}), bad)

    @outside_sandbox
    def test_every_script_of_the_phone_page_reaches_paired_phones(self):
        html = (Path(__file__).resolve().parents[1] / "app/m.html").read_text(encoding="utf-8")
        scripts = {"/" + src for src in re.findall(r'<script[^>]* src="([^"]+)"', html)}
        self.assertIn("/js/mobile/chat-recap.js", scripts)
        self.assertEqual(scripts - remote.ALLOW_GET, set())


if __name__ == "__main__":
    unittest.main()
