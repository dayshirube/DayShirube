import hashlib
import io
import sys
import tarfile
import tempfile
import unittest
import urllib.error
import zipfile
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import voice_setup as setup  # noqa: E402

MODEL = b"model" * 500


def item(name, data):
    return (f"https://example.com/{name}", len(data), hashlib.sha256(data).hexdigest())


def windows_zip():
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w") as z:
        for name in ("whisper-cli.exe", "whisper-server.exe", "whisper.dll", "ggml.dll", "ggml-cpu-x64.dll", "SDL2.dll", "wchess.exe"):
            z.writestr("Release/" + name, name)
        z.writestr("Release/../../whisper.dll", "whisper.dll")
    return out.getvalue()


def linux_tar():
    out = io.BytesIO()
    with tarfile.open(fileobj=out, mode="w:gz") as t:
        for name in ("whisper-cli", "whisper-server", "libggml.so.0.1", "LICENSE", "bench"):
            info = tarfile.TarInfo("build/" + name)
            info.size = len(name)
            t.addfile(info, io.BytesIO(name.encode()))
        link = tarfile.TarInfo("build/libggml.so.0")
        link.type, link.linkname = tarfile.SYMTYPE, "libggml.so.0.1"
        t.addfile(link)
    return out.getvalue()


class VoiceSetupTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        self.home = self.root / "whisper"
        self.windows = self.root / "Windows"
        (self.windows / "System32").mkdir(parents=True)
        for name in setup.RUNTIME:
            (self.windows / "System32" / name).touch()
        self.ran = []
        self.exit = 0
        self.zip, self.tar = windows_zip(), linux_tar()
        self.use(setup, "HOME", self.home)
        self.use(setup, "MODEL", item(setup.MODEL_NAME, MODEL))
        self.use(setup, "BUILDS", {("Windows", "x86_64"): item("whisper.zip", self.zip), ("Linux", "x86_64"): item("whisper.tar.gz", self.tar)})
        self.use(setup, "PREP", {"running": False, "step": "", "done": 0, "total": 0, "error": ""})
        self.use(setup.shutil, "which", lambda name: None)
        self.use(setup.platform, "machine", lambda: "AMD64")
        self.use(setup.subprocess, "run", self.run_tool)
        env = patch.dict(setup.os.environ, {"SystemRoot": str(self.windows), "PATH": ""})
        env.start()
        self.addCleanup(env.stop)
        real = Path.is_file   # a developer's Homebrew whisper-cli must not count
        self.use(Path, "is_file", lambda p: False if str(p).startswith(("/opt/homebrew", "/usr/local")) else real(p))
        self.system("Windows")

    def use(self, target, name, value):
        p = patch.object(target, name, value)
        p.start()
        self.addCleanup(p.stop)

    def system(self, name):
        self.use(setup.platform, "system", lambda: name)

    def run_tool(self, cmd, **kw):
        self.ran.append(Path(cmd[0]).name)
        if self.exit is None:
            raise PermissionError("blocked by policy")
        return SimpleNamespace(returncode=self.exit)

    def add(self, data):
        return setup.add_file(io.BytesIO(data).read, len(data))

    def web(self, *blocked):
        files = {setup.MODEL[0]: MODEL, "https://example.com/whisper.zip": self.zip, "https://example.com/whisper.tar.gz": self.tar}
        self.asked = []

        def urlopen(req, timeout):
            self.asked.append(req.full_url)
            if req.full_url in blocked:
                raise urllib.error.URLError("blocked")
            return io.BytesIO(files[req.full_url])
        self.use(setup.urllib.request, "urlopen", urlopen)

    def left(self):
        return sorted(p.name for p in self.home.iterdir())

    def test_windows_downloads_the_program_and_the_model(self):
        self.web()
        self.assertTrue(setup.status()["can_prepare"])
        self.assertFalse(setup.status()["ready"])
        setup._run()
        self.assertEqual(setup.PREP["step"], "done", setup.PREP)
        self.assertTrue(setup.status()["ready"])
        self.assertEqual(sorted(p.name for p in setup.tool_dir().iterdir()),
                         ["ggml-cpu-x64.dll", "ggml.dll", "whisper-cli.exe", "whisper-server.exe", "whisper.dll"])
        self.assertEqual(self.left(), sorted([setup.MODEL_NAME, setup.tool_dir().name]))
        self.assertEqual(setup.status()["runtime_url"], "")

    def test_linux_keeps_the_library_links(self):
        self.system("Linux")
        self.web()
        setup._run()
        self.assertEqual(setup.PREP["step"], "done", setup.PREP)
        self.assertEqual((setup.tool_dir() / "libggml.so.0").read_bytes(), b"libggml.so.0.1")
        self.assertFalse((setup.tool_dir() / "bench").exists())

    def test_files_brought_along_need_no_connection(self):
        self.web(*[x[0] for x in (setup.MODEL, *setup.BUILDS.values())])
        self.assertFalse(self.add(MODEL)["ready"])
        self.assertEqual([f["ready"] for f in setup.status()["files"]], [False, True])
        self.assertTrue(self.add(self.zip)["ready"])
        self.assertEqual(self.asked, [])
        self.assertFalse(setup.PREP["running"])

    def test_other_and_altered_files_are_refused(self):
        with self.assertRaisesRegex(ValueError, "使えません"):
            self.add(b"something else")
        with self.assertRaisesRegex(ValueError, "一致しません"):
            self.add(b"x" * len(MODEL))
        with self.assertRaisesRegex(ValueError, "一致しません"):   # cut off half way
            setup.add_file(io.BytesIO(MODEL[:100]).read, len(MODEL))
        self.assertEqual(self.left(), [])
        self.assertTrue(self.add(MODEL)["model"])   # and the next try works

    def test_a_blocked_connection_points_to_the_files_and_keeps_what_arrived(self):
        self.web(setup.MODEL[0])
        setup._run()
        self.assertEqual(setup.PREP["step"], "error")
        self.assertIn("ファイルからも", setup.PREP["error"])
        self.assertEqual([f["ready"] for f in setup.status()["files"]], [True, False])
        self.assertTrue(self.add(MODEL)["ready"])

    def test_a_program_that_cannot_run_is_not_ready(self):
        for code in (None, 1):
            self.exit = code
            with self.assertRaisesRegex(ValueError, "動かせません"):
                self.add(self.zip)
            self.assertFalse(setup.status()["cli"])
        self.assertEqual(self.left(), [])

    def test_the_missing_windows_runtime_is_told_before_downloading(self):
        (self.windows / "System32" / "vcomp140.dll").unlink()
        self.web()
        self.assertEqual(setup.status()["runtime_url"], setup.RUNTIME_URL)
        setup._run()
        self.assertIn("Visual C++", setup.PREP["error"])
        self.assertEqual((self.asked, self.ran), ([], []))

    def test_a_second_file_waits_for_the_first(self):
        setup.PREP["running"] = True
        with self.assertRaisesRegex(ValueError, "途中"):
            self.add(MODEL)
        self.assertTrue(setup.PREP["running"])

    def test_a_mac_uses_homebrew(self):
        self.system("Darwin")
        self.use(setup, "brew", lambda: None)
        self.assertFalse(setup.status()["can_prepare"])
        self.assertTrue(setup.status()["homebrew"])
        self.assertEqual([f["id"] for f in setup.status()["files"]], ["model"])


if __name__ == "__main__":
    unittest.main()
