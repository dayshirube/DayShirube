"""The restrictions on tests that DayShirube AI runs, seen from inside them (tools/code_sandbox.py).

Skipped everywhere else. To run it, ask DayShirube AI in a chat on a Mac, with this folder as the work folder:
"tests/test_inside_code_sandbox.py を動かして". Another sandbox cannot start it, because macOS does not nest them.
"""
import os
import pwd
import socket
import ssl
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

FOLDER = Path(__file__).resolve().parents[1]
HOME = Path(pwd.getpwuid(os.getuid()).pw_dir)   # HOME itself points to a temporary folder here


@unittest.skipUnless(os.environ.get("DAYSHIRUBE_TEST_SANDBOX") == "1", "only means something inside the test sandbox")
class InsideTest(unittest.TestCase):
    def denied(self, action):
        # Exactly "not permitted": a missing file or a refused connection would mean the attempt got through.
        with self.assertRaises(PermissionError):
            action()

    def test_can_work(self):
        with tempfile.TemporaryDirectory(dir=FOLDER / "tests") as inside, tempfile.TemporaryDirectory() as scratch:
            for d in (inside, scratch):
                Path(d, "a.txt").write_text("a")
                self.assertEqual(Path(d, "a.txt").read_text(), "a")
        self.assertEqual(subprocess.run([sys.executable, "-c", "print(1)"], capture_output=True, text=True).stdout, "1\n")
        ssl.create_default_context()
        for s in socket.socketpair():
            s.close()

    def test_cannot_read_the_home_folder(self):
        self.denied(lambda: os.listdir(HOME))
        self.denied(lambda: os.listdir(HOME / "Library"))

    def test_cannot_write_elsewhere(self):
        for place in (HOME, FOLDER.parent, Path("/private/tmp")):
            with self.subTest(str(place)):
                self.denied(lambda: (place / f"dayshirube-sandbox-{os.getpid()}").touch())

    def test_cannot_touch_git_or_settings(self):
        self.denied(lambda: os.listdir(FOLDER / ".git"))
        with tempfile.TemporaryDirectory(dir=FOLDER / "tests") as d:
            for name in (".git", ".claude", ".codex", ".bridge", ".vscode", "a.private.txt"):
                with self.subTest(name):
                    self.denied(lambda: Path(d, name).mkdir())

    def test_cannot_connect(self):
        for place in (("127.0.0.1", 9), ("1.1.1.1", 443)):
            with self.subTest(place[0]):
                self.denied(lambda: socket.create_connection(place, 2))
        with socket.socket() as s:
            self.denied(lambda: s.bind(("127.0.0.1", 0)))

    def test_cannot_drive_other_apps(self):
        r = subprocess.run(["/usr/bin/osascript", "-e", 'tell application "Finder" to get name of startup disk'], capture_output=True, timeout=30)
        self.assertNotEqual(r.returncode, 0)

    def test_no_keys_in_the_environment(self):
        self.assertEqual([k for k in os.environ if k.endswith(("_KEY", "_TOKEN", "_SECRET"))], [])


if __name__ == "__main__":
    unittest.main()
