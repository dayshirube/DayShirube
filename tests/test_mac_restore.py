"""Going back to the version before an update: what is kept, the same checks as a download, and no nagging about the version left."""
import json
import os
import plistlib
import subprocess
import sys
import tempfile
import threading
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import mac_update  # noqa: E402


class PreviousVersionTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.apps, self.support = Path(tmp.name) / "Applications", Path(tmp.name) / "Support"
        self.app, self.core = self.apps / mac_update.APP_NAME, self.support / "bridge"
        self.make_app(self.app, "1.8.0")
        self.make_core(self.core, "1.8.0")
        self.kept = self.support / mac_update.PREVIOUS / mac_update.APP_NAME
        self.ran = []

        def run(*args, **_):   # the signature checks and the bundled Python are pretended
            self.ran.append(args)
            if args[0] == "/usr/bin/ditto":
                mac_update.shutil.copytree(args[1], args[2], symlinks=True)
            return Mock()
        for name, value in (("run", run), ("signing_requirement", Mock(return_value="trusted"))):
            patcher = patch.object(mac_update, name, value)
            patcher.start()
            self.addCleanup(patcher.stop)

    def make_core(self, core, version):
        (core / "tools").mkdir(parents=True)
        (core / "VERSION").write_text(version)

    def make_app(self, app, version):
        self.make_core(app / "Contents/Resources/bridge", version)
        (app / "Contents/Info.plist").write_bytes(plistlib.dumps({
            "CFBundleIdentifier": mac_update.BUNDLE_ID, "CFBundleShortVersionString": version}))

    def versions(self):
        return mac_update.bundle_version(self.app), (self.core / "VERSION").read_text()

    def after_switch(self, old):
        """The state a new server finds: the replaced app and core are in the two staging folders."""
        stages = [parent / f"{mac_update.STAGE_PREFIX}x" for parent in (self.apps, self.support)]
        self.make_app(stages[0] / mac_update.APP_NAME, old)
        self.make_core(stages[1] / "bridge", old)
        return stages

    def clean_up(self, stages):
        with patch.dict(os.environ, {mac_update.CLEANUP_ENV: json.dumps([str(s) for s in stages])}):
            mac_update.cleanup_previous(self.app, self.core)

    def updater(self):
        updater = mac_update.Updater(self.app, self.core, "1.8.0", Mock(return_value=False), threading.RLock())
        updater.find_previous()
        return updater

    def test_an_update_keeps_only_the_last_version(self):
        for old in ("1.6.0", "1.7.0"):
            stages = self.after_switch(old)
            self.clean_up(stages)
            self.assertEqual([s.exists() for s in stages], [False, False])
            self.assertEqual(mac_update.previous_app(self.app, self.core), (self.kept, old))
        self.assertEqual(sorted(p.name for p in self.support.iterdir()), ["bridge", "previous"])

    def test_the_version_left_is_not_kept(self):
        self.make_app(self.kept, "1.8.0")
        self.clean_up(self.after_switch("1.9.0"))
        self.assertFalse(self.kept.parent.exists())
        self.assertIsNone(mac_update.previous_app(self.app, self.core))

    def test_settings_go_back_with_the_checks_of_a_download(self):
        self.make_app(self.kept, "1.7.0")
        updater = self.updater()
        self.assertEqual(updater.status()["previous"], "1.7.0")
        with patch.object(mac_update.threading, "Thread") as thread:
            with self.assertRaises(ValueError):
                updater.restore("1.6.0")
            thread.assert_not_called()
            state = updater.restore("1.7.0")
        self.assertEqual((state["version"], state["restoring"], state["phase"]), ("1.7.0", True, "verifying"))
        switched = []
        with patch.object(mac_update, "switch_and_restart", side_effect=lambda app, new, core, new_core, python: switched.append(
                (mac_update.bundle_version(new), (new_core / "VERSION").read_text()))):
            updater._apply(updater._restore_and_switch, "1.7.0")
        self.assertEqual(switched, [("1.7.0", "1.7.0")])
        self.assertTrue(any(args[0] == "/usr/sbin/spctl" for args in self.ran))
        self.assertTrue(any("notarized" in str(args) for args in self.ran))
        # The version left is marked so that the screen does not suggest it; a newer one is suggested
        updater.restoring, updater.release = None, mac_update.Release("v1.8.0", "1.8.0", 4)
        self.assertTrue(updater.status()["skipped"])
        updater.release = mac_update.Release("v1.8.1", "1.8.1", 4)
        self.assertFalse(updater.status()["skipped"])

    def test_a_kept_app_that_fails_the_checks_is_not_used(self):
        self.make_app(self.kept, "1.7.0")
        updater = self.updater()
        updater.restoring = "1.7.0"
        with (patch.object(mac_update, "verify_app", side_effect=[None, subprocess.CalledProcessError(1, "codesign")]),
              patch.object(mac_update, "switch_and_restart") as switch, self.assertLogs(mac_update.LOG, "ERROR")):
            updater._apply(updater._restore_and_switch, "1.7.0")
        switch.assert_not_called()
        self.assertEqual((updater.status()["phase"], updater.status()["version"]), ("error", "1.7.0"))
        self.assertTrue(self.kept.exists())
        self.assertEqual(list(self.apps.iterdir()), [self.app])

    @unittest.skipUnless(sys.platform == "darwin", "macOS filesystem exchange")
    def test_go_back_when_the_new_version_never_started(self):
        stages = self.after_switch("1.7.0")   # cleanup_previous never ran
        self.assertEqual(mac_update.restore_stopped(self.app, self.core), "1.7.0")
        self.assertEqual(self.versions(), ("1.7.0", "1.7.0"))
        self.assertFalse(stages[0].exists())
        self.assertEqual(mac_update.skipped_version(self.core), "1.8.0")
        with self.assertRaises(ValueError):
            mac_update.restore_stopped(self.app, self.core)

    @unittest.skipUnless(sys.platform == "darwin", "macOS filesystem exchange")
    def test_a_failed_second_swap_puts_the_app_back(self):
        self.make_app(self.kept, "1.7.0")
        real, calls = mac_update.swap_paths, []

        def swap(left, right):
            calls.append(left)
            if len(calls) == 2:
                raise OSError("no")
            real(left, right)
        with patch.object(mac_update, "swap_paths", swap), self.assertRaises(OSError):
            mac_update.restore_stopped(self.app, self.core)
        self.assertEqual(self.versions(), ("1.8.0", "1.8.0"))
        self.assertTrue(self.kept.exists())


if __name__ == "__main__":
    unittest.main()
