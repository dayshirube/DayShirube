"""チャットの OS 通知と通知履歴を確かめる。"""
import base64
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import time
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import macnotify
import chat_approve
import notification_history
import tasks
import wintoast


class ChatNotification(unittest.TestCase):
    def test_approval_notification_shows_only_the_conversation_title(self):
        job = {"session": "chat&approve", "title": "ファイル整理\n省く行"}
        with patch.object(tasks, "load_profile", return_value={"preferences": {"notify_os": True}}), \
             patch.object(wintoast, "available", return_value=False), \
             patch.object(macnotify, "available", return_value=True), patch.object(macnotify, "show") as show:
            self.assertTrue(tasks.chat_approve_notify(job))
            show.assert_called_once()
            self.assertEqual(show.call_args.args, ("許可待ち", "ファイル整理"))
            self.assertEqual(show.call_args.kwargs["url"], "http://localhost:8765/#/chat?session=chat%26approve")

    def test_completion_independently_respects_chat_and_sound_settings(self):
        job = {"session": "chat-session", "title": "テスト", "events": [{"k": "done", "ok": True}]}
        cases = [
            ({}, None),
            ({"notify_os": True, "notify_chat": False}, None),
            ({"notify_chat": True}, True),
            ({"notify_chat": True, "notify_sound": False}, False),
        ]
        with TemporaryDirectory() as folder, patch.object(tasks, "GEN", Path(folder)), \
             patch.object(wintoast, "available", return_value=False), \
             patch.object(macnotify, "available", return_value=True), patch.object(macnotify, "show") as show:
            for jid, (preferences, sound) in enumerate(cases):
                with self.subTest(preferences=preferences), patch.object(tasks, "load_profile", return_value={"preferences": preferences}):
                    show.reset_mock()
                    tasks.notify_chat_completed(str(jid), job)
                    if sound is None:
                        show.assert_not_called()
                    else:
                        show.assert_called_once()
                        self.assertEqual(show.call_args.args, ("チャットの返答が届きました", "テスト"))
                        self.assertEqual(show.call_args.kwargs["url"], "http://localhost:8765/#/chat?session=chat-session")
                        self.assertIs(show.call_args.kwargs["sound"], sound)
            self.assertEqual(notification_history.status(Path(folder))["unread"], len(cases))

    def test_failed_turns_are_in_the_bell_and_stopped_turns_are_not_failures(self):
        with TemporaryDirectory() as folder, patch.object(tasks, "GEN", Path(folder)), \
             patch.object(tasks, "load_profile", return_value={"preferences": {"notify_chat": True}}), \
             patch.object(tasks, "_notifier") as notifier:
            for jid, (session, stopped) in enumerate((("chat-session", False), (None, False), ("chat-session", True))):
                job = {"session": session, "title": "結果をまとめる", "stopped": stopped,
                       "events": [{"k": "done", "ok": False, "text": "詳細は会話内のみ"}]}
                tasks.notify_chat_completed(str(jid), job)
                tasks.notify_chat_completed(str(jid), job)
            notifier.assert_not_called()
            status = notification_history.status(Path(folder))
            self.assertEqual(status["unread"], 2)
            self.assertEqual([(i["kind"], i["link"], i["title"]) for i in status["items"]], [
                ("chat-failed", "", "結果をまとめる"), ("chat-failed", "chat-session", "結果をまとめる"),
            ])
            self.assertNotIn("詳細は会話内のみ", str(status))

    def test_only_the_current_approval_in_each_chat_is_in_the_bell(self):
        approvals = chat_approve.Approvals(lambda _: None)
        approvals.pending["first"] = chat_approve.Pending(time.monotonic() + 30)
        job = {"session": "chat-session", "title": "ファイル整理", "approvals": approvals, "done": False}
        with TemporaryDirectory() as folder, patch.object(tasks, "GEN", Path(folder)), \
             patch.object(tasks, "load_profile", return_value={}), patch.object(tasks, "load_projects", return_value=[]), \
             patch.object(tasks, "CHAT_JOBS", {"job": job}):
            first = tasks.notify_history_status()["items"][0]
            self.assertEqual((first["kind"], first["link"]), ("chat-approval", "chat-session"))
            self.assertEqual(tasks.notify_history_status({"action": "read", "ids": [first["id"]]})["unread"], 0)

            approvals.pending["second"] = chat_approve.Pending(time.monotonic() + 30)
            second = tasks.notify_history_status()
            self.assertEqual(second["unread"], 1)
            self.assertEqual(len(second["items"]), 1)
            self.assertNotEqual(second["items"][0]["id"], first["id"])

            approvals.answer("second", True)
            remaining = tasks.notify_history_status()
            self.assertEqual(remaining["unread"], 0)
            self.assertEqual([i["id"] for i in remaining["items"]], [first["id"]])

            with patch.object(chat_approve.time, "monotonic", return_value=time.monotonic() + 60):
                self.assertEqual(tasks.notify_history_status()["items"], [])
            approvals.close()
            self.assertEqual(tasks.notify_history_status()["items"], [])

    def test_read_all_includes_newer_failures_after_prioritizing_approvals(self):
        with TemporaryDirectory() as folder:
            folder = Path(folder)
            approval = ("approval", "chat-approval", "許可", "a")
            notification_history.status(folder, approvals=[approval])
            notification_history.record(folder, [("failed", "chat-failed", "失敗", "b")])
            status = notification_history.status(folder, approvals=[approval])
            self.assertEqual([i["id"] for i in status["items"]], ["approval", "failed"])
            read = notification_history.status(folder, read_through=status["through"], approvals=[approval])
            self.assertEqual(read["unread"], 0)

    def test_each_os_uses_its_own_selected_sound(self):
        pref = {"notify_sound_name": "Pop", "notify_sound_windows": "Reminder"}
        with patch.object(macnotify, "available", return_value=True), \
             patch("pathlib.Path.is_file", return_value=True), \
             patch.object(macnotify, "show") as mac_show, patch.object(wintoast, "show") as win_show, \
             patch.object(wintoast, "available", side_effect=[False, True]):
            tasks._notifier(pref)[1].show("Mac")
            tasks._notifier(pref)[1].show("Windows")
        mac_show.assert_called_once_with("Mac", sound=True, sound_name="Pop")
        win_show.assert_called_once_with("Windows", sound=True, sound_name="Reminder")

    def test_windows_toast_uses_standard_sound_or_silent_flag(self):
        with patch.object(wintoast, "available", return_value=True), patch.object(wintoast.subprocess, "Popen") as popen:
            for sound, name, expected in (
                (True, "Reminder", '<audio src="ms-winsoundevent:Notification.Reminder"/>'),
                (False, "Reminder", '<audio silent="true"/>'),
                (True, "Other", None),
            ):
                with self.subTest(sound=sound, name=name):
                    self.assertTrue(wintoast.show("通知", sound=sound, sound_name=name))
                    command = base64.b64decode(popen.call_args.args[0][-1]).decode("utf-16-le")
                    if expected:
                        self.assertIn(expected, command)
                    else:
                        self.assertNotIn("<audio", command)
