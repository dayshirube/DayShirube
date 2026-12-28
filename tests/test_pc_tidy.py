"""Check what is left out of the disk suggestions, when the person is told, and the look before deleting."""
import datetime as dt
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import pc_disk
import pc_disk_history
import pc_tidy

GB = 1024 * 1024


class TestPcTidy(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.base = Path(folder.name).resolve()
        self.home = self.base / "home"
        self.home.mkdir()
        for p in (patch("pc_disk.Path.home", return_value=self.home),
                  patch.dict(os.environ, {"HOME": str(self.home), "USERPROFILE": str(self.home), "GIT_CONFIG_GLOBAL": os.devnull})):
            p.start()
            self.addCleanup(p.stop)
        self.told = []
        self.disk = pc_disk.Disk(self.base / "gen", self.base / "ws", self.told.append)

    def save(self, days=8, used=300, free=100, before=290, nodes=None):
        at = (dt.datetime.now().astimezone() - dt.timedelta(days=days)).isoformat()
        self.disk.file.parent.mkdir(exist_ok=True)
        self.disk.file.write_text(json.dumps({
            "at": at, "seconds": 1, "nodes": nodes or {str(self.home): 10 * GB}, "roots": [str(self.home)], "denied": 0, "skipped": [],
            "disk": {"total": 400 * GB, "used": used * GB, "free": free * GB}, "prev": {"at": at, "used": before * GB, "nodes": {}}}))

    def test_repeats_weekly_only_after_the_first_time(self):
        with patch.object(self.disk, "scan") as scan:
            self.disk.tick()
            scan.assert_not_called()          # never measured: macOS may ask for access, so a person starts it
            self.save(days=6)
            self.disk.tick()
            scan.assert_not_called()
            self.save(days=8)
            self.disk.choices.set_auto(False)
            self.disk.tick()
            scan.assert_not_called()
            self.disk.choices.set_auto(True)
            self.disk.tick()
            scan.assert_called_once()

    def test_tells_only_when_it_matters(self):
        for name, figures, reason in (("quiet", {}, None), ("low", {"used": 370, "free": 30}, "low"), ("grew", {"used": 320, "before": 299}, "grew")):
            with self.subTest(name):
                self.told.clear()
                self.disk.running = False
                self.save(**figures)
                with patch.object(self.disk, "scan"):
                    self.disk.tick()
                self.assertEqual([e["reason"] for e in self.told], [reason] if reason else [])

    def test_hourly_check_without_rescan_or_repeated_alerts(self):
        self.save(days=1)
        with patch.object(self.disk, "scan") as scan, patch.object(self.disk, "usage") as usage:
            for free in (50, 49, 45, 51, 49, 55, 49):
                usage.return_value = {"total": 400 * GB, "free": free * GB, "used": (400 - free) * GB}
                self.disk.tick()
            scan.assert_not_called()
            self.assertEqual([e["free"] for e in self.told], [49 * GB, 49 * GB])
            self.assertEqual(self.disk.view()["capacity"]["free"], 49 * GB)
            self.disk.choices.set_auto(False)
            usage.reset_mock()
            self.disk.tick()
            usage.assert_not_called()

    def test_history_retention_and_drive_isolation(self):
        self.save(days=1)
        start = 1700000000
        last = pc_disk_history.DAYS * 24 + 1
        for hour in (0, 1, 2, 2, last):
            with patch("pc_disk_history.time.time", return_value=start + hour * 3600):
                self.disk.history.record({"free": 70 * GB})
        self.assertEqual(self.disk.history.load(start + last * 3600)["samples"],
                         [[start + 7200, 70 * GB], [start + last * 3600, 70 * GB]])
        other = pc_disk.WindowsDisk(self.base / "gen", self.base / "ws")
        self.assertEqual(other.history.load(start + last * 3600)["samples"], [])

    def test_groups_use_only_the_survey(self):
        h = str(self.home)
        self.save(nodes={h: 100 * GB, f"{h}/Movies": 3 * GB,
                         f"{h}/work/packs/sample/films": GB, f"{h}/work/.bridge/engine/models": 10 * GB,
                         "/private/tmp": GB, "/private/tmp/test": GB})
        groups = self.disk.view()["groups"]
        self.assertEqual({k: sum(x["kb"] for x in v) for k, v in groups.items()},
                         {"video": 4 * GB, "models": 10 * GB, "temp": GB})

    def test_model_cache_is_not_a_cleanup_candidate(self):
        h = str(self.home)
        self.save(nodes={h: 10 * GB, f"{h}/.cache": 9 * GB, f"{h}/.cache/huggingface/hub": 8 * GB})
        view = self.disk.view()
        self.assertEqual(view["hot"][0]["care"], "check")
        self.assertEqual(view["remake"], [])

    def test_a_kept_place_returns_after_growing(self):
        vms = str(self.home / "vms")
        self.save(nodes={str(self.home): 40 * GB, vms: 26 * GB})
        self.disk.keep(vms, True)
        row = lambda: self.disk.view(str(self.home))["folder"]["items"][0]["keep"]
        self.assertEqual((row()["own"], row()["grown"]), (True, 0))
        self.save(nodes={str(self.home): 70 * GB, vms: 52 * GB})
        self.assertEqual(row()["grown"], 26 * GB)
        self.disk.keep(vms, False)
        self.assertIsNone(row())
        with self.assertRaises(ValueError):
            self.disk.keep("/etc", True)

    def test_a_folder_holding_only_kept_places_is_kept_too(self):
        vms = str(self.home / "vms")
        keep = {"~/vms/original": {"kb": 25 * GB, "note": "original"}}
        kept = lambda whole, original: pc_tidy.kept(vms, {vms: whole * GB, vms + "/original": original * GB}, keep)
        self.assertEqual(kept(26, 25), {"own": False, "note": "original", "grown": 0})
        self.assertIsNone(kept(51, 25))   # a copy appeared next to it
        self.assertIsNone(kept(41, 40))   # the original itself grew

    def test_small_things_are_added_up_once(self):
        h = str(self.home)
        nodes = {f"{h}/a/node_modules": 300, f"{h}/a/node_modules/x/node_modules": 200, f"{h}/b/node_modules": 400,
                 f"{h}/kept/node_modules": 900, f"{h}/.cache": 50}
        self.assertEqual(pc_tidy.remakeable(nodes, {"~/kept": {}}),
                         [{"kind": "packages", "count": 2, "kb": 700}, {"kind": "cache", "count": 1, "kb": 50}])

    def test_a_broken_file_is_not_replaced(self):
        f = self.disk.choices.file
        f.parent.mkdir(parents=True)
        f.write_text("{oops")
        with self.assertRaises(ValueError):
            self.disk.choices.set_auto(False)
        self.assertEqual(f.read_text(), "{oops")

    def git(self, where, *args):
        subprocess.run(["git", "-c", "user.name=t", "-c", "user.email=t@example.com", "-C", str(where), *args], check=True, capture_output=True)

    def test_check_finds_what_exists_only_here(self):
        main, copy = self.home / "main", self.home / "copy"
        main.mkdir()
        self.git(main, "init", "-b", "main")
        (main / "a.txt").write_text("a")
        self.git(main, "add", ".")
        self.git(main, "commit", "-m", "a")
        self.git(main, "worktree", "add", "--detach", str(copy))
        repo = lambda p: pc_tidy.check(str(p))["git"][0]
        self.assertEqual({k: repo(copy)[k] for k in ("worktree", "uncommitted", "only_here")}, {"worktree": True, "uncommitted": 0, "only_here": 0})
        self.assertEqual(repo(main)["only_here"], 1)        # never pushed anywhere
        (copy / "a.txt").write_text("b")
        self.git(copy, "commit", "-am", "b")
        (copy / "new.txt").write_text("n")
        self.assertEqual({k: repo(copy)[k] for k in ("uncommitted", "only_here")}, {"uncommitted": 1, "only_here": 1})
        empty = self.home / "empty"
        empty.mkdir()
        self.git(empty, "init")
        self.assertIsNone(repo(empty)["only_here"])          # unknown, not zero

    def test_check_names_what_deserves_a_look_without_reading_it(self):
        d = self.home / "d"
        (d / "node_modules").mkdir(parents=True)
        for name in ("app.sqlite", "run.log", "node_modules/inner.sqlite"):
            (d / name).write_text("private-content")
        (self.home / "link").symlink_to(d)
        found = pc_tidy.check(str(d))
        self.assertEqual((found["precious"], found["records"]), (["~/d/app.sqlite"], {"*.log": 1}))
        self.assertNotIn("private-content", json.dumps(found))
        self.assertEqual(pc_tidy.check(str(self.home / "link"))["link_to"], str(d))

    def test_space_shared_with_a_file_elsewhere_does_not_come_back(self):
        (self.home / "d").mkdir()
        (self.home / "d/one").write_bytes(os.urandom(3 << 20))
        os.link(self.home / "d/one", self.home / "outside")
        with patch.object(pc_tidy, "_own_bytes", return_value=lambda p, st: 1024 ** 3):
            self.assertEqual(pc_tidy.check(str(self.home / "d"))["back_gb"], 0)
            os.unlink(self.home / "outside")
            self.assertEqual(pc_tidy.check(str(self.home / "d"))["back_gb"], 1)


if __name__ == "__main__":
    unittest.main()
