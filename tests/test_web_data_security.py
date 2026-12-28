"""実際の編集サーバーと登録済み端末の入口で、画面データと資料の応答を点検する。"""
from sandbox_skip import outside_sandbox  # noqa: E402  (tests/sandbox_skip.py)
import http.client
import json
import os
from pathlib import Path
import socket
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from functools import partial
from html.parser import HTMLParser
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import quote, urlencode, urljoin, urlsplit

CORE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(CORE / "tools"))
import packs
import remote


class MobilePageAssets(HTMLParser):
    def __init__(self):
        super().__init__()
        self.paths = []

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == "script" and attrs.get("src"):
            self.paths.append(urljoin("/m.html", attrs["src"]))
        elif tag == "link" and attrs.get("href") and "stylesheet" in attrs.get("rel", "").split():
            self.paths.append(urljoin("/m.html", attrs["href"]))


def request(port, path, headers=None, method="GET", body=None):
    client = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
    try:
        client.request(method, path, body=body, headers=headers or {})
        response = client.getresponse()
        return response.status, response.headers, response.read()
    finally:
        client.close()


@outside_sandbox
class WebDataSecurityTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        tmp = tempfile.TemporaryDirectory()
        cls.addClassCleanup(tmp.cleanup)
        with socket.socket() as probe:
            probe.bind(("127.0.0.1", 0))
            cls.pc = probe.getsockname()[1]
        log = open(Path(tmp.name) / "serve.log", "w+")
        cls.addClassCleanup(log.close)
        server = subprocess.Popen([sys.executable, str(CORE / "tests/docs-embed-server.py"), str(cls.pc)],
                                  env={**os.environ, "TMPDIR": tmp.name}, cwd=tmp.name,
                                  stdout=log, stderr=subprocess.STDOUT)
        cls.addClassCleanup(server.wait, 10)
        cls.addClassCleanup(server.terminate)
        deadline = time.monotonic() + 30
        while time.monotonic() < deadline and server.poll() is None:
            try:
                if request(cls.pc, "/data.js")[0] == 200:
                    break
            except OSError:
                pass
            time.sleep(0.1)
        else:
            log.seek(0)
            raise RuntimeError("試験用サーバーを起動できませんでした\n" + log.read()[-1500:])
        config = json.loads(next(Path(tmp.name).glob("bridge-embed-fixture-*/config.json")).read_text())
        cls.workspace = Path(config["workspace"]).resolve()
        cls.documents = Path(config["documents"]).resolve()
        cls.cookies = {}
        for role in ("mobile", "full"):
            token = remote.pair(cls.workspace, remote.new_code(cls.workspace), role)
            cls.cookies[role] = {"Cookie": f"{remote.COOKIE}={token}"}
            if role == "full":
                remote.set_full(cls.workspace, remote.device_of(cls.workspace, token)["id"], True)
        gate = ThreadingHTTPServer(("127.0.0.1", 0), remote.make_handler(cls.workspace, cls.pc))
        cls.gate = gate.server_port
        thread = threading.Thread(target=gate.serve_forever, daemon=True)
        thread.start()
        cls.addClassCleanup(gate.server_close)
        cls.addClassCleanup(thread.join, 10)
        cls.addClassCleanup(gate.shutdown)

    def test_initial_data_and_reload(self):
        for port, auth in [(self.pc, {}), (self.gate, self.cookies["mobile"]), (self.gate, self.cookies["full"])]:
            with self.subTest(port=port):
                status, headers, script = request(port, "/data.js", {**auth, "Sec-Fetch-Site": "same-origin"})
                self.assertEqual(status, 200)
                self.assertTrue(script.startswith(b"export {};"))
                self.assertIn(b"window.TASK_DATA", script)
                self.assertEqual(headers["Cross-Origin-Resource-Policy"], "same-origin")
                self.assertIsNone(headers["Access-Control-Allow-Origin"])
                self.assertEqual(request(port, "/api/data", auth)[0], 403)
                status, headers, body = request(port, "/api/data?refresh=1", {**auth, "X-Focus": "1"})
                self.assertEqual(status, 200)
                self.assertEqual(headers["Cross-Origin-Resource-Policy"], "same-origin")
                self.assertEqual(json.loads(body)["data"]["root"], str(self.workspace))
                for path in ("/data.js", "/api/data"):
                    for site in ("same-site", "cross-site"):
                        self.assertEqual(request(port, path, {**auth, "X-Focus": "1", "Sec-Fetch-Site": site})[0], 403)

    def test_host_and_device_checks(self):
        for path in ("/data.js", "/DATA.js", "/%64ata.js", "/api/data"):
            self.assertEqual(request(self.pc, path, {"Host": "outside.invalid", "X-Focus": "1"})[0], 403)
        for method in ("HEAD", "POST"):
            self.assertEqual(request(self.pc, "/", {"Host": "outside.invalid", "X-Focus": "1"}, method)[0], 403)
        self.assertEqual(request(self.gate, "/api/data", {"X-Focus": "1"})[0], 401)
        self.assertEqual(request(self.pc, "/api/database", {"X-Focus": "1"})[0], 404)

    def test_approval_command_is_local_only(self):
        path = "/api/chat"
        body = json.dumps({"action": "approval-command", "job": "missing", "id": "missing"})
        headers = {"X-Focus": "1", "Content-Type": "application/json"}
        status, _, reply = request(self.pc, path, headers, "POST", body)
        self.assertEqual(status, 400)
        self.assertEqual(json.loads(reply)["error"], "この会話はもう終わっています")
        self.assertEqual(request(self.pc, path, {**headers, "Sec-Fetch-Site": "cross-site"}, "POST", body)[0], 403)
        for auth in self.cookies.values():
            self.assertEqual(request(self.gate, path, {**headers, **auth}, "POST", body)[0], 403)

    def test_other_sites_cannot_put_the_screen_in_a_frame(self):
        for path in ("/", "/index.html", "/m.html"):
            with self.subTest(path=path):
                status, headers, _ = request(self.pc, path)
                self.assertEqual((status, headers["X-Frame-Options"]), (200, "SAMEORIGIN"))
        # A document may hold a frame with another document: it is cut off by its own sandbox instead.
        html = "/doc-file" + quote(str(self.documents / "images/table.html"))
        self.assertIsNone(request(self.pc, html)[1]["X-Frame-Options"])

    def test_protections_are_loosened_on_this_pc_only(self):
        json_headers = {"X-Focus": "1", "Content-Type": "application/json"}
        profile = self.workspace / "data/profile.yaml"

        def save(port, auth, key, value):
            return request(port, "/api/settings", {**json_headers, **auth}, "POST", json.dumps({"pref": key, "value": value}))[0]

        for key, value in (("chat_mode", "auto"), ("outside_guard", False), ("skill_grow_auto_adopt", True)):
            with self.subTest(key=key):
                before = profile.read_bytes()
                for auth in self.cookies.values():
                    self.assertEqual(save(self.gate, auth, key, value), 403)
                self.assertEqual(profile.read_bytes(), before)
                self.assertEqual(save(self.pc, {}, key, value), 200)
                self.assertNotEqual(profile.read_bytes(), before)
                profile.write_bytes(before)
        self.assertEqual(save(self.gate, self.cookies["full"], "notify_sound", False), 200)   # other settings still work from outside

        body = json.dumps({"action": "approve-always", "run": "missing", "index": 0})
        for auth in self.cookies.values():
            self.assertEqual(request(self.gate, "/api/bots", {**json_headers, **auth}, "POST", body)[0], 403)
        self.assertEqual(request(self.pc, "/api/bots", json_headers, "POST", body)[0], 400)   # let through: there is no such proposal

    def test_mobile_task_add_accepts_only_project_and_title(self):
        auth = {**self.cookies["mobile"], "X-Focus": "1", "Content-Type": "application/json"}
        payload = {"action": "add", "project": "misc", "title": "メモからのタスク"}

        def post(body, headers=auth):
            return request(self.gate, "/api/task", headers, "POST", json.dumps(body))

        self.assertEqual(post(payload, {"X-Focus": "1"})[0], 401)
        for extra in ({"due": "2099-12-01"}, {"people": ["田中さん"]}, {"next_action": "確認"},
                      {"priority": "high"}, {"undo": "token"}, {"fields": {}}, {"id": "MISC-1"}):
            with self.subTest(extra=extra):
                self.assertEqual(post({**payload, **extra})[0], 403)
        for invalid in ({"project": ""}, {"project": []}, {"title": " "}, {"title": 1}, {"title": "a" * 201},
                        {"action": "delete"}):
            with self.subTest(invalid=invalid):
                self.assertEqual(post({**payload, **invalid})[0], 403)
        self.assertEqual(post({**payload, "project": "unknown-project"})[0], 400)

        status, _, body = post(payload)
        self.assertEqual(status, 200, body)
        added = json.loads(body)
        self.assertNotIn("undo", added["result"])
        project = next(p for p in added["data"]["projects"] if p["id"] == "misc")
        task, = [t for t in project["tasks"] if t["title"] == payload["title"]]
        self.assertEqual(added["result"]["id"], task["id"])
        self.assertTrue(task["inbox"])
        self.assertEqual(task["status"], "todo")
        self.assertIsNone(task["due"])

    def test_forwarded_document_policies(self):
        svg = "/api/raw?" + urlencode({"path": self.documents / "images/dot.svg", "chat": "1"})
        html = "/doc-file" + quote(str(self.documents / "images/table.html"))
        self.assertEqual(request(self.gate, html, self.cookies["mobile"])[0], 404)
        for role, path in (("mobile", svg), ("full", svg), ("full", html)):
            direct, original, content = request(self.pc, path)
            status, headers, body = request(self.gate, path, self.cookies[role])
            self.assertEqual((direct, status), (200, 200))
            self.assertEqual(body, content)
            self.assertIn("sandbox", original["Content-Security-Policy"])
            for header in ("Content-Security-Policy", "Cross-Origin-Resource-Policy"):
                self.assertEqual(headers[header], original[header])
            if path == svg:
                self.assertEqual(headers["Cross-Origin-Resource-Policy"], "same-origin")

    def test_mobile_pack_assets_and_store(self):
        packs.add(self.workspace, str(CORE / "tests/fixtures/hello-pack"))
        packs.set_enabled(self.workspace, "hello-pack", True, confirm=True)
        key = remote.pair(self.workspace, remote.new_code(self.workspace), "pack test")
        auth = {"Cookie": f"{remote.COOKIE}={key}", "X-Focus": "1", "Content-Type": "application/json"}
        frame = "/pack-frame/hello-pack/index.html"
        self.assertEqual(request(self.gate, frame)[1]["Location"], "pair")
        status, headers, _ = request(self.gate, frame, auth)
        self.assertEqual(status, 303)
        entry = urljoin(frame, headers["Location"])
        status, headers, _ = request(self.gate, entry)
        self.assertEqual(status, 200)
        self.assertIn("sandbox allow-scripts", headers["Content-Security-Policy"])
        self.assertEqual(headers["X-Frame-Options"], "SAMEORIGIN")
        self.assertEqual(request(self.gate, urljoin(entry, "../../pack-sdk.js"))[0], 200)
        self.assertEqual(request(self.gate, urljoin(entry, "../../api/data"))[0], 403)
        self.assertEqual(request(self.gate, urljoin(entry, "../other-pack/index.html"))[0], 403)
        store = "/api/mobile-pack-store"
        data = json.dumps({"id": "hello-pack", "action": "set", "value": {"n": 3}})
        self.assertEqual(request(self.gate, store, method="POST", body=data)[0], 403)
        self.assertEqual(request(self.gate, store, auth, "POST", data)[0], 200)
        self.assertEqual(request(self.gate, "/api/pack-store", auth, "POST", data)[0], 403)
        official = json.dumps({"id": "learning", "action": "get"})
        self.assertEqual(request(self.gate, store, auth, "POST", official)[0], 403)
        remote.revoke(self.workspace, remote.device_of(self.workspace, key)["id"])
        self.assertEqual(request(self.gate, entry)[0], 403)


