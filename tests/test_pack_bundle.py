"""パックをファイル1つで渡す（tools/pack_bundle.py）: 書き出し→取り込みの往復と、危ないファイルを断ること。"""
from pathlib import Path
import io
import json
import sys
import tempfile
import unittest
import zipfile

import yaml

CORE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(CORE / "tools"))
import pack_bundle  # noqa: E402


class PackBundle(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.a, self.b = Path(self.tmp.name) / "a", Path(self.tmp.name) / "b"
        for ws in (self.a, self.b):
            (ws / "data").mkdir(parents=True)
            (ws / "data" / "packs.yaml").write_text("installed_official: []\n", encoding="utf-8")
        d = self.a / "packs" / "hello-friend"
        (d / "docs").mkdir(parents=True)
        (d / "pack.yaml").write_text("id: hello-friend\nname: あいさつ\nversion: 1.2.0\nsource: /Users/someone/secret/hello\n", encoding="utf-8")
        (d / "README.md").write_text("# あいさつ\n", encoding="utf-8")
        (d / "docs" / "shot.svg").write_text("<svg/>", encoding="utf-8")
        (d / ".DS_Store").write_bytes(b"x")
        (d / ".env").write_text("TOKEN=x", encoding="utf-8")

    def tearDown(self):
        self.tmp.cleanup()

    def test_round_trip(self):
        name, data = pack_bundle.export(self.a, "hello-friend")
        self.assertEqual(name, "hello-friend-1.2.0.zip")
        names = zipfile.ZipFile(io.BytesIO(data)).namelist()
        self.assertNotIn("hello-friend/.DS_Store", names)
        self.assertNotIn("hello-friend/.env", names)
        p = pack_bundle.import_bytes(self.b, data)
        self.assertEqual(p["id"], "hello-friend")
        self.assertFalse(p["enabled"])   # 写すだけで入れない
        got = yaml.safe_load((self.b / "packs" / "hello-friend" / "pack.yaml").read_text(encoding="utf-8"))
        self.assertNotIn("source", got)   # 手元の場所は渡さない
        self.assertTrue((self.b / "packs" / "hello-friend" / "docs" / "shot.svg").is_file())
        with self.assertRaises(FileExistsError):
            pack_bundle.import_bytes(self.b, data)

    def _zip(self, files, info=None):
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w") as z:
            z.writestr(pack_bundle.MANIFEST, json.dumps(info or {"format": 1, "id": "evil"}))
            for k, v in files.items():
                z.writestr(k, v)
        return buf.getvalue()

    def test_rejects_paths_outside(self):
        for bad in ("evil/../../x.txt", "other/pack.yaml", "/evil/pack.yaml"):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                pack_bundle.import_bytes(self.b, self._zip({"evil/pack.yaml": "id: evil\n", bad: "x"}))
        self.assertFalse((self.b / "packs" / "evil").exists())

    def test_rejects_tampered(self):
        _, data = pack_bundle.export(self.a, "hello-friend")
        src = zipfile.ZipFile(io.BytesIO(data))
        files = {n: src.read(n) for n in src.namelist() if n != pack_bundle.MANIFEST}
        files["hello-friend/README.md"] = "# 書き換え\n"
        info = json.loads(src.read(pack_bundle.MANIFEST))
        with self.assertRaises(ValueError):
            pack_bundle.import_bytes(self.b, self._zip(files, info))

    def test_rejects_non_pack(self):
        with self.assertRaises(ValueError):
            pack_bundle.import_bytes(self.b, b"not a zip")


if __name__ == "__main__":
    unittest.main()
