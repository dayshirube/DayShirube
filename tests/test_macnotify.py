"""macOS の通知と音が1回ずつ送られることを確かめる。"""
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import macnotify
import settings
import yaml


class MacNotify(unittest.TestCase):
    def deliver(self, sound, reply, terminal_notifier=None, native_app=None, **options):
        with patch.object(macnotify, "available", return_value=True), \
             patch.object(macnotify, "_native_app", return_value=native_app), \
             patch.object(macnotify, "_terminal_notifier", return_value=terminal_notifier), \
             patch("pathlib.Path.exists", return_value=True), \
             patch("pathlib.Path.is_file", return_value=True), \
             patch("threading.Thread") as worker, \
             patch.object(subprocess, "Popen"), \
             patch.object(subprocess, "run", side_effect=reply) as run:
            self.assertTrue(macnotify.show("テスト", "本文", sound=sound, **options))
            call = worker.call_args.kwargs
            call["target"](*call["args"])
        return [call.args[0] for call in run.call_args_list]

    @staticmethod
    def result(code=0, stderr=""):
        return subprocess.CompletedProcess([], code, "", stderr)

    def test_native_sender_receives_the_banner_and_sound_in_one_command(self):
        app = Path("/example/DayShirube Notifications.app")
        url = "http://localhost:8765/#/chat?session=test"
        for enabled, sound in ((True, "Ping"), (False, "")):
            with self.subTest(enabled=enabled):
                commands = self.deliver(
                    enabled, [self.result()], terminal_notifier="/example/terminal-notifier",
                    native_app=app, url=url, tag="chat-test", sound_name="Ping",
                )
                self.assertEqual(commands, [[
                    str(app / "Contents/MacOS/DayShirubeNotifications"),
                    "--notify", "テスト", "本文", url, "chat-test", sound,
                ]])

    def test_applescript_fallback_passes_one_sound_without_separate_playback(self):
        for enabled, sound in ((True, "Glass"), (False, "")):
            with self.subTest(enabled=enabled):
                commands = self.deliver(enabled, [self.result()])
                self.assertEqual(len(commands), 1)
                self.assertEqual(commands[0][0], "/usr/bin/osascript")
                self.assertIn("sound name (item 3 of argv)", " ".join(commands[0]))
                self.assertEqual(commands[0][-1], sound)

    def test_uses_one_sound_with_terminal_notifier_or_its_fallback(self):
        terminal = "/example/terminal-notifier"
        commands = self.deliver(True, [self.result()], terminal, sound_name="Ping")
        self.assertEqual([cmd[0] for cmd in commands], [terminal])
        self.assertEqual(commands[0][-2:], ["-sound", "Ping"])
        commands = self.deliver(True, [self.result(1), self.result()], terminal, sound_name="Ping")
        self.assertEqual([cmd[0] for cmd in commands], [terminal, "/usr/bin/osascript"])
        self.assertEqual(commands[-1][-1], "Ping")

    def test_does_not_retry_a_native_send_that_may_have_reached_notification_center(self):
        app = Path("/example/DayShirube Notifications.app")
        commands = self.deliver(True, [self.result(1)], native_app=app)
        self.assertEqual(len(commands), 1)
        self.assertEqual(commands[0][0], str(app / "Contents/MacOS/DayShirubeNotifications"))

    def test_preview_converts_only_named_system_sounds(self):
        self.addCleanup(macnotify.preview_sound.cache_clear)
        with TemporaryDirectory() as folder, patch.object(macnotify, "SOUND_DIR", Path(folder)), \
             patch.object(macnotify, "available", return_value=True), patch.object(subprocess, "run") as run:
            sound = Path(folder) / "Ping.aiff"
            sound.touch()
            with self.assertRaises(FileNotFoundError):
                macnotify.preview_sound("../Ping")
            run.assert_not_called()
            run.side_effect = lambda args, **kwargs: Path(args[-1]).write_bytes(b"RIFF preview")
            self.assertEqual(macnotify.preview_sound("Ping"), b"RIFF preview")
            self.assertEqual(run.call_args.args[0][:-1], ["/usr/bin/afconvert", "-f", "WAVE", "-d", "LEI16", str(sound)])

    def test_only_installed_standard_sounds_are_listed_and_saved(self):
        with TemporaryDirectory() as folder, patch.object(macnotify, "SOUND_DIR", Path(folder)):
            data = Path(folder)
            for name in ("Glass", "Pop", "Other"):
                (data / f"{name}.aiff").touch()
            profile_path = data / "profile.yaml"
            profile_path.write_text("preferences:\n  notify_sound: true\n", encoding="utf-8")
            settings.save_pref(data, "notify_sound_name", "Pop")
            profile = yaml.safe_load(profile_path.read_text(encoding="utf-8"))
            notify = {"os": "mac", "available": True}
            info = settings.prefs_overview(profile, notify, [])
            self.assertEqual(info["notify_sounds"], ["Glass", "Pop"])
            self.assertEqual(info["values"]["notify_sound_name"], "Pop")
            self.assertEqual(settings.prefs_overview(profile, {"os": "windows"}, [])["notify_sounds"], [])
            settings.save_pref(data, "notify_sound_windows", "SMS")
            profile = yaml.safe_load(profile_path.read_text(encoding="utf-8"))
            windows = settings.prefs_overview(profile, {"os": "windows", "available": True}, [])
            self.assertEqual(windows["notify_sound_key"], "notify_sound_windows")
            self.assertEqual(windows["values"]["notify_sound_windows"], "SMS")
            self.assertEqual(profile["preferences"]["notify_sound_name"], "Pop")
            for value in ("../Pop", "Other", False):
                with self.subTest(value=value), self.assertRaises(ValueError):
                    settings.save_pref(data, "notify_sound_name", value)
            for value in ("Ping", "../Pop", None):
                with self.subTest(value=value):
                    self.assertEqual(macnotify.resolve_sound(value), "Glass")

    def test_settings_load_while_waiting_for_notifier_reload(self):
        with patch.dict(sys.modules, macnotify=object()):
            info = settings.prefs_overview({}, {"os": "mac", "available": True}, [])
        self.assertTrue(info["notify_available"])
        self.assertEqual(info["notify_sounds"], [])
        self.assertTrue(info["values"]["notify_sound"])
