"""スマホへの通知（tools/webpush.py）と、外からの入口（tools/remote.py）の /api/push/*。
中身の無いプッシュを、許した配信サーバーにだけ、予約の時刻に送る。文面は端末ごとの受け取り箱から渡す。"""
from sandbox_skip import outside_sandbox  # noqa: E402  (tests/sandbox_skip.py)
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import base64
import hashlib
import json
import sys
import tempfile
import threading
import time
import unittest
import urllib.error
import urllib.request
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))

import remote
import webpush

EP = "https://fcm.googleapis.com/fcm/send/abc"
EP2 = "https://web.push.apple.com/QWxs"


def _verify(header: str) -> dict:
    """VAPID の署名を、公開鍵で確かめる（ECDSA の検証を素の計算で）。"""
    t = header.split("t=")[1].split(",")[0]
    k = base64.urlsafe_b64decode(header.split("k=")[1] + "==")
    q = (int.from_bytes(k[1:33], "big"), int.from_bytes(k[33:], "big"))
    head, body, sig = t.split(".")
    sig = base64.urlsafe_b64decode(sig + "==")
    r, s = int.from_bytes(sig[:32], "big"), int.from_bytes(sig[32:], "big")
    z = int.from_bytes(hashlib.sha256(f"{head}.{body}".encode()).digest(), "big")
    w = pow(s, -1, webpush.N)
    pt = webpush._add(webpush._mul(z * w % webpush.N), webpush._mul(r * w % webpush.N, q))
    assert pt[0] % webpush.N == r, "署名が合いません"
    return json.loads(base64.urlsafe_b64decode(body + "=="))


