"""The code of a customization runs only after the person approved exactly that code."""
from pathlib import Path
import json
import time
import sys
import tempfile
import unittest
from unittest.mock import patch

CORE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(CORE / "tools"))
import extension_approval  # noqa: E402
import extensions  # noqa: E402
import protected_files  # noqa: E402


class ApprovalTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name).resolve()
        home = patch.object(Path, "home", return_value=root / "home")
        home.start()
        self.addCleanup(home.stop)
        self.ws = root / "ws"
        self.put("probe", {"extension.yaml": "id: probe\nname: Probe\nscripts: [main.js]\nstyles: [style.css]\n", "main.js": "1;",
                           "style.css": "a{}", "api.py": "def handle(req, ctx):\n    return {'v': 1}\n", "state.json": "{}"})

    def put(self, ext_id, files):
        d = self.ws / "extensions" / ext_id
        d.mkdir(parents=True, exist_ok=True)
        for name, text in files.items():
            (d / name).write_text(text, encoding="utf-8")

    def items(self):
        return extensions.list_extensions(self.ws)

    def call(self):
        return extensions.call_api(self.ws, "probe", "GET", "", {}, None, None)

    def allow(self):
        items = self.items()
        extension_approval.approve(self.ws, items, {x["id"]: x["digest"] for x in items if x["pending"]})

    def test_the_review_shows_what_the_approved_code_was(self):
        self.allow()
        self.put("probe", {"main.js": "2;"})
        shown = {f["name"]: f for f in extension_approval.review(self.ws, self.items())[0]["files"]}
        self.assertEqual((shown["main.js"]["state"], shown["main.js"]["before"], shown["main.js"]["text"]), ("changed", "1;", "2;"))
        self.assertIsNone(shown["api.py"]["before"])
        kept = extension_approval.record_file(self.ws).with_suffix("")
        old = {p.name for p in kept.iterdir()}
        for p in kept.iterdir():   # a kept text that was altered is not shown as the approved one
            p.write_text("altered")
        shown = {f["name"]: f for f in extension_approval.review(self.ws, self.items())[0]["files"]}
        self.assertIsNone(shown["main.js"]["before"])
        self.allow()
        self.assertEqual(len({p.name for p in kept.iterdir()} - old), 1)
        self.assertEqual(len(list(kept.iterdir())), 2)   # texts no longer approved are removed

    def test_text_is_kept_for_code_approved_before_it_was(self):
        self.allow()
        kept = extension_approval.record_file(self.ws).with_suffix("")
        for p in kept.iterdir():
            p.unlink()
        self.items()
        self.put("probe", {"main.js": "2;"})
        shown = {f["name"]: f for f in extension_approval.review(self.ws, self.items())[0]["files"]}
        self.assertEqual(shown["main.js"]["before"], "1;")

    def test_code_waits_for_approval_and_again_after_a_change(self):
        with self.assertRaises(PermissionError):
            self.call()
        with self.assertRaises(PermissionError):
            extensions.static_file(self.ws, "probe", "main.js")
        self.assertEqual(extensions.static_file(self.ws, "probe", "style.css")[0], b"a{}")
        self.allow()
        self.assertEqual(self.call(), {"v": 1})
        self.assertEqual(extensions.static_file(self.ws, "probe", "main.js")[0], b"1;")
        self.put("probe", {"style.css": "b{}", "state.json": "[1]"})   # looks and data
        self.assertEqual(self.call(), {"v": 1})
        self.put("probe", {"helper.py": "x = 1\n"})   # api.py could import it
        with self.assertRaises(PermissionError):
            self.call()
        shown = extension_approval.review(self.ws, self.items())[0]
        self.assertEqual({f["name"]: f["state"] for f in shown["files"]}, {"api.py": "same", "helper.py": "new", "main.js": "same"})

    def test_approval_is_for_the_code_that_was_shown(self):
        seen = self.items()[0]["digest"]
        self.put("probe", {"api.py": "def handle(req, ctx):\n    return {'v': 2}\n"})
        with self.assertRaises(ValueError):
            extension_approval.approve(self.ws, self.items(), {"probe": seen})
        self.assertTrue(self.items()[0]["pending"])

    def test_tests_are_left_out_unless_code_names_them(self):
        self.allow()
        self.put("probe", {"test_sync.py": "x = 1\n"})
        self.assertEqual(self.call(), {"v": 1})
        self.put("probe", {"api.py": "import test_sync\ndef handle(req, ctx):\n    return {'v': 3}\n"})
        files = {f["name"] for f in extension_approval.review(self.ws, self.items())[0]["files"]}
        self.assertEqual(files, {"api.py", "main.js", "test_sync.py"})

    def test_an_hour_without_asking_ends_by_itself_or_by_hand(self):
        other = {"extension.yaml": "id: other\nname: Other\nscripts: [main.js]\n", "main.js": "1;"}
        self.put("other", other)
        items = self.items()
        extension_approval.approve(self.ws, items, {x["id"]: x["digest"] for x in items}, ["probe"])
        self.put("probe", {"api.py": "def handle(req, ctx):\n    return {'version': 2}\n"})
        self.put("other", {"main.js": "2;"})
        self.assertEqual(self.call(), {"version": 2})
        self.assertEqual([x["id"] for x in self.items() if x["pending"]], ["other"])   # only the chosen one
        later = time.time() + extension_approval.OPEN_SECONDS + 1
        with patch.object(extension_approval.time, "time", return_value=later), self.assertRaises(PermissionError):
            self.call()
        with patch.object(extension_approval.time, "time", return_value=time.time() - 60):   # the clock went back
            self.assertTrue(all(x["pending"] for x in self.items()))
        extension_approval.close(self.ws, "probe")
        with self.assertRaises(PermissionError):
            self.call()

    def test_looks_alone_need_no_approval(self):
        self.put("look", {"extension.yaml": "id: look\nname: Look\nstyles: [style.css]\n", "style.css": "a{}"})
        self.assertFalse(next(x for x in self.items() if x["id"] == "look")["pending"])

    def test_links_and_a_broken_record_do_not_run(self):
        self.allow()
        record = extension_approval.record_file(self.ws)
        self.assertFalse(record.is_relative_to(self.ws))
        record.write_text("broken", encoding="utf-8")
        self.assertTrue(self.items()[0]["pending"])
        self.allow()
        (self.ws / "extensions/probe/lib.py").symlink_to(self.ws / "outside.py")
        self.assertTrue(self.items()[0]["pending"])
        self.assertTrue(self.items()[0]["error"])


class ProtectedFilesTest(unittest.TestCase):
    def test_adds_to_the_settings_a_chat_already_has(self):
        with tempfile.TemporaryDirectory() as tmp:
            ws = Path(tmp).resolve()
            (ws / "data").mkdir()
            (ws / "data/packs.yaml").write_text("{}\n", encoding="utf-8")
            settings = {"permissions": {"deny": ["Edit(//keep)"]}, "sandbox": {"enabled": True}}
            protected_files.add_claude(settings, ws)
            self.assertIn("Edit(//keep)", settings["permissions"]["deny"])
            self.assertIn(f"Edit(/{(ws / '.bridge/remote').as_posix()}/**)", settings["permissions"]["deny"])
            self.assertIn(f"Edit(/{(ws / 'data/packs.yaml').as_posix()})", settings["permissions"]["ask"])
            self.assertTrue(settings["sandbox"]["enabled"])
            self.assertIn(str(ws / "data/packs.yaml"), settings["sandbox"]["filesystem"]["denyWrite"])
            self.assertEqual(protected_files.codex_access(ws).get(str(ws / "data/packs.yaml")), "read")
            json.dumps(settings)


if __name__ == "__main__":
    unittest.main()
