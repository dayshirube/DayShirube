"""スマホ入口の本文サイズと受信期限を確認する。"""
from sandbox_skip import outside_sandbox  # noqa: E402  (tests/sandbox_skip.py)
from email.message import Message
import http.client
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import threading
import unittest
from unittest.mock import Mock, patch
from urllib.parse import urlencode

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))

import remote


class BodyReadTest(unittest.TestCase):
    def setUp(self):
        handler = remote.make_handler(Path("."), 0)
        self.request = handler.__new__(handler)
        self.request.headers = Message()
        self.request.rfile = Mock()
        self.request.connection = Mock()
        self.request.connection.gettimeout.return_value = None
        self.request.close_connection = False
        self.request._json = Mock()

    def test_body_length_is_validated_before_reading(self):
        cases = [([""], None, 400), (["-1"], None, 400), (["1, 1"], None, 400),
                 (["１"], None, 400), (["1", "1"], None, 400), (["1"], "chunked", 400),
                 (["9"], None, 413), (["9" * 5000], None, 413)]
        for lengths, encoding, status in cases:
            with self.subTest(lengths=[length[:12] for length in lengths], encoding=encoding):
                headers = self.request.headers = Message()
                for length in lengths:
                    headers["Content-Length"] = length
                if encoding is not None:
                    headers["Transfer-Encoding"] = encoding
                self.request._json.reset_mock()
                self.request.close_connection = False
                self.assertIsNone(self.request._read_post_body(8, 30))
                self.assertEqual(self.request._json.call_args.args[0], status)
                self.assertTrue(self.request.close_connection)
                self.request.rfile.read1.assert_not_called()
                self.request.connection.settimeout.assert_not_called()

    def test_empty_body_and_exact_limit(self):
        self.assertEqual(self.request._read_post_body(8, 30), b"")
        self.request.rfile.read1.assert_not_called()
        self.request.headers["Content-Length"] = "0008"
        self.request.rfile.read1.side_effect = [b"abcd", b"efgh"]
        self.assertEqual(self.request._read_post_body(8, 30), b"abcdefgh")
        self.assertEqual([c.args[0] for c in self.request.rfile.read1.call_args_list], [8, 4])
        self.assertIsNone(self.request.connection.settimeout.call_args.args[0])

    def test_early_eof_is_rejected(self):
        self.request.headers["Content-Length"] = "8"
        self.request.rfile.read1.side_effect = [b"abc", b""]
        self.assertIsNone(self.request._read_post_body(8, 30))
        self.assertEqual(self.request._json.call_args.args[0], 400)
        self.assertTrue(self.request.close_connection)

    def test_deadline_does_not_restart_when_data_arrives(self):
        self.request.headers["Content-Length"] = "8"
        self.request.rfile.read1.return_value = b"abc"
        with patch.object(remote.time, "monotonic", side_effect=[100, 102, 118, 131]):
            self.assertIsNone(self.request._read_post_body(8, 30))
        self.assertEqual([c.args[0] for c in self.request.connection.settimeout.call_args_list], [28, 12, None])
        self.assertEqual(self.request.rfile.read1.call_count, 2)
        self.assertEqual(self.request._json.call_args.args[0], 408)
        self.assertTrue(self.request.close_connection)

    def test_socket_timeout_returns_408(self):
        self.request.headers["Content-Length"] = "8"
        self.request.rfile.read1.side_effect = TimeoutError
        self.assertIsNone(self.request._read_post_body(8, 30))
        self.assertEqual(self.request._json.call_args.args[0], 408)
        self.assertIsNone(self.request.connection.settimeout.call_args.args[0])


