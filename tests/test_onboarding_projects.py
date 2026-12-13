"""Exercise project setup in an isolated workspace with real YAML and sync."""
import datetime as dt
from pathlib import Path
import shutil
import sys
import tempfile
import unittest
from unittest.mock import patch

CORE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(CORE / "tools"))
import tasks
import onboarding_edit
import onboarding


class StartProjects(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve()
        self.ws = self.root / "workspace"
        self.data = self.ws / "data"
        shutil.copytree(CORE / "template/workspace/data", self.data)
        patches = patch.multiple(tasks, ROOT=self.ws, DATA=self.data, GEN=self.ws / ".bridge",
                                 PROJECTS=self.data / "projects", _UNDO={}, _PROJECT_CACHE={},
                                 pack_hooks=lambda *args: [], pcsync_on=lambda: False)
        patches.start()
        self.addCleanup(patches.stop)
        self.a, self.b = self.root / "web", self.root / "docs"
        self.a.mkdir()
        self.b.mkdir()
        self.group = dict(name="Website", task="First draft", goal="Publish", due="2027-02-01",
                          deadline="2027-01-30", member="Alex", folders=[str(self.a), str(self.b)])
        self.req = dict(request="request-1", groups=[self.group], place=str(self.b))

    def test_replay_reuse_and_no_future_writes(self):
        tasks.start_projects(self.req)
        tasks.start_projects(self.req)
        tasks.sync(dt.date.today())
        self.assertEqual(tasks.start_state()["place"], str(self.b))
        self.assertEqual(len(tasks.work_folders()), 2)
        project = next(p for p in tasks.load_projects() if p["name"] == "Website")
        self.assertEqual(project["members"], ["Alex"])
        self.assertEqual(str(project["due"]), "2027-02-01")
        self.assertEqual([str(t["due"]) for t in project["tasks"]], ["2027-01-30"])
        tasks.start_projects(dict(request="request-2", groups=[dict(project=project["id"], folders=[str(self.b)])],
                                  place=str(self.b), scaffold=True, sync=True))
        tasks.sync(dt.date.today())
        self.assertEqual(len(tasks.work_folders()), 2)
        self.assertFalse(list(self.a.iterdir()) + list(self.b.iterdir()))

    def test_registered_chat_folder_checks_project_and_path(self):
        tasks.start_projects(self.req)
        with patch.object(tasks, "under_home", return_value=True):
            self.assertEqual(tasks.registered_chat_folder("p1", str(self.b)), self.b)
            with self.assertRaises(ValueError):
                tasks.registered_chat_folder("misc", str(self.b))
            self.b.rmdir()
            with self.assertRaises(ValueError):
                tasks.registered_chat_folder("p1", str(self.b))

    def test_sync_only_and_legacy(self):
        tasks.start_projects({**self.req, "sync": True})
        old = self.root / "legacy"
        old.mkdir()
        tasks.append_folder({"project": "misc", "path": str(old)})
        tasks.sync(dt.date.today())
        for path in (self.a, self.b, old):
            self.assertEqual(list(path.iterdir()), [path / "TASKS.md"])

    def test_scaffold_only_and_separate_projects(self):
        (self.a / "README.md").write_text("Keep me")
        self.group["folders"].pop()
        self.req["groups"].append(dict(name="Docs", folders=[str(self.b)]))
        tasks.start_projects({**self.req, "scaffold": True})
        tasks.sync(dt.date.today())
        self.assertEqual(len(set(f["project"] for f in tasks.work_folders())), 2)
        self.assertEqual((self.a / "README.md").read_text(), "Keep me")
        for path in (self.a, self.b):
            self.assertTrue((path / "AGENTS.md").exists())
            self.assertFalse((path / "TASKS.md").exists())

    def test_failure_rolls_back_and_can_retry(self):
        self.req["scaffold"] = True
        with patch.object(tasks, "start_save_state", side_effect=OSError("full")):
            with self.assertRaisesRegex(ValueError, "full"):
                tasks.start_projects(self.req)
        self.assertFalse(tasks.work_folders())
        self.assertFalse(list(self.a.iterdir()) + list(self.b.iterdir()))
        self.assertFalse(tasks.load_people())
        tasks.start_projects(self.req)
        self.assertEqual(len(tasks.work_folders()), 2)

    def test_invalid_second_folder_does_not_create_anything(self):
        self.group["folders"].append(str(self.root / "missing"))
        with self.assertRaises(ValueError):
            tasks.start_projects(self.req)
        self.assertEqual([p["id"] for p in tasks.load_projects()], ["misc"])
        self.assertFalse(tasks.work_folders())

    def test_existing_misc_only_counts_after_explicit_selection(self):
        ctx = {"projects": [{"id": "misc"}], "profile": tasks.load_profile()}
        for selected in (False, True):
            steps = onboarding.steps({**ctx, "project_selected": selected})
            self.assertEqual(next(s["done"] for s in steps if s["id"] == "projects"), selected)

    def test_hours_and_focus(self):
        onboarding_edit.save_basics(self.data, dict(name="Alex", work_start="09:00", work_end="18:00",
                                                   office_days=["mon", "thu"], focus_time="午後"))
        profile = tasks.load_profile()
        self.assertEqual(profile["preferences"]["focus_time"], "午後")
        self.assertEqual(profile["office_days"], ["mon", "thu"])
        hours = dict(name="Alex", work_start="09:00", work_end="18:00")
        onboarding_edit.save_basics(self.data, {**hours, "no_lunch": True})
        self.assertIsNone(tasks.load_profile()["lunch"])
        onboarding_edit.save_basics(self.data, {**hours, "lunch_start": "13:00", "lunch_end": "14:00"})
        self.assertEqual(tasks.load_profile()["lunch"]["start"], "13:00")
