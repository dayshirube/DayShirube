"""The Node.js inside the desktop apps (tools/node_runtime.py)."""
from pathlib import Path
import hashlib
import io
import os
import plistlib
import sys
import tarfile
import tempfile
import unittest
from unittest import mock
import zipfile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))
import node_runtime  # noqa: E402

FILES = {"LICENSE": b"license", "README.md": b"x", "node_modules/npm/bin/npm-cli.js": b"cli", "node_modules/npm/docs/a.md": b"x",
         "node_modules/npm/lib/docs/b.js": b"b", "node_modules/corepack/c.js": b"x"}
KEPT = {"LICENSE", "node_modules/npm/bin/npm-cli.js", "node_modules/npm/lib/docs/b.js"}


class NodeRuntime(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.tmp = Path(tmp.name)

    def archive(self, target, data):
        (self.tmp / target).write_bytes(data)
        return mock.patch.multiple(node_runtime, CACHE=self.tmp, ARCHIVES={target: (target, hashlib.sha256(data).hexdigest())})

    def kept(self, folder):
        return {p.relative_to(folder).as_posix() for p in folder.rglob("*") if p.is_file()}

    def test_mac_archive(self):
        data = io.BytesIO()
        with tarfile.open(fileobj=data, mode="w:xz") as tar:
            for name, body in {"bin/node": b"node", **{("lib/" + n if n.startswith("node_modules") else n): b for n, b in FILES.items()}}.items():
                info = tarfile.TarInfo("node-v1/" + name)
                info.size = len(body)
                tar.addfile(info, io.BytesIO(body))
        with self.archive("arm64", data.getvalue()):
            exe = node_runtime.add("arm64", self.tmp / "out")
        self.assertEqual(self.kept(self.tmp / "out"), KEPT | {"node"})
        self.assertTrue(os.access(exe, os.X_OK))

    def test_windows_archive(self):
        data = io.BytesIO()
        with zipfile.ZipFile(data, "w") as z:
            for name, body in {"node.exe": b"node", **FILES}.items():
                z.writestr("node-v1/" + name, body)
        with mock.patch.object(node_runtime, "fetch", lambda target: self.tmp / "node.zip"):
            (self.tmp / "node.zip").write_bytes(data.getvalue())
            node_runtime.add("windows", self.tmp / "out")
        self.assertEqual(self.kept(self.tmp / "out"), KEPT | {"node.exe"})

    def test_changed_download_is_refused(self):
        def download(cmd, check):
            Path(cmd[cmd.index("-o") + 1]).write_bytes(b"changed")
        with self.archive("arm64", b"official"), mock.patch.object(node_runtime.subprocess, "run", download):
            (self.tmp / "arm64").unlink()
            with self.assertRaisesRegex(ValueError, "SHA-256"):
                node_runtime.fetch("arm64")
        self.assertFalse((self.tmp / "arm64").exists())

    def test_found_next_to_the_bundled_python_and_after_the_users_own(self):
        res = self.tmp / "DayShirube.app/Contents/Resources"
        mac, windows = res / "python-arm64/bin/python3", self.tmp / "runtime/python.exe"
        self.assertIsNone(node_runtime.folder(str(mac)))
        for exe in (res / "node-arm64/node", self.tmp / "runtime/node/node.exe"):
            exe.parent.mkdir(parents=True)
            exe.touch()
        self.assertEqual(node_runtime.folder(str(mac)), res / "node-arm64")
        self.assertEqual(node_runtime.folder(str(windows)), self.tmp / "runtime/node")
        path = node_runtime.with_path("/usr/local/bin", str(mac))
        self.assertEqual(path.split(os.pathsep), ["/usr/local/bin", str(res / "node-arm64")])
        self.assertEqual(node_runtime.with_path(path, str(mac)), path)
        self.assertEqual(node_runtime.with_path("/usr/bin", "/usr/bin/python3"), "/usr/bin")

    def test_pins_and_entitlements(self):
        for name, digest in node_runtime.ARCHIVES.values():
            self.assertIn(f"v{node_runtime.VERSION}-", name)
            self.assertRegex(digest, r"^[0-9a-f]{64}$")
        rights = plistlib.loads((ROOT / "tools/mac_desktop/Node.entitlements").read_bytes())
        self.assertIs(rights["com.apple.security.cs.allow-jit"], True)
        self.assertNotIn("com.apple.security.get-task-allow", rights)   # notarization refuses it


if __name__ == "__main__":
    unittest.main()
