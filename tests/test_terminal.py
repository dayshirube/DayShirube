"""右パネルのターミナル（tools/terminal.py）: 外の入口では通さない・疑似端末でシェルが動く・閉じると終わる・
serve が起動し直しても（別のプロセスからでも）同じシェルに届く"""
import base64
import os
import subprocess
from pathlib import Path
import sys
import tempfile
import time
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))

import remote
import terminal


def _pty_ok() -> bool:
    try:
        m, s = os.openpty()
    except (AttributeError, OSError):
        return False
    os.close(m); os.close(s)
    return True


class RemoteDenyTest(unittest.TestCase):
    def test_full_devices_cannot_reach_terminal(self):
        self.assertFalse(remote.full_ok("GET", "/api/terminal"))
        self.assertFalse(remote.full_ok("POST", "/api/terminal"))


@unittest.skipUnless(sys.platform == "win32", "Requires a Windows pseudoconsole")
class WindowsTerminalTest(unittest.TestCase):
    def test_native_powershell_input_resize_and_close(self):
        self.addCleanup(terminal.close_all)
        with tempfile.TemporaryDirectory(prefix="日本語 & ") as folder:
            opened = terminal.handle_post({"action": "open", "cwd": folder, "cols": 90, "rows": 24})
            tid = opened["id"]
            self.assertEqual(Path(opened["cwd"]), Path(folder).resolve())
            session = terminal._get(tid)
            terminal.handle_post({"action": "resize", "id": tid, "cols": 100, "rows": 30})
            terminal.handle_post({"action": "input", "id": tid, "data": (
                "Write-Output ('DAYS-' + (6 * 7)); "
                "Write-Output ('WIDTH-' + [Console]::WindowWidth); "
                "Write-Output (Get-Location).Path\r"
            )})
            output, position, end = bytearray(), 0, time.monotonic() + 15
            while b"WIDTH-100" not in output and time.monotonic() < end:
                row = session.poll(position, 0.5)
                output.extend(base64.b64decode(row["data"]))
                position = row["next"]
            self.assertIn(b"DAYS-42", output)
            self.assertIn(b"WIDTH-100", output)
            terminal.handle_post({"action": "close", "id": tid})
            self.assertTrue(session.console.finished.wait(5))


@unittest.skipUnless(_pty_ok(), "疑似端末を開けない環境")
class TerminalTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.sock = os.path.join(tempfile.gettempdir(), f"dsterm-test-{os.getpid()}.sock")
        os.environ["BRIDGE_TERM_SOCK"] = cls.sock

    @classmethod
    def tearDownClass(cls):
        try:
            terminal._ask({"op": "quit"}, timeout=2)
        except OSError:
            pass
        os.environ.pop("BRIDGE_TERM_SOCK", None)

    def _read_until(self, tid, since, needle, limit=10):
        out, end = b"", time.monotonic() + limit
        while time.monotonic() < end:
            r = terminal.handle_get(tid, since)
            out += base64.b64decode(r["data"]); since = r["next"]
            if needle in out or not r["alive"]:
                break
        return out, since, r

    def test_shell_runs_in_folder_and_closes(self):
        with tempfile.TemporaryDirectory() as d:
            t = terminal.handle_post({"action": "open", "cwd": d, "cols": 90, "rows": 20})
            self.assertEqual(Path(t["cwd"]), Path(d).resolve())
            terminal.handle_post({"action": "input", "id": t["id"], "data": "pwd; stty size; echo ok-$((2*21))\r"})
            out, since, _ = self._read_until(t["id"], 0, b"ok-42")
            self.assertIn(str(Path(d).resolve()).encode(), out)
            self.assertIn(b"20 90", out)
            terminal.handle_post({"action": "close", "id": t["id"]})
            gone, end = False, time.monotonic() + 10   # 終わると一覧から消える（消える前なら alive が False で返る）
            while not gone and time.monotonic() < end:
                try:
                    r = terminal.handle_get(t["id"], since); since = r["next"]
                    gone = not r["alive"]
                except LookupError:
                    gone = True
            self.assertTrue(gone)

    def test_shell_outlives_the_caller(self):
        """serve の起動し直し（別のプロセス）でも、同じシェルに入力して続きを読める"""
        t = terminal.handle_post({"action": "open", "cwd": "/tmp"})
        self.assertNotEqual(terminal._ask({"op": "ping"})["pid"], os.getpid())
        code = ("import sys,base64,time; sys.path.insert(0,'tools'); import terminal as T; i=sys.argv[1]; "
                "T.handle_post({'action':'input','id':i,'data':'echo other-$((6*7))\\r'}); n=0; out=b''; end=time.time()+10\n"
                "while b'other-42' not in out and time.time()<end:\n r=T.handle_get(i,n); out+=base64.b64decode(r['data']); n=r['next']\n"
                "print('found' if b'other-42' in out else 'missing'); print(any(x['id']==i for x in T.handle_post({'action':'list'})['terms']))")
        r = subprocess.run([sys.executable, "-c", code, t["id"]], capture_output=True, text=True, timeout=30,
                           cwd=str(Path(__file__).resolve().parents[1]), env=os.environ)
        self.assertEqual(r.stdout.split(), ["found", "True"], r.stderr)
        terminal.handle_post({"action": "close", "id": t["id"]})

    def test_bad_requests(self):
        with self.assertRaises(LookupError):
            terminal.handle_post({"action": "input", "id": "nope", "data": "x"})
        t = terminal.handle_post({"action": "open", "cwd": "/no/such/folder"})
        self.assertEqual(Path(t["cwd"]), Path.home().resolve())
        with self.assertRaises(ValueError):
            terminal.handle_post({"action": "input", "id": t["id"], "data": 1})
        terminal.handle_post({"action": "close", "id": t["id"]})


if __name__ == "__main__":
    unittest.main()
