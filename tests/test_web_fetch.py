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


class LoginTest(unittest.TestCase):
    def test_is_login(self):
        for u in ("https://t.ciamlogin.com/x/oauth2/v2.0/authorize", "https://login.microsoftonline.com/common", "https://accounts.google.com/o",
                  "https://gw.example.org/auth/login?next=/link", "https://example.org/login", "https://example.org/signin/", "https://example.org/oauth/token"):
            self.assertTrue(web_fetch.is_login(u), u)
        for u in ("https://example.org/", "https://example.org/blog/login-tips", "https://example.org/authors"):
            self.assertFalse(web_fetch.is_login(u), u)


class SearchTest(unittest.TestCase):
    def test_parse_bing(self):
        import base64
        target = "https://example.org/a?b=1"
        enc = "a1" + base64.urlsafe_b64encode(target.encode()).decode().rstrip("=")
        page = ('<ol><li class="b_algo" data-id><div class="b_tpcn"><a href="x">site</a></div><h2><a target="_blank" '
                f'href="https://www.bing.com/ck/a?!&amp;&amp;p=abc&amp;u={enc}&amp;ntb=1"><strong>Ex</strong>ample &amp; co</a></h2>'
                '<div class="b_caption"><p class="b_lineclamp2">Snippet <b>text</b><a class="b_algoReadMore">詳細を表示</a></p></div></li>'
                '<li class="b_algo"><h2><a href="javascript:alert(1)">bad</a></h2></li></ol>')
        self.assertEqual(web_fetch.parse_bing(page), [{"title": "Example & co", "url": target, "snippet": "Snippet text"}])

    def test_empty_query(self):
        with self.assertRaises(ValueError):
            web_fetch.search("  ")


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