class WebPushTest(unittest.TestCase):
    def setUp(self):
        d = tempfile.TemporaryDirectory()
        self.addCleanup(d.cleanup)
        self.ws = Path(d.name)
        self.sent = []
        pack = self.ws / "packs/focus-timer"
        pack.mkdir(parents=True)
        (pack / "pack.yaml").write_text("id: focus-timer\nname: Timer\n")
        (self.ws / "data").mkdir()
        (self.ws / "data/packs.yaml").write_text("installed_official: []\nenabled: [focus-timer]\n")

    def send(self, code=201):
        def f(endpoint, headers):
            self.sent.append((endpoint, headers))
            return code
        return f

    def test_vapid_signature_and_claims(self):
        claims = _verify(webpush.vapid_header(webpush._key(self.ws), EP2))
        self.assertEqual(claims["aud"], "https://web.push.apple.com")
        self.assertTrue(claims["sub"].startswith("https://"))
        self.assertGreater(claims["exp"], time.time())
        self.assertEqual(webpush.public_key(self.ws), webpush.public_key(self.ws), "鍵は1度作ったら使い続ける")

    def test_only_known_push_services(self):
        for bad in ("http://fcm.googleapis.com/x", "https://evil.example/x", "https://fcm.googleapis.com.evil.example/x",
                    "https://fcm.googleapis.com:8443/x", "https://127.0.0.1/x", None, 3):
            self.assertFalse(webpush.subscribe(self.ws, "d1", bad), bad)
        self.assertTrue(webpush.subscribe(self.ws, "d1", EP))
        self.assertTrue(webpush.subscribed(self.ws, "d1"))

    def test_notice_has_only_an_opaque_fragment_on_the_mobile_screen(self):
        webpush.subscribe(self.ws, "d1", EP)
        with patch.object(webpush, "_http_send", self.send()):
            webpush.phone_ai(self.ws, "d1", "pc-ai-one", "approval", notice="f"*32)
        self.assertEqual(webpush.pending(self.ws, "d1")[0]["url"], "m.html#pc-approval=" + "f"*32)
        self.assertNotIn("f"*32, str(self.sent))

    def test_phone_ai_targets_one_device_and_replaces_stale_approval(self):
        webpush.subscribe(self.ws, "d1", EP)
        webpush.subscribe(self.ws, "d2", EP2)
        with patch.object(webpush, "_http_send", self.send()):
            for state in ("approval", "done"):
                self.assertEqual(webpush.phone_ai(self.ws, "d1", "pc-ai-one", state), 1)
            self.assertEqual(webpush.pending(self.ws, "d2"), [])
            items = webpush.pending(self.ws, "d1")
            self.assertEqual(len(items), 1)
            self.assertIn("完了しました", items[0]["title"])
            webpush.unsubscribe(self.ws, "d1")
            self.assertEqual(webpush.phone_ai(self.ws, "d1", "pc-ai-two", "done"), 0)
        self.assertEqual([endpoint for endpoint, _ in self.sent], [EP, EP])

    def test_disabled_pack_drops_due_notification(self):
        webpush.subscribe(self.ws, "d1", EP)
        now = time.time()
        webpush.schedule(self.ws, "focus-timer:end", (now + 60) * 1000, "Demo")
        (self.ws / "data/packs.yaml").write_text("installed_official: []\nenabled: []\n")
        self.assertEqual(webpush.tick(self.ws, now + 65, self.send()), 0)
        self.assertEqual(webpush.queue(self.ws), [])
        self.assertFalse(self.sent)

    def test_schedule_replace_cancel_and_send_when_due(self):
        webpush.subscribe(self.ws, "d1", EP)
        now = time.time()
        self.assertTrue(webpush.schedule(self.ws, "focus-timer:end", (now + 60) * 1000, "集中の 25 分が終わりました", "ひと息"))
        self.assertTrue(webpush.schedule(self.ws, "focus-timer:end", (now + 120) * 1000, "置き換え"))
        self.assertEqual([x["title"] for x in webpush.queue(self.ws)], ["置き換え"])
        self.assertEqual(webpush.tick(self.ws, now + 100, self.send()), 0)
        self.assertEqual(webpush.tick(self.ws, now + 121, self.send()), 0, "取り消しが追いつくよう少し待つ")
        self.assertEqual(webpush.tick(self.ws, now + 123, self.send()), 1)
        endpoint, headers = self.sent[0]
        self.assertEqual(endpoint, EP)
        self.assertEqual(headers["Content-Length"], "0", "中身は送らない")
        self.assertNotIn("置き換え", json.dumps(headers, ensure_ascii=False))
        _verify(headers["Authorization"])
        self.assertEqual(webpush.queue(self.ws), [])
        self.assertEqual(webpush.pending(self.ws, "d1")[0]["title"], "置き換え")
        self.assertEqual(webpush.pending(self.ws, "d1"), [], "渡したら消す")
        webpush.schedule(self.ws, "focus-timer:end", (now + 60) * 1000, "x")
        webpush.schedule(self.ws, "focus-timer:end", None)
        self.assertEqual(webpush.queue(self.ws), [])

    def test_due_notice_survives_reschedule(self):
        """PC の画面を点けたまま離れていても、画面が次の区切り（休み）を予約し直した拍子に、時刻が来た知らせを消さない。"""
        webpush.subscribe(self.ws, "d1", EP)
        now = time.time()
        webpush.schedule(self.ws, "focus-timer:end", (now - 1) * 1000, "集中が終わりました")
        webpush.schedule(self.ws, "focus-timer:end", (now + 300) * 1000, "休みが終わりました")
        self.assertEqual([x["title"] for x in webpush.queue(self.ws)], ["集中が終わりました", "休みが終わりました"])
        self.assertEqual(webpush.tick(self.ws, now + 5, self.send()), 1)
        self.assertEqual(webpush.pending(self.ws, "d1")[0]["title"], "集中が終わりました")
        self.assertEqual([x["title"] for x in webpush.queue(self.ws)], ["休みが終わりました"])

    def test_rejects_bad_times_and_drops_late(self):
        now = time.time()
        self.assertFalse(webpush.schedule(self.ws, "t", (now - 3600) * 1000))
        self.assertFalse(webpush.schedule(self.ws, "t", (now + 3 * 86400) * 1000))
        self.assertFalse(webpush.schedule(self.ws, "t", "abc"))
        webpush.subscribe(self.ws, "d1", EP)
        webpush.schedule(self.ws, "t", (now + 10) * 1000, "眠っていた")
        self.assertEqual(webpush.tick(self.ws, now + 3600, self.send()), 0, "PC が眠っていて大きく遅れた分は送らない")
        self.assertEqual(self.sent, [])

    def test_gone_subscription_is_removed(self):
        webpush.subscribe(self.ws, "d1", EP)
        self.assertEqual(webpush.test(self.ws, "d1", self.send(410)), 0)
        self.assertFalse(webpush.subscribed(self.ws, "d1"))

    def test_revoked_device_stops_notifications(self):
        webpush.subscribe(self.ws, "d1", EP)
        webpush.subscribe(self.ws, "d2", EP2)
        webpush.drop_devices(self.ws, {"d2"})
        self.assertFalse(webpush.subscribed(self.ws, "d1"))
        self.assertTrue(webpush.subscribed(self.ws, "d2"))


