"""Slides pack: pictures come from the workspace, and the AI's helper runs through tasks.py."""
import json
import os
import re
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

APP = Path(__file__).resolve().parent.parent
PNG = b"\x89PNG\r\n\x1a\nthumb"


def only_inside(folder: Path, raw: str) -> Path:
    if not Path(raw).resolve().is_relative_to(folder):
        raise PermissionError(raw)
    return Path(raw)


def load_server(root: Path):
    """server.py runs inside the tasks.py namespace; give it the few names it uses."""
    hooks = {}
    ns = {"ROOT": root, "APP": APP, "os": os, "sys": sys, "subprocess": subprocess, "json": json, "re": re,
          "doc_safe_any": lambda raw: only_inside(root / "data" / "docs", raw),
          "pack_register": lambda pack_id, **kw: hooks.update(kw, id=pack_id)}
    exec(compile((APP / "packs/slide-deck/server.py").read_text(encoding="utf-8"), "server.py", "exec"), ns)
    return hooks


class SlideDeckTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.ws = Path(temp.name).resolve() / "ws"
        for folder, name, body in ((".bridge/slide-deck/thumbs/d1/r1", "slide-1.png", PNG),
                                   ("data/slide-deck/media/d1", "desk.jpg", b"\xff\xd8photo"),
                                   ("data/slide-deck/media/d1", "desk.json", b"{}"), ("data", "profile.png", b"private")):
            (self.ws / folder).mkdir(parents=True, exist_ok=True)
            (self.ws / folder / name).write_bytes(body)
        self.hooks = load_server(self.ws)
        self.image = lambda path: self.hooks["jpeg"]["/api/pack-image/slide-deck"]({"path": [path]})

    def test_clipboard_images_use_deduplicated_paths_and_reject_bad_data(self):
        import base64
        import hashlib

        save = self.hooks["post"]["/api/slide-deck/clipboard"]
        png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="
        raw = base64.b64decode(png)
        result = save({"png": png, "path": "ignored.png"})
        name = "media/clipboard/" + hashlib.sha256(raw).hexdigest() + ".png"
        self.assertEqual(result, {"image": name})
        self.assertEqual(self.image(name), raw)
        self.assertEqual(save({"png": png}), result)
        self.assertEqual(len(list((self.ws / "data/slide-deck/media/clipboard").iterdir())), 1)
        for bad in (None, "!", base64.b64encode(raw[:-1]).decode(), base64.b64encode(raw + b"extra").decode()):
            with self.assertRaises(ValueError):
                save({"png": bad})

    def test_numbers_are_compared_with_readable_files_only(self):
        docs, store = self.ws / "data/docs", self.ws / "data/pack-store/slide-deck/group-decks"
        for folder in (docs, store):
            folder.mkdir(parents=True)
        (docs / "memo.md").write_text("# Requests\n780件だった", encoding="utf-8")
        (self.ws / "data/outside.md").write_text("780件だった", encoding="utf-8")
        ref = {"text": "780件", "quote": "780件だった"}
        (store / "d9.json").write_text(json.dumps({"deck": {"slides": [
            {"id": "s1", "message": "780件", "refs": [{**ref, "from": "data/docs/memo.md"}, {**ref, "from": "data/outside.md"}]}]}}), encoding="utf-8")
        run = load_server(self.ws)["post"]["/api/slide-deck/proof"]
        rows = run({"key": "d9"})["slides"]["s1"]["refs"]
        self.assertEqual([(r["state"], r.get("line")) for r in rows], [("ok", 2), ("denied", None)])
        self.assertEqual(rows[0]["path"], str(docs / "memo.md"))
        for bad in ("../d9", "", None, 3):
            with self.assertRaises(ValueError):
                run({"key": bad})

    def test_serves_thumbnails_and_photos_from_the_workspace(self):
        self.assertEqual(self.image("thumbs/d1/r1/slide-1.png"), PNG)
        self.assertEqual(self.image("media/d1/desk.jpg"), b"\xff\xd8photo")

    def test_refuses_anything_outside_the_picture_folders(self):
        for path in ("", "media", "media/../../profile.png", "media/d1/../../../profile.png", "data/profile.png",
                     "media/d1/desk.json", "media//desk.jpg", "media/d1\\desk.jpg", "media/C:/desk.jpg", "/etc/hosts"):
            with self.subTest(path=path), self.assertRaises(ValueError):
                self.image(path)

    def test_refuses_a_link_that_leaves_the_folder(self):
        link = self.ws / "data/slide-deck/media/d1/link.png"
        try:
            link.symlink_to(self.ws / "data/profile.png")
        except OSError:
            self.skipTest("symbolic links are not available")
        with self.assertRaises(ValueError):
            self.image("media/d1/link.png")

    def test_helper_reads_and_writes_only_the_workspace(self):
        store = self.ws / "data/pack-store/slide-deck/group-decks"
        store.mkdir(parents=True)
        (store / "d1.json").write_text(json.dumps({"v": 1, "deck": {"id": "d1", "title": "T", "slides": [
            {"id": "s1", "kind": "title", "title": "T", "message": "", "body": {"subtitle": "S"}}]}}), encoding="utf-8")
        before = {p for p in (APP / "packs/slide-deck").rglob("*") if "__pycache__" not in p.parts}
        env = {**os.environ, "BRIDGE_HOME": str(self.ws), "PYTHONUTF8": "1", "PYTHONDONTWRITEBYTECODE": "1"}
        (self.ws / "data/packs.yaml").write_text('{"installed_official": ["slide-deck"], "enabled": [], "catalogs": []}')
        done = subprocess.run([sys.executable, str(APP / "tools/tasks.py"), "slides", "check", "d1"], env=env, cwd=self.ws, capture_output=True, text=True, encoding="utf-8")
        self.assertEqual(done.returncode, 0, done.stdout + done.stderr)
        self.assertEqual(json.loads((store / "d1.json").read_text(encoding="utf-8"))["index"]["count"], 1)
        self.assertEqual(before, {p for p in (APP / "packs/slide-deck").rglob("*") if "__pycache__" not in p.parts})


if __name__ == "__main__":
    unittest.main()
