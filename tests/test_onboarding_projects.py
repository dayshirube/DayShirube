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
                                 PROJECTS=self.data / "projects", REC_FILE=self.data / "recurring.yaml", _UNDO={}, _PROJECT_CACHE={},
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

    def test_project_links_follow_work_folder_registration(self):
        tasks.start_projects(self.req)
        project = next(p for p in tasks.load_projects() if p["name"] == "Website")
        pid = project["id"]
        saved = [{"title": "Readme", "url": tasks._file_url(self.a / "README.md")},
                 {"title": "Source", "url": tasks._file_url(self.a) + "/"}]
        project["links"] = saved
        library = {"project": pid, "role": "docs", "path": str(self.root / "library")}
        links = tasks.project_links(project, [library, *tasks.load_folders()])
        self.assertEqual([l["title"] for l in links], ["Readme", "Source", "docs"])
        self.assertEqual([l.get("work_folder") for l in links], [None, str(self.a), str(self.b)])
        self.assertNotIn("work_folder", saved[1])
        with patch("launcher_home.IS_MAC", True), patch("subprocess.Popen") as opened:
            tasks.launch_project_link(pid, 1, str(self.b))
            self.assertIn(str(self.b), opened.call_args.args[0])
            tasks.folder_remove(str(self.a))
            with self.assertRaises(ValueError):
                tasks.launch_project_link(pid, 0, str(self.a))
            opened.assert_called_once()
        self.assertEqual(tasks.project_links(project, tasks.load_folders())[:2], saved)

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

    def test_per_folder_entries_and_preview(self):
        (self.a / "README.md").write_text("# Keep this")
        (self.b / "TASKS.md").write_text("# Personal")
        states = tasks.start_folder_files(str(self.a))
        self.assertEqual(set(states), tasks.ENTRY_FILES)
        self.assertEqual(states["README.md"], "existing")
        self.assertEqual(states["TASKS.md"], "sync")
        self.assertEqual(tasks.start_folder_files(str(self.b))["TASKS.md"], "protected")
        self.assertEqual(len(list(self.a.iterdir())), 1)
        self.assertFalse(tasks.work_folders())
        self.group["entries"] = {str(self.a): ["STATUS.yaml", "TASKS.md"], str(self.b): ["README.md"]}
        self.group["task"] = "Review: #2"
        tasks.start_projects(self.req)
        tasks.sync(dt.date.today())
        self.assertEqual((self.a / "README.md").read_text(), "# Keep this")
        self.assertIn("Review: #2", (self.a / "TASKS.md").read_text())
        status = tasks.yaml.safe_load((self.a / "STATUS.yaml").read_text())
        self.assertEqual((status["summary"], status["next"]), ("Publish", "Review: #2"))
        self.assertEqual(set(status), set(tasks.STATUS_KEYS))
        self.assertIn("Publish", (self.b / "README.md").read_text())
        self.assertEqual((self.b / "TASKS.md").read_text(), "# Personal")
        self.assertEqual({f.name for f in self.b.iterdir()}, {"README.md", "TASKS.md"})
        self.assertEqual(tasks.start_folder_files(str(self.a))["TASKS.md"], "syncing")

    def test_late_files_are_not_overwritten(self):
        self.assertEqual(tasks.start_folder_files(str(self.a))["README.md"], "missing")
        (self.a / "README.md").write_text("# Written later")
        (self.a / "TASKS.md").write_text("Handwritten")
        self.group["entries"] = {str(self.a): ["README.md", "TASKS.md"]}
        with self.assertRaisesRegex(ValueError, "TASKS.md"):
            tasks.start_projects(self.req)
        self.assertFalse(tasks.work_folders())
        self.group["entries"][str(self.a)].remove("TASKS.md")
        tasks.start_projects(self.req)
        tasks.sync(dt.date.today())
        self.assertEqual((self.a / "README.md").read_text(), "# Written later")
        self.assertEqual((self.a / "TASKS.md").read_text(), "Handwritten")

    def test_broken_link_is_not_a_creation_target(self):
        target = self.root / "outside"
        try:
            (self.a / "CLAUDE.md").symlink_to(target)
        except OSError:
            self.skipTest("Symlinks are unavailable")
        self.assertEqual(tasks.start_folder_files(str(self.a))["CLAUDE.md"], "blocked")
        self.group["entries"] = {str(self.a): ["CLAUDE.md"]}
        tasks.start_projects(self.req)
        self.assertFalse(target.exists())
        self.assertTrue((self.a / "CLAUDE.md").is_symlink())

    def test_invalid_entries_rejected_before_saving(self):
        for entries in [{str(self.a): ["../oops"]}, {str(self.root): ["README.md"]}, {str(self.b): "README.md"}]:
            self.group["entries"] = entries
            with self.assertRaises(ValueError):
                tasks.start_projects(self.req)
            self.assertFalse(tasks.work_folders())

    def test_registered_folder_opt_in_rolls_back_and_preserves_comments(self):
        tasks.start_projects(self.req)
        path = self.data / "folders.yaml"
        before = path.read_text() + "# Keep this comment\n"
        path.write_text(before)
        group = dict(project="p1", folders=[str(self.a)], entries={str(self.a): ["AGENTS.md", "TASKS.md"]})
        req = dict(request="request-2", groups=[group], place=str(self.a))
        with patch.object(tasks, "start_save_state", side_effect=OSError("full")):
            with self.assertRaisesRegex(ValueError, "full"):
                tasks.start_projects(req)
        self.assertEqual(path.read_text(), before)
        self.assertFalse(list(self.a.iterdir()))
        tasks.start_projects(req)
        tasks.sync(dt.date.today())
        self.assertEqual(path.read_text(), before.replace("sync_tasks: false", "sync_tasks: true", 1))
        self.assertTrue((self.a / "TASKS.md").is_file())
        self.assertFalse(list(self.b.iterdir()))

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
