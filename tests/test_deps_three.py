"""Three.js updates retain the local UUID change and reject unknown implementations."""
import io
import sys
import tarfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import deps  # noqa: E402


class ThreeUpdateTest(unittest.TestCase):
    def test_only_uuid_is_patched_on_fetch(self):
        member = "package/build/three.core.js"
        lines = b"".join(f"\tconst d{i} = Math.random() * 0xffffffff | 0;\n".encode() for i in range(4))
        source = b"function generateUUID() {\n" + lines + b"}\nfunction other() {\n" + lines + b"}"
        archive = io.BytesIO()
        with tarfile.open(fileobj=archive, mode="w:gz") as tar:
            entry = tarfile.TarInfo(member)
            entry.size = len(source)
            tar.addfile(entry, io.BytesIO(source))
        spec = {"files": {"three.core.js": member}}
        with patch.object(deps, "_npm_archive", return_value=({}, archive.getvalue())):
            result = deps._fetch_files("three", spec, "test")["three.core.js"]
        uuid, other = result.split(b"function other()")
        self.assertIn(b"crypto.getRandomValues", uuid)
        self.assertNotIn(b"Math.random", uuid)
        self.assertIn(lines, other)

    def test_unrecognized_upstream_requires_review(self):
        with self.assertRaises(RuntimeError):
            deps._three_uuid(b"function generateUUID() {\n}")