class MobilePageAssetsTest(unittest.TestCase):
    def start_server(self, handler):
        server = ThreadingHTTPServer(("127.0.0.1", 0), handler)
        self.addCleanup(server.server_close)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        self.addCleanup(thread.join, 10)
        self.addCleanup(server.shutdown)
        return server.server_port

    @outside_sandbox
    def test_registered_mobile_can_load_page_assets(self):
        workspace = Path(self.enterContext(tempfile.TemporaryDirectory()))
        pc = self.start_server(partial(SimpleHTTPRequestHandler, directory=str(CORE / "app")))
        gate = self.start_server(remote.make_handler(workspace, pc))
        token = remote.pair(workspace, remote.new_code(workspace), "mobile")
        auth = {"Cookie": f"{remote.COOKIE}={token}"}
        status, _, page = request(gate, "/m.html", auth)
        self.assertEqual(status, 200)
        assets = MobilePageAssets()
        assets.feed(page.decode("utf-8"))
        approval = "/js/mobile/chat-approve.js"
        self.assertIn(approval, assets.paths)
        for path in assets.paths:
            with self.subTest(path=path):
                status, headers, content = request(gate, path, auth)
                self.assertEqual(status, 200)
                file = CORE / "app" / urlsplit(path).path.lstrip("/")
                self.assertEqual(content, file.read_bytes())
                self.assertTrue(headers.get("ETag"))
        status, headers, _ = request(gate, approval)
        self.assertEqual((status, headers.get("Location")), (303, "pair"))
        self.assertEqual(request(gate, "/js/features/chat-approve.js", auth)[0], 404)


if __name__ == "__main__":
    unittest.main()