class MobilePostTest(unittest.TestCase):
    def start_server(self, handler):
        server = ThreadingHTTPServer(("127.0.0.1", 0), handler)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        self.addCleanup(server.server_close)
        self.addCleanup(thread.join, 5)
        self.addCleanup(server.shutdown)
        return server.server_port

    def test_setup_code_only_matches_one_registration(self):
        ws = Path(self.enterContext(TemporaryDirectory()))
        first = remote.action(ws, {"action": "pair", "setup": True})
        second = remote.action(ws, {"action": "pair", "setup": True})
        remote.action(ws, {"action": "cancel_setup_pair", "device_id": first["device_id"]})
        remote.pair(ws, second["code"], "New phone")
        state = remote.status(ws)
        self.assertIsNone(state["pair_expires"])
        self.assertEqual([d["id"] for d in state["devices"]], [second["device_id"]])
        self.assertFalse(state["devices"][0]["full"])
        pending = remote.action(ws, {"action": "pair", "setup": True})
        remote.action(ws, {"action": "cancel_setup_pair", "device_id": pending["device_id"]})
        with self.assertRaises(ValueError):
            remote.pair(ws, pending["code"], "Canceled")
        plain = remote.action(ws, {"action": "pair"})
        remote.action(ws, {"action": "cancel_setup_pair", "device_id": pending["device_id"]})
        remote.pair(ws, plain["code"], "Settings")
        self.assertEqual(len(remote.status(ws)["devices"]), 2)

    @outside_sandbox
    def test_pair_chat_and_attachment(self):
        class PCHandler(BaseHTTPRequestHandler):
            def do_POST(self):
                data = self.rfile.read(int(self.headers["Content-Length"]))
                response = json.dumps({"path": self.path, "body": data.decode()}).encode()
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(response)

        ws = Path(self.enterContext(TemporaryDirectory()))
        pc = self.start_server(PCHandler)
        port = self.start_server(remote.make_handler(ws, pc))

        def post(path, body, headers):
            connection = http.client.HTTPConnection("127.0.0.1", port, timeout=4)
            try:
                connection.request("POST", path, body, headers)
                response = connection.getresponse()
                return response.status, response.headers, response.read()
            finally:
                connection.close()

        status, response_headers, page = post("/pair", urlencode({"code": remote.new_code(ws), "name": "Test phone"}),
                                             {"Content-Type": "application/x-www-form-urlencoded"})
        self.assertEqual(status, 200)   # the "registered" page, which moves on to the phone screen by itself
        self.assertIn(b'content="2;url=m.html#paired"', page)
        headers = {"Cookie": response_headers["Set-Cookie"].split(";", 1)[0], "X-Focus": "1"}
        chat_headers = {**headers, "Content-Type": "application/json"}
        status, _, response = post("/api/chat", json.dumps({"message": "test message"}), chat_headers)
        self.assertEqual(status, 200)
        self.assertEqual(json.loads(json.loads(response)["body"]), {"message": "test message", "mode": "safe"})
        path = "/api/chat-file?name=test.txt"
        status, _, response = post(path, b"test attachment", {**headers, "Content-Type": "application/octet-stream"})
        self.assertEqual(status, 200)
        self.assertEqual(json.loads(response), {"path": path, "body": "test attachment"})

    @outside_sandbox
    def test_silent_connection_is_closed_before_headers(self):
        import socket
        import time
        port = self.start_server(remote.make_handler(Path("."), 0))
        with patch.object(remote, "HEADER_READ_TIMEOUT", 0.3), patch("sys.stderr"):
            silent = socket.create_connection(("127.0.0.1", port), timeout=5)
            self.addCleanup(silent.close)
            started = time.monotonic()
            self.assertEqual(silent.recv(1), b"")   # 何も送らない相手は、期限で切られる
            self.assertLess(time.monotonic() - started, 3)

            partial = socket.create_connection(("127.0.0.1", port), timeout=5)
            self.addCleanup(partial.close)
            partial.sendall(b"GET /m.html HTTP/1.1\r\nHost: x\r\n")   # ヘッダーの途中で止まる
            self.assertEqual(partial.recv(1), b"")

            # 期限内に送り終えた要求には答え、返事の書き出しには期限を残さない
            ok = socket.create_connection(("127.0.0.1", port), timeout=5)
            self.addCleanup(ok.close)
            ok.sendall(b"GET /nothing HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n")
            self.assertTrue(ok.recv(64).startswith(b"HTTP/1."))