def _serve(handler):
    srv = ThreadingHTTPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv


class RemotePushTest(unittest.TestCase):
    def setUp(self):
        d = tempfile.TemporaryDirectory()
        self.addCleanup(d.cleanup)
        self.ws = Path(d.name)
        app = self.ws / "app"
        app.mkdir()
        (app / "sw.js").write_text("// sw", encoding="utf-8")
        quiet = type("Q", (SimpleHTTPRequestHandler,), {"log_message": lambda *a: None})
        self.app = _serve(partial(quiet, directory=str(app)))
        self.addCleanup(self.app.shutdown)
        self.dev = {"id": "d1"}
        p = patch.object(remote, "device_of", side_effect=lambda ws, token: self.dev if token == "t" else None)
        p.start(); self.addCleanup(p.stop)
        p = patch.object(remote, "touch", lambda *a: None)
        p.start(); self.addCleanup(p.stop)
        handler = remote.make_handler(self.ws, self.app.server_address[1])
        handler.log_message = lambda *a: None
        self.gate = _serve(handler)
        self.addCleanup(self.gate.shutdown)
        self.base = f"http://127.0.0.1:{self.gate.server_address[1]}"

    def req(self, path, body=None, cookie=True, focus=True):
        h = {**({"Cookie": f"{remote.COOKIE}=t"} if cookie else {}), **({"X-Focus": "1"} if focus else {})}
        if body is not None:
            h["Content-Type"] = "application/json"
        r = urllib.request.Request(self.base + path, data=None if body is None else json.dumps(body).encode(), headers=h)
        try:
            with urllib.request.urlopen(r) as res:
                return res.status, res.read()
        except urllib.error.HTTPError as e:
            return e.code, e.read()

    @outside_sandbox
    def test_service_worker_without_device_key(self):
        status, body = self.req("/sw.js", cookie=False, focus=False)
        self.assertEqual((status, body), (200, b"// sw"))

    @outside_sandbox
    def test_push_api_needs_device_and_header(self):
        self.assertEqual(self.req("/api/push/key", cookie=False)[0], 401)
        self.assertEqual(self.req("/api/push/subscribe", {"endpoint": EP}, focus=False)[0], 403)
        self.assertEqual(self.req("/api/push/subscribe", {"endpoint": "https://evil.example/x"})[0], 400)
        self.assertEqual(self.req("/api/push/subscribe", {"endpoint": EP})[0], 200)
        status, body = self.req("/api/push/key")
        self.assertEqual(status, 200)
        self.assertTrue(json.loads(body)["on"])

    @outside_sandbox
    def test_mobile_app_registers_its_token_and_key(self):
        key = base64.b64encode(bytes(32)).decode()
        self.assertEqual(self.req("/api/push/subscribe", {"apns": "zz", "key": key})[0], 400)
        self.assertEqual(self.req("/api/push/subscribe", {"apns": "ab" * 32, "env": "sandbox", "key": key})[0], 400)   # no consent
        self.assertEqual(self.req("/api/push/subscribe", {"apns": "ab" * 32, "env": "sandbox", "key": key, "consent": "1"})[0], 200)
        status, body = self.req("/api/push/key")
        self.assertEqual((status, json.loads(body)["on"], json.loads(body)["cloud"]), (200, True, False))

    @outside_sandbox
    def test_schedule_and_pending(self):
        at = (time.time() + 30) * 1000
        self.assertEqual(self.req("/api/push/schedule", {"tag": "focus-timer:end", "at": at, "title": "終わり", "extra": 1})[0], 400)
        self.assertEqual(self.req("/api/push/schedule", {"tag": "focus-timer:end", "at": at, "title": "終わり"})[0], 200)
        self.assertEqual(webpush.queue(self.ws)[0]["title"], "終わり")
        self.assertEqual(self.req("/api/push/schedule", {"tag": "focus-timer:end", "at": None})[0], 200)
        self.assertEqual(webpush.queue(self.ws), [])
        status, body = self.req("/api/push/pending", focus=False)   # service worker からは X-Focus なしで来る
        self.assertEqual((status, json.loads(body)), (200, {"items": []}))

    @outside_sandbox
    def test_full_device_uses_same_push_api(self):
        self.dev = {"id": "d1", "full": True}
        self.assertEqual(self.req("/api/push/subscribe", {"endpoint": EP})[0], 200)


if __name__ == "__main__":
    unittest.main()
