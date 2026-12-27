"""Exercise only synthetic voice data and disposable build processes."""
import io
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import Mock, patch

TOOLS = Path(__file__).resolve().parents[1] / "tools"
sys.path.insert(0, str(TOOLS))

import qwen_speech
import windows_build
import windows_speech


class WindowsSpeech(unittest.TestCase):
    def request(self, body):
        h = Mock()
        data = json.dumps(body).encode()
        h.headers = {"Content-Length": str(len(data))}
        h.rfile = io.BytesIO(data)
        h._json.side_effect = lambda code, result: (code, result)
        with patch.object(sys, "platform", "win32"):
            result = qwen_speech.handle(h)
        return h, result

    def test_setup_is_explicit_and_voice_is_validated(self):
        with patch.object(windows_speech, "ready", return_value=False), patch.object(windows_speech, "prepare") as setup:
            _, (code, status) = self.request({"action": "status"})
            self.assertEqual((code, status["ready"], status["engine"]), (200, False, "supertonic"))
            self.assertEqual(len(status["voices"]), 10)
            self.assertEqual(self.request({"voice": "../test", "text": "Hi"})[1][0], 400)
            self.assertEqual(self.request({"voice": "F1", "text": "Hi"})[1][0], 503)
            setup.assert_not_called()
            self.request({"action": "prepare"})
            setup.assert_called_once_with()

    def test_selected_voice_and_rate_reach_local_worker(self):
        with patch.object(windows_speech, "ready", return_value=True), patch.object(windows_speech, "stream") as stream:
            request = {"voice": "M2", "text": "Hello", "rate": 1.19}
            h, _ = self.request(request)
            stream.assert_called_once_with(request, h.wfile.write)
            self.assertEqual(self.request({**request, "rate": 5})[1][0], 400)

    def test_rejected_wheel_is_never_extracted(self):
        with tempfile.TemporaryDirectory() as d, patch("urllib.request.urlopen", return_value=io.BytesIO(b"bad")):
            with self.assertRaisesRegex(ValueError, "Invalid voice component"):
                windows_speech._fetch("bad.whl", {"url":"https://example.org/a", "sha256":"0"*64}, Path(d))
            self.assertFalse((Path(d) / "packages").exists())


class WindowsBuild(unittest.TestCase):
    def test_environment_is_local_and_idempotent(self):
        original = {"NODE_OPTIONS": "--no-warnings"}
        env = windows_build.environment(original)
        self.assertEqual(original["NODE_OPTIONS"], "--no-warnings")
        self.assertTrue(env["NODE_OPTIONS"].startswith("--no-warnings --require="))
        self.assertEqual(windows_build.environment(env), env)

    @unittest.skipUnless(os.name == "nt", "Windows priority classes")
    def test_priority_of_a_new_process_under_load(self):
        options = {"env": os.environ.copy()}
        with patch.object(windows_build, "busy", return_value=True):
            windows_build.configure(options)
        script = "import ctypes as c; print(c.windll.kernel32.GetPriorityClass(c.c_void_p(-1)))"
        self.assertEqual(int(subprocess.check_output([sys.executable, "-c", script], **options)),
                         subprocess.BELOW_NORMAL_PRIORITY_CLASS)

    @unittest.skipUnless(os.name == "nt" and shutil.which("node"), "Windows Node named pipes")
    def test_wait_cancel_and_exclusions(self):
        with tempfile.TemporaryDirectory() as tmp:
            script = Path(tmp) / "npm-cli.js"
            script.write_text('console.log(process.env.DAYSHIRUBE_BUILD_SLOT || "free"); if(process.argv.includes("hold"))process.stdin.resume();')
            module = Path(tmp) / "windows_build.cjs"
            shutil.copyfile(TOOLS / module.name, module)
            env = dict(os.environ, NODE_OPTIONS='--require="' + module.as_posix() + '"', DAYSHIRUBE_REPLY_LANGUAGE="en", USERPROFILE=tmp)
            env.pop("DAYSHIRUBE_BUILD_SLOT", None)
            def start(*args):
                return subprocess.Popen(["node", str(script), *args], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                        stderr=subprocess.PIPE, env=env, text=True)
            with start("run", "build", "hold") as first:
                try:
                    self.assertEqual(first.stdout.readline().strip(), str(first.pid))
                    with start("test") as second:
                        try:
                            self.assertIn("waiting", second.stderr.readline())
                            self.assertIsNone(second.poll())
                            for args in [("test", "--watch"), ("run", "test:focused")]:
                                with start(*args) as free:
                                    self.assertEqual(free.communicate(timeout=6)[0].strip(), "free")
                            first.kill()
                            self.assertEqual(second.communicate(timeout=6)[0].strip(), str(second.pid))
                        finally:
                            if second.poll() is None:
                                second.kill()
                finally:
                    if first.poll() is None:
                        first.kill()


if __name__ == "__main__":
    unittest.main()
