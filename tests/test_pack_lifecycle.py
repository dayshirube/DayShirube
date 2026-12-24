"""An inactive pack keeps its records without running them."""
import datetime as dt
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import bots
import packs


class Lifecycle(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.ws = Path(tmp.name)
        (self.ws / "data/bots").mkdir(parents=True)
        (self.ws / "AGENTS.md").write_text("# Example")
        packs.initialize_workspace(self.ws)

    def test_invalid_settings_do_not_enable_or_overwrite(self):
        f = self.ws / "data/packs.yaml"
        for text in ["{}", "installed_official: [", "", "[]", "installed_official: all", "paused: [42]"]:
            with self.subTest(text=text):
                f.write_text(text)
                self.assertFalse(packs.enabled_packs(self.ws))
                self.assertIn("learn", packs.hidden_skills(self.ws))
                with self.assertRaises(ValueError):
                    packs.set_enabled(self.ws, "pc", True)
                self.assertEqual(f.read_text(), text)

    def test_every_builtin_off_and_lost_selection(self):
        f = self.ws / "data/packs.yaml"
        for state in ("installed_official: []", "installed_officia: [pc]", None):
            if state is None:
                f.unlink()
            else:
                f.write_text(state)
            self.assertFalse(packs.enabled_packs(self.ws))
            self.assertEqual(packs.bundle(self.ws, "scripts"), "")
            for manifest in (packs.APP / "packs").glob("*/pack.yaml"):
                self.assertFalse(packs.active(self.ws, manifest.parent.name), manifest.parent.name)

    def test_scheduled_bot_follows_parent_and_individual_pause(self):
        path = self.ws / "data/bots/demo.yaml"
        path.write_text('enabled: true\nrole: demo\nwhen: {at: "09:00", days: daily}\n')
        service = bots.Bots(self.ws, claude="stub")
        now = dt.datetime(2026, 12, 24, 9)
        with patch.object(service, "start") as start:
            self.assertEqual(service.tick(now), [])
            packs.set_enabled(self.ws, "pc", True)
            packs.set_paused(self.ws, "bots", True)
            self.assertEqual(service.tick(now), [])
            packs.set_paused(self.ws, "bots", False)
            packs.set_paused(self.ws, "pc", True)
            self.assertEqual(service.tick(now), [])
            packs.uninstall(self.ws, "pc")
            self.assertEqual(service.tick(now), [])
            start.assert_not_called()
            packs.set_enabled(self.ws, "bots", True)
            self.assertEqual(service.tick(now), ["demo"])
            start.assert_called_once()
        self.assertTrue(path.is_file())

    def test_removed_data_hidden_from_ai_and_restored(self):
        from bridge_ai_agent import Box, skills_list, find_skill
        box = Box(self.ws)
        p = self.ws / "data/pack-store/body-make.json"
        p.parent.mkdir()
        p.write_text('{"demo": "sample-record"}')
        with self.assertRaises(PermissionError):
            box.read(str(p))
        self.assertNotIn("sample-record", box.grep("sample-record"))
        packs.set_paused(self.ws, "people", True)
        self.assertNotIn("draft", dict(skills_list(self.ws)))
        self.assertIsNone(find_skill(self.ws, "draft"))
        packs.set_enabled(self.ws, "body-make", True)
        self.assertIn("sample-record", box.read(str(p)))
        packs.uninstall(self.ws, "body-make")
        with self.assertRaises(PermissionError):
            box.read(str(p))
        self.assertTrue(p.exists())

    def test_selective_export_delete_and_stale_confirmation(self):
        from pack_data import manage
        import zipfile
        store = self.ws / "data/pack-store"
        folder = store / "demo/group-entries"
        folder.mkdir(parents=True)
        one, two = store / "demo.json", folder / "first.json"
        other = store / "demo-two.json"
        for f in (one, two, other):
            f.write_text("{}")
        row = manage(self.ws, {"action": "list"})["items"][0]
        self.assertEqual(row["id"], "demo")
        self.assertEqual(row["count"], 2)
        with manage(self.ws, {**row, "action": "export"}) as file, zipfile.ZipFile(file) as z:
            self.assertEqual(set(z.namelist()), {p.relative_to(self.ws).as_posix() for p in (one, two)})
        delete = {**row, "action": "delete", "confirm": "demo"}
        for invalid in ({"confirm": ""}, {"id": "../demo"}, {"version": "old"}):
            with self.assertRaises(ValueError):
                manage(self.ws, {**delete, **invalid})
        two.write_text('{"value": 1}')
        with self.assertRaises(ValueError):
            manage(self.ws, delete)
        self.assertTrue(one.is_file())
        row = manage(self.ws, {"action": "list"})["items"][0]
        self.assertEqual(manage(self.ws, {**delete, **row})["removed"], 2)
        self.assertFalse(one.exists() or two.exists())
        self.assertEqual(other.read_text(), "{}")

    def test_resume_invalidates_delete_even_with_same_records(self):
        from pack_data import manage
        p = self.ws / "data/english.json"
        p.write_text("{}")
        packs.set_enabled(self.ws, "english", True)
        packs.set_paused(self.ws, "english", True)
        row = manage(self.ws, {"action": "list"})["items"][0]
        self.assertEqual(row["state"], "paused")
        packs.set_paused(self.ws, "english", False)
        with self.assertRaises(ValueError):
            manage(self.ws, {**row, "action": "delete", "confirm": row["id"]})
        self.assertTrue(p.exists())

    def test_link_protected_and_active(self):
        from pack_data import manage
        store = self.ws / "data/pack-store"
        store.mkdir()
        (store / "bookkeeping.json").write_text("{}")
        (store / "calendar.json").write_text("{}")
        (store / "linked.json").symlink_to(store / "calendar.json")
        rows = manage(self.ws, {"action": "list"})["items"]
        self.assertEqual(len(rows), 3)
        for row in rows:
            with self.assertRaises(ValueError):
                manage(self.ws, {**row, "action": "delete", "confirm": row["id"]})
            if row["id"] != "calendar":
                with self.assertRaises(ValueError):
                    manage(self.ws, {**row, "action": "export"})
        self.assertTrue((store / "calendar.json").is_file())
