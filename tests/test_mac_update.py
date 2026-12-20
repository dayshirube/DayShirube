"""配布版の選択、署名が不正な場合の停止、チャット待ちと切り替え失敗時の復旧。"""
import plistlib
import subprocess
import sys
import tempfile
import threading
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import mac_update


class MacUpdateTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.folder = Path(tmp.name)
        self.app = self.folder / mac_update.APP_NAME
        self.core = self.folder / "bridge"
        self.core.mkdir()
        (self.core / "VERSION").write_text("1.7.3")
        self.update = mac_update.Release("v1.8.0", "1.8.0", 4)

    def test_only_new_stable_release_with_expected_asset(self):
        payload = {"tag_name": self.update.tag, "assets": [
            {"name": "DayShirube-1.8.0.dmg", "state": "uploaded", "size": 4,
             "browser_download_url": "https://other.example/update.dmg"},
        ]}
        result = mac_update.release_from_payload(payload, "1.7.3")
        self.assertEqual(result, self.update)
        self.assertEqual(result.url, "https://github.com/dayshirube/DayShirube/releases/download/v1.8.0/DayShirube-1.8.0.dmg")
        self.assertEqual(result.notes, "")
        self.assertEqual(mac_update.release_from_payload({**payload, "body": "New"}, "1.7.3").notes, "New")
        long = mac_update.release_from_payload({**payload, "body": "x" * 99_999}, "1.7.3")
        self.assertEqual(len(long.notes), mac_update.MAX_NOTES)
        self.assertIsNone(mac_update.release_from_payload(payload, "1.8.0"))
        self.assertIsNone(mac_update.release_from_payload({**payload, "prerelease": True}, "1.7.3"))
        self.assertIsNone(mac_update.release_from_payload({**payload, "tag_name": "../v1.8.0"}, "1.7.3"))

    def test_security_fix_is_announced_to_every_older_version(self):
        payload = {"tag_name": "v1.8.0", "assets": [{"name": "DayShirube-1.8.0.dmg", "state": "uploaded", "size": 4}]}

        def found(body, current="1.7.3"):
            return mac_update.release_from_payload({**payload, "body": body}, current)
        fixed = found("New\n\n<!-- dayshirube-security: 1.7.5 -->\n")
        self.assertTrue(fixed.security)            # fixed in between: skipping that version does not hide it
        self.assertEqual(fixed.notes, "New")
        self.assertFalse(found("New\n<!-- dayshirube-security: 1.7.5 -->", "1.7.5").security)
        for body in ("New", None, "<!-- dayshirube-security: ..... -->"):
            self.assertFalse(found(body).security)
        self.assertTrue(found("x" * 99_999 + "<!-- dayshirube-security: 1.8.0 -->").security)
        updater = mac_update.Updater(self.app, self.core, "1.7.3", Mock(), threading.RLock())
        self.assertFalse(updater.status()["security"])
        updater.release = fixed
        self.assertTrue(updater.status()["security"])
        updater.restoring = "1.7.2"
        self.assertFalse(updater.status()["security"])

    def test_app_requirement_is_inline_and_includes_notarization(self):
        with patch.object(mac_update, "run") as runner:
            mac_update.verify_app(self.app, "trusted signature", assess=True)
        expected = f'-R=trusted signature and identifier "{mac_update.BUNDLE_ID}" and notarized'
        self.assertEqual(runner.call_args_list[0].args, (
            "/usr/bin/codesign", "--verify", "--deep", "--strict", expected, self.app,
        ))
        self.assertEqual(runner.call_args_list[1].args, ("/usr/sbin/spctl", "--assess", "--type", "execute", self.app))

    def test_rejected_dmg_never_mounts(self):
        updater = mac_update.Updater(self.app, self.core, "1.7.3", Mock(), threading.RLock())
        updater.release = self.update

        def command(*args, **kwargs):
            if args[0].endswith("/curl"):
                target = args[args.index("--output") + 1]
                self.assertEqual(updater.status()["progress"], 0)
                target.write_bytes(b"te")
                self.assertEqual(updater.status()["progress"], 50)
                with target.open("ab") as f:
                    f.write(b"st")
                self.assertEqual(updater.status()["progress"], 100)
            elif args[0].endswith("/codesign"):
                self.assertIn("-R=trusted signature", args)
                self.assertEqual(updater.status()["phase"], "verifying")
                self.assertIsNone(updater.status()["progress"])
                raise subprocess.CalledProcessError(1, args)
            else:
                self.fail(f"Unexpected command: {args}")

        with patch.object(mac_update, "run", side_effect=command) as runner:
            with self.assertRaises(subprocess.CalledProcessError):
                mac_update.stage_app(self.update, "trusted signature", self.folder, updater._report_download)
        self.assertEqual(runner.call_count, 2)

    def test_waits_for_running_chat_and_preflights_before_switch(self):
        busy = Mock(side_effect=[True, False])
        updater = mac_update.Updater(self.app, self.core, "1.7.3", busy, threading.RLock())
        updater.release = self.update
        updater.phase = "available"
        with patch.object(mac_update.threading, "Thread") as thread:
            with self.assertRaises(ValueError):
                updater.apply("1.9.0")
            thread.assert_not_called()
        signed_app = self.folder / "candidate.app"
        resources = signed_app / "Contents/Resources/bridge"
        resources.mkdir(parents=True)
        (resources / "VERSION").write_text(self.update.version)

        def wait(_):
            self.assertEqual(updater.status()["phase"], "waiting")
            switch.assert_not_called()

        def install(_, app, __, core, python):
            self.assertEqual(app, signed_app)
            self.assertEqual((core / "VERSION").read_text(), self.update.version)
            self.assertEqual(python.name, "python3")
            preflight.assert_called_once()
            self.assertEqual(updater.status()["phase"], "installing")

        with (patch.object(mac_update, "signing_requirement", return_value="trusted signature"),
              patch.object(mac_update, "verify_app"), patch.object(mac_update, "bundle_version", return_value="1.7.3"),
              patch.object(mac_update, "stage_app", return_value=signed_app),
              patch.object(mac_update, "run") as preflight,
              patch.object(mac_update.time, "sleep", side_effect=wait),
              patch.object(mac_update, "switch_and_restart", side_effect=install) as switch):
            updater.before_switch = Mock(side_effect=OSError("disk full"))   # a failed copy of edited files must not stop the update
            with self.assertLogs(mac_update.LOG, "ERROR"):
                updater._stage_and_switch(self.update)
        updater.before_switch.assert_called_once()
        switch.assert_called_once()

    def test_update_requires_official_app_core_and_bundle_version(self):
        with patch.object(mac_update.sys, "platform", "darwin"):
            self.assertIsNone(mac_update.Updater.for_server(self.core, Mock(), threading.RLock()))
        info_dir = self.app / "Contents"
        info_dir.mkdir(parents=True)
        (info_dir / "Info.plist").write_bytes(plistlib.dumps({
            "CFBundleIdentifier": mac_update.BUNDLE_ID, "CFBundleShortVersionString": "1.7.3",
        }))
        self.assertEqual(mac_update.bundle_version(self.app), "1.7.3")

    @unittest.skipUnless(sys.platform == "darwin", "macOS filesystem exchange")
    def test_failed_restart_restores_app_and_core(self):
        self.app.mkdir()
        (self.app / "old").touch()
        new_app = self.folder / "new.app"
        new_app.mkdir()
        new_core = self.folder / "new-bridge"
        new_core.mkdir()
        (new_core / "VERSION").write_text(self.update.version)
        with patch.object(mac_update.os, "execve", side_effect=OSError("could not restart")):
            with self.assertRaisesRegex(OSError, "could not restart"):
                mac_update.switch_and_restart(self.app, new_app, self.core, new_core, self.app / "python3")
        self.assertTrue((self.app / "old").exists())
        self.assertEqual((self.core / "VERSION").read_text(), "1.7.3")
        self.assertEqual((new_core / "VERSION").read_text(), self.update.version)
