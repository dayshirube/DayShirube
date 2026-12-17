"""Notifications to the DayShirube mobile app (tools/apppush.py): only ciphertext leaves the PC,
through DayShirube Cloud, and only the phone's key opens it."""
from pathlib import Path
import base64
import json
import secrets
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))

import apppush
import chacha20poly1305
import webpush

TOKEN = "ab" * 32
KEY = secrets.token_bytes(32)
REG = {"apns": TOKEN, "env": "sandbox", "key": base64.urlsafe_b64encode(KEY).decode().rstrip("="), "consent": "1"}
CONF = {"url": "https://cloud.example", "token": "pc-key"}


class ChaChaTest(unittest.TestCase):
    def test_rfc8439_vector(self):
        key = bytes(range(0x80, 0xA0))
        nonce = bytes.fromhex("070000004041424344454647")
        aad = bytes.fromhex("50515253c0c1c2c3c4c5c6c7")
        pt = (b"Ladies and Gentlemen of the class of '99: If I could offer you only one tip for the future,"
              b" sunscreen would be it.")
        out = chacha20poly1305.encrypt(key, nonce, pt, aad)
        self.assertEqual(out[:16].hex(), "d31a8d34648e60db7b86afbc53ef7ec2")
        self.assertEqual(out[-16:].hex(), "1ae10b594f09e26a7e902ecbd0600691")
        self.assertEqual(chacha20poly1305.decrypt(key, nonce, out, aad), pt)
        with self.assertRaises(ValueError):
            chacha20poly1305.decrypt(key, nonce, out[:-1] + bytes([out[-1] ^ 1]), aad)


class AppPushTest(unittest.TestCase):
    def setUp(self):
        d = tempfile.TemporaryDirectory()
        self.addCleanup(d.cleanup)
        self.ws = Path(d.name)
        self.posts = []
        self.reply = None

    def post(self, url, body, token=None, timeout=0):
        self.posts.append((url, body, token))
        return self.reply or {"results": [{"status": 200} for _ in body["messages"]]}

    def test_registration_is_validated(self):
        self.assertTrue(webpush.subscribe_app(self.ws, "d1", REG))
        self.assertTrue(webpush.subscribed(self.ws, "d1"))
        for bad in [{**REG, "apns": "xyz"}, {**REG, "env": "test"}, {**REG, "key": "c2hvcnQ"}, {**REG, "key": 5},
                    {**REG, "consent": "0"}, {k: v for k, v in REG.items() if k != "consent"}]:
            self.assertFalse(webpush.subscribe_app(self.ws, "d2", bad), bad)

    def test_phone_ai_alert_is_encrypted_for_requesting_device_only(self):
        webpush.subscribe_app(self.ws, "d1", REG)
        webpush.subscribe_app(self.ws, "d2", dict(REG, apns="cd" * 32))
        conf = dict(CONF, url="https://dev.dayshirube.com")
        notice = "c" * 32
        with patch.object(apppush, "_cloud", return_value=conf), patch("cloud_link._post", self.post):
            for state in ("approval", "done"):
                self.assertEqual(webpush.phone_ai(self.ws, "d1", "pc-ai-one", state, notice=notice), 1)
        self.assertEqual(len(self.posts), 2)
        for (_, body, _), expected in zip(self.posts, ["承認", "完了"]):
            message, = body["messages"]
            self.assertEqual(message["token"], TOKEN)
            self.assertNotIn(expected, json.dumps(body, ensure_ascii=False))
            self.assertNotIn(notice, json.dumps(body))
            plain = json.loads(chacha20poly1305.open_sealed(KEY, base64.urlsafe_b64decode(message["data"])))
            self.assertIn(expected, plain["title"])
            route = "approval" if expected == "承認" else "result"
            self.assertEqual(plain["url"], conf["url"] + "/m.html#pc-" + route + "=" + notice)

    def test_registration_made_before_the_consent_stays_silent(self):
        webpush.subscribe_app(self.ws, "d1", REG)
        f = webpush._dir(self.ws) / "push_subs.json"
        subs = json.loads(f.read_text())
        del subs[0]["consent"]
        f.write_text(json.dumps(subs))
        self.assertFalse(webpush.subscribed(self.ws, "d1"))
        with patch.object(apppush, "_cloud", return_value=CONF):
            self.assertEqual(webpush._deliver(self.ws, {"tag": "t", "title": "a", "body": "b", "url": "m.html"}, app_send=self.post), 0)
        self.assertEqual(self.posts, [])

    def test_sends_only_ciphertext_through_cloud(self):
        webpush.subscribe_app(self.ws, "d1", REG)
        msg = {"tag": "focus:end", "title": "集中おわり", "body": "休憩しましょう", "url": "m.html"}
        with patch.object(apppush, "_cloud", return_value=CONF):
            self.assertEqual(webpush._deliver(self.ws, msg, app_send=self.post), 1)
        url, body, token = self.posts[0]
        self.assertEqual((url, token), ("https://cloud.example/push/send", "pc-key"))
        m = body["messages"][0]
        self.assertEqual((m["token"], m["env"], m["tag"]), (TOKEN, "sandbox", "focus:end"))
        self.assertNotIn("集中", json.dumps(body, ensure_ascii=False))
        plain = json.loads(chacha20poly1305.open_sealed(KEY, base64.urlsafe_b64decode(m["data"])))
        self.assertEqual(plain, msg)
        self.assertEqual(webpush.pending(self.ws, "d1"), [], "the app does not use the Web Push inbox")

    def test_nothing_is_sent_without_cloud_and_gone_tokens_are_forgotten(self):
        webpush.subscribe_app(self.ws, "d1", REG)
        msg = {"tag": "t", "title": "a", "body": "b", "url": "m.html"}
        with patch.object(apppush, "_cloud", return_value=None):
            self.assertEqual(webpush._deliver(self.ws, msg, app_send=self.post), 0)
        self.assertEqual(self.posts, [])
        self.reply = {"results": [{"status": 410, "gone": True}]}
        with patch.object(apppush, "_cloud", return_value=CONF):
            self.assertEqual(webpush._deliver(self.ws, msg, app_send=self.post), 0)
        self.assertFalse(webpush.subscribed(self.ws, "d1"))


if __name__ == "__main__":
    unittest.main()
