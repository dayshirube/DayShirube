"""Registering a phone by approving it on the PC (tools/remote_approve.py) instead of typing a code."""
from sandbox_skip import outside_sandbox  # noqa: E402  (tests/sandbox_skip.py)
import http.client
from http.server import ThreadingHTTPServer
from pathlib import Path
import sys
import tempfile
import threading
import time
import unittest
from unittest.mock import patch
from urllib.parse import urlencode

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import relay_link  # noqa: E402
import remote  # noqa: E402
import remote_approve  # noqa: E402

IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) DayShirubeApp/ios"


class ApprovalRules(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.ws = Path(self.tmp.name)
        (self.ws / "data").mkdir()

    def tearDown(self):
        self.tmp.cleanup()

    def devices(self):
        return remote._load(remote._dir(self.ws) / "devices.json", [])

    def test_nothing_is_accepted_until_the_pc_opens_the_window(self):
        with self.assertRaisesRegex(ValueError, "closed"):
            remote_approve.request(self.ws, "iPhone")
        self.assertIsNone(remote_approve.status(self.ws))

    def test_allowed_request_gets_a_device_key_once_and_closes_the_window(self):
        remote_approve.open_window(self.ws, "dev-setup")
        code = remote.new_code(self.ws, device_id="dev-setup")
        secret, number = remote_approve.request(self.ws, "iPhone")
        self.assertTrue(10 <= number <= 99)
        [shown] = remote_approve.status(self.ws)["requests"]
        self.assertEqual((shown["name"], shown["number"]), ("iPhone", number))
        self.assertNotIn("hash", shown)
        self.assertEqual(remote_approve.collect(self.ws, secret), ("pending", number, None))
        self.assertTrue(remote_approve.decide(self.ws, shown["id"], True))
        state, _, token = remote_approve.collect(self.ws, secret)
        self.assertEqual(state, "approved")
        self.assertEqual(remote.device_of(self.ws, token)["id"], "dev-setup")   # the wizard sees its own device
        self.assertEqual(self.devices()[0]["how"], "approval")
        self.assertNotIn(token, (remote._dir(self.ws) / "devices.json").read_text())
        # One registration: the secret, the window and the code made with it are all used up.
        self.assertEqual(remote_approve.collect(self.ws, secret)[0], "gone")
        self.assertIsNone(remote_approve.status(self.ws))
        with self.assertRaises(ValueError):
            remote.pair(self.ws, code, "other")

    def test_denied_wrong_secret_and_expired_requests_get_nothing(self):
        remote_approve.open_window(self.ws)
        secret, _ = remote_approve.request(self.ws, "iPhone")
        rid = remote_approve.status(self.ws)["requests"][0]["id"]
        self.assertEqual(remote_approve.collect(self.ws, "not-the-secret")[0], "gone")
        self.assertEqual(remote_approve.collect(self.ws, "")[0], "gone")
        self.assertTrue(remote_approve.decide(self.ws, rid, False))
        self.assertFalse(remote_approve.decide(self.ws, rid, True))   # decided already
        self.assertEqual(remote_approve.collect(self.ws, secret)[0], "denied")
        self.assertEqual(self.devices(), [])
        late, _ = remote_approve.request(self.ws, "iPhone")
        remote_approve.decide(self.ws, remote_approve.status(self.ws)["requests"][0]["id"], True)
        with patch.object(remote_approve.time, "time", return_value=time.time() + remote_approve.WINDOW_TTL + 1):
            self.assertEqual(remote_approve.collect(self.ws, late)[0], "gone")
        self.assertEqual(self.devices(), [])

    def test_open_requests_are_capped_and_numbers_differ(self):
        remote_approve.open_window(self.ws)
        numbers = {remote_approve.request(self.ws, "x")[1] for _ in range(remote_approve.MAX_PENDING)}
        self.assertEqual(len(numbers), remote_approve.MAX_PENDING)
        with self.assertRaisesRegex(ValueError, "busy"):
            remote_approve.request(self.ws, "x")

    def test_registering_by_code_closes_the_window(self):
        remote_approve.open_window(self.ws)
        remote.pair(self.ws, remote.new_code(self.ws), "iPad")
        self.assertIsNone(remote_approve.status(self.ws))

    def test_pc_actions(self):
        j = remote.action(self.ws, {"action": "pair", "setup": True})
        self.assertIsNotNone(j["remote"]["approve"])
        secret, number = remote_approve.request(self.ws, "iPhone")
        rid = remote.status(self.ws)["approve"]["requests"][0]["id"]
        remote.action(self.ws, {"action": "approve", "id": rid})
        self.assertEqual(remote_approve.collect(self.ws, secret)[0], "approved")
        with self.assertRaisesRegex(ValueError, "申請"):
            remote.action(self.ws, {"action": "deny", "id": rid})
        j = remote.action(self.ws, {"action": "pair", "setup": True})
        remote.action(self.ws, {"action": "cancel_setup_pair", "device_id": j["device_id"]})
        self.assertIsNone(remote.status(self.ws)["approve"])


class ApprovalOverHttp(unittest.TestCase):
    """The phone's side through the local gateway: only relayed requests may ask or collect."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.ws = Path(self.tmp.name)
        (self.ws / "data").mkdir()
        self.httpd = ThreadingHTTPServer(("127.0.0.1", 0), remote.make_handler(self.ws, 9))
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()

    def tearDown(self):
        self.httpd.shutdown()
        self.httpd.server_close()
        self.tmp.cleanup()

    def call(self, method, path, relayed=True, body=None, cookie=None, mark=None):
        headers = {"User-Agent": IPHONE, "X-Forwarded-Proto": "https"}
        if relayed:
            headers[relay_link.RELAY_HEADER] = mark or relay_link.RELAY_MARK
        if cookie:
            headers["Cookie"] = cookie
        if body is not None:
            headers["Content-Type"] = "application/x-www-form-urlencoded"
        cn = http.client.HTTPConnection(*self.httpd.server_address, timeout=10)
        try:
            cn.request(method, path, body=body, headers=headers)
            r = cn.getresponse()
            return r.status, r.headers, r.read().decode()
        finally:
            cn.close()

    @outside_sandbox
    def test_app_asks_and_receives_its_key_after_allow(self):
        status, _, page = self.call("GET", "/pair")
        self.assertIn('name="code"', page)   # window closed: the code page, with how to skip it
        self.assertIn('<a href="pair">番号なしで登録</a>', page)
        self.assertEqual(page.count("端末を追加"), 2)   # once in the instructions, once under the form
        remote.action(self.ws, {"action": "pair"})
        _, _, page = self.call("GET", "/pair")
        self.assertIn('action="pair/request"', page)
        self.assertIn('value="iPhone"', page)
        self.assertIn('name="code"', self.call("GET", "/pair?manual=1")[2])
        self.assertIn('name="code"', self.call("GET", "/pair?code=12345678")[2])   # a scanned QR keeps the code
        status, headers, _ = self.call("POST", "/pair/request", body=urlencode({"name": "My iPhone"}))
        self.assertEqual((status, headers["Location"]), (303, "wait"))
        jar = headers["Set-Cookie"].split(";")[0]
        self.assertIn("Path=/pair", headers["Set-Cookie"])
        self.assertIn("HttpOnly", headers["Set-Cookie"])
        number = remote.status(self.ws)["approve"]["requests"][0]["number"]
        _, _, page = self.call("GET", "/pair/wait", cookie=jar)
        self.assertIn(f">{number:02d}<", page)
        self.assertIn('http-equiv="refresh"', page)
        remote.action(self.ws, {"action": "approve", "id": remote.status(self.ws)["approve"]["requests"][0]["id"]})
        self.assertEqual(self.call("GET", "/pair/wait", relayed=False, cookie=jar)[0], 200)   # not through Cloud: nothing
        status, headers, _ = self.call("GET", "/pair/wait", cookie=jar)
        self.assertEqual((status, headers["Location"]), (303, "../pair?done=1"))
        [device] = headers.get_all("Set-Cookie")   # one only: the relay keeps a single header per name
        self.assertTrue(device.startswith(remote.COOKIE + "="))
        self.assertIn("Secure", device)
        _, _, page = self.call("GET", "/pair?done=1", cookie=device.split(";")[0])
        self.assertIn("登録できました", page)
        self.assertEqual(remote._load(remote._dir(self.ws) / "devices.json", [])[0]["name"], "My iPhone")

    @outside_sandbox
    def test_requests_not_through_cloud_are_refused(self):
        remote.action(self.ws, {"action": "pair"})
        for kw in ({"relayed": False}, {"mark": "forged"}):
            with self.subTest(**kw):
                self.assertIn('name="code"', self.call("GET", "/pair", **kw)[2])
                status, headers, _ = self.call("POST", "/pair/request", body="name=x", **kw)
                self.assertEqual(status, 200)
                self.assertNotIn("Set-Cookie", headers)
        self.assertEqual(remote.status(self.ws)["approve"]["requests"], [])

    @outside_sandbox
    def test_relay_overwrites_a_mark_sent_by_the_phone(self):
        link = relay_link.Link(self.httpd.server_address[1])
        remote.action(self.ws, {"action": "pair"})
        status, _, body = link._forward({"method": "GET", "requestTarget": "/pair",
                                         "requestHeaders": {"x-bridge-relay": "forged", "User-Agent": IPHONE}}, b"")
        self.assertEqual(status, 200)
        self.assertIn(b'action="pair/request"', body)


if __name__ == "__main__":
    unittest.main()
