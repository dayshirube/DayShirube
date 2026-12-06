"""右パネルの Web（tools/web_fetch.py）: 埋め込めるかの判定・PC の内側には取りに行かない・内側への転送は断る・外の入口では通さない"""
from email.message import Message
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))

import remote
import web_fetch


def _headers(**kw) -> Message:
    m = Message()
    for k, v in kw.items():
        for x in (v if isinstance(v, list) else [v]):
            m[k.replace("_", "-")] = x
    return m


class FrameTest(unittest.TestCase):
    def test_frame_ok(self):
        self.assertTrue(web_fetch.frame_ok(_headers()))
        self.assertFalse(web_fetch.frame_ok(_headers(X_Frame_Options="DENY")))
        self.assertFalse(web_fetch.frame_ok(_headers(X_Frame_Options="SAMEORIGIN")))
        self.assertFalse(web_fetch.frame_ok(_headers(Content_Security_Policy="default-src 'self'; frame-ancestors 'self'")))
        self.assertTrue(web_fetch.frame_ok(_headers(Content_Security_Policy="frame-ancestors *")))
        self.assertTrue(web_fetch.frame_ok(_headers(Content_Security_Policy="default-src 'self'")))


class SafetyTest(unittest.TestCase):
    def test_inside_addresses_are_not_fetched(self):
        for u in ("http://127.0.0.1:8765/", "http://localhost/", "http://10.0.0.1/", "http://192.168.1.1/admin", "http://169.254.169.254/latest"):
            self.assertEqual(web_fetch.fetch(u), {"url": u, "local": True, "frame_ok": True}, u)

    def test_bad_urls(self):
        for u in ("file:///etc/passwd", "javascript:alert(1)", "https://user:pw@example.org/", "ftp://example.org/"):
            with self.assertRaises(ValueError, msg=u):
                web_fetch.fetch(u)

    def test_redirect_to_inside_is_refused(self):
        with self.assertRaises(ValueError):
            web_fetch._Redirect().redirect_request(None, None, 302, "Found", {}, "http://127.0.0.1:8765/api/secrets")

    def test_remote_entrance_denies(self):
        self.assertFalse(remote.full_ok("GET", "/api/web"))

    def test_charset(self):
        self.assertEqual(web_fetch._charset("text/html; charset=Shift_JIS", b""), "Shift_JIS")
        self.assertEqual(web_fetch._charset("text/html", b'<meta charset="euc-jp">'), "euc-jp")
        self.assertEqual(web_fetch._charset("", b""), "utf-8")


if __name__ == "__main__":
    unittest.main()
