"""Approvals and the vault answer to a screen, not to any program that copies a browser's headers."""
from sandbox_skip import outside_sandbox  # noqa: E402  (tests/sandbox_skip.py)
import os
from pathlib import Path
import subprocess
import sys
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from unittest.mock import patch
from urllib.request import urlopen

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import screen_caller  # noqa: E402

CHROME = "/Applications/Google Chrome.app/Contents/Frameworks/X/Google Chrome Helper"
WEBKIT = "/System/Library/Frameworks/WebKit.framework/XPCServices/com.apple.WebKit.Networking"


class Rules(unittest.TestCase):
    def screen(self, programs, starter=1):
        """programs: the caller first, then its ancestors. 10 is the server."""
        chain = list(programs)
        with patch.object(screen_caller, "parents", return_value=chain), \
             patch.object(screen_caller, "executable", side_effect=lambda p: programs[p]):
            return screen_caller.is_screen(chain[0], 10, starter)

    def test_screens(self):
        self.assertTrue(screen_caller.is_screen(10, 10, 1))   # forwarded from a paired phone
        self.assertTrue(self.screen({50: CHROME, 40: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"}))
        self.assertTrue(self.screen({50: WEBKIT}))
        self.assertTrue(self.screen({50: "/tmp/chrome-headless-shell", 7: "/opt/homebrew/bin/node"}, starter=7))

    def test_other_programs(self):
        self.assertFalse(self.screen({50: "/usr/bin/curl", 40: "/bin/zsh", 30: "/x/codex", 10: "/x/python3"}))
        self.assertFalse(self.screen({50: CHROME, 40: "/x/claude", 10: "/x/python3"}))
        self.assertFalse(self.screen({50: CHROME, 30: "/Applications/ChatGPT.app/Contents/Resources/codex"}))
        self.assertFalse(self.screen({50: "/usr/bin/curl"}))   # cut off from its chat
        self.assertFalse(self.screen({50: "/Applications/ChatGPT.app/Contents/Resources/node"}))
        self.assertFalse(self.screen({50: "/Users/me/ws/Fake.app/Contents/MacOS/Fake"}))

    def test_a_query_does_not_avoid_the_check(self):
        self.assertTrue(screen_caller.guarded("/api/extensions/review?x=1"))
        self.assertFalse(screen_caller.guarded("/api/memo"))


@unittest.skipUnless(sys.platform == "darwin", "the caller is identified on macOS")
class RealConnections(unittest.TestCase):
    @outside_sandbox
    def test_ancestors_and_program_of_a_real_process(self):
        child = subprocess.Popen(["/bin/sleep", "20"])
        self.addCleanup(child.wait)
        self.addCleanup(child.kill)
        self.assertEqual(screen_caller.parents(child.pid)[:2], [child.pid, os.getpid()])
        self.assertEqual(screen_caller.executable(child.pid), "/bin/sleep")
        self.assertFalse(screen_caller.is_screen(child.pid, os.getpid(), 1))

    @outside_sandbox
    def test_only_this_process_passes(self):
        class Handler(BaseHTTPRequestHandler):
            def do_GET(self):
                ok = screen_caller.allowed(self.client_address[1], self.server.server_address[1])
                self.send_response(200); self.end_headers(); self.wfile.write(b"screen" if ok else b"refused")

            def log_message(self, *_):
                pass
        server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        url = f"http://127.0.0.1:{server.server_address[1]}/"
        self.assertEqual(urlopen(url, timeout=10).read(), b"screen")
        self.assertEqual(subprocess.run(["/usr/bin/curl", "-s", url], capture_output=True, timeout=15).stdout, b"refused")
        # A double fork leaves the caller without its parent
        orphan = subprocess.run(["/bin/sh", "-c", f"(sleep 0.3; /usr/bin/curl -s {url}) & "], capture_output=True, timeout=15)
        self.assertEqual(orphan.stdout, b"refused")
        with patch("subprocess.run", side_effect=OSError):
            self.assertFalse(screen_caller.allowed(1, 2))


if __name__ == "__main__":
    unittest.main()
