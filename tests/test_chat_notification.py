"""チャットの OS 通知と通知履歴を確かめる。"""
import base64
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import time
import unittest
from unittest.mock import patch
from xml.etree import ElementTree as ET

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import macnotify
import chat_approve
import linuxnotify
import notification_history
import tasks
import webpush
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

    def test_a_windows_approval_is_announced_once_with_sound(self):
        with patch.object(tasks, "load_profile", return_value={"preferences": {"notify_os": True}}), \
             patch.object(wintoast, "available", return_value=True), patch.object(wintoast.subprocess, "run") as run:
            run.return_value.returncode = 0
            self.assertTrue(tasks.chat_approve_notify({"session": "chat", "title": "ファイル整理"}))
            values = [base64.b64decode(line) for line in run.call_args.kwargs["input"].splitlines()]
        self.assertEqual(values[4], b"")   # no second entry in Notification Center
        self.assertEqual([v.decode() for v in values[6:]], ["許可待ち", "ファイル整理", "http://localhost:8765/#/chat?session=chat", "Default"])

    def test_completion_independently_respects_chat_and_sound_settings(self):
        job = {"session": "chat-session", "title": "テスト", "events": [{"k": "done", "ok": True}]}
        cases = [
            ({}, None),
            ({"notify_os": True, "notify_chat": False}, None),
            ({"notify_chat": True}, True),
            ({"notify_chat": True, "notify_sound": False}, False),
        ]
        # No phone: a finished chat also goes to phone_waiting, which would read the push subscriptions of the real
        # workspace (and make its .bridge/remote folder) and could push a real notification to a subscribed phone.
        with TemporaryDirectory() as folder, patch.object(tasks, "GEN", Path(folder)), \
             patch.object(webpush, "any_subscribed", return_value=False), \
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
            self.assertEqual(notification_history.status(Path(folder))["unread"], 1)   # one conversation, one row

    def test_failed_turns_are_in_the_bell_and_stopped_turns_are_not_failures(self):
        with TemporaryDirectory() as folder, patch.object(tasks, "GEN", Path(folder)), \
             patch.object(webpush, "any_subscribed", return_value=False), \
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

    def test_one_row_per_conversation_and_per_task_deadline(self):
        with TemporaryDirectory() as folder:
            folder = Path(folder)
            notification_history.record(folder, [
                ("due-soon", "due-soon", "Quote", "MISC-1"), ("due", "due", "Quote", "MISC-1"),
                ("followup", "followup", "Quote", "MISC-1"),
                ("a1", "chat", "A", "a"), ("a2", "chat-failed", "A", "a"), ("b1", "chat", "B", "b"), ("a3", "chat", "A", "a"),
                ("x", "chat-failed", "No conversation", ""), ("y", "chat-failed", "No conversation", ""),
            ])
            status = notification_history.status(folder)
            self.assertEqual([i["id"] for i in status["items"]], ["y", "x", "a3", "b1", "followup", "due"])
            self.assertEqual(status["unread"], 6)
            self.assertEqual(notification_history.status(folder, read_through=status["through"])["unread"], 0)

    def test_many_replies_do_not_push_deadlines_out(self):
        with TemporaryDirectory() as folder:
            folder = Path(folder)
            notification_history.record(folder, [("due", "due", "Quote", "MISC-1")])
            notification_history.record(folder, [(f"c{n}", "chat", "Chat", f"s{n}") for n in range(150)])
            status = notification_history.status(folder)
            items = status["items"]
            self.assertEqual(status["unread"], 151)
            self.assertEqual(len(items), notification_history.HISTORY_LIMIT + 1)
            self.assertEqual(items[-1]["id"], "due")

    def test_reading_a_conversation_clears_only_its_replies(self):
        with TemporaryDirectory() as folder, patch.object(tasks, "GEN", Path(folder)), patch.object(tasks, "CHAT_JOBS", {}):
            notification_history.record(Path(folder), [
                ("a1", "chat", "A", "a"), ("a2", "chat-failed", "A", "a"), ("b1", "chat", "B", "b"), ("due", "due", "Quote", "MISC-1"),
            ])
            status = tasks.notify_history_status({"action": "read-chat", "sessions": ["a", "MISC-1"]})
            self.assertEqual({i["id"]: i["seen"] for i in status["items"]}, {"a2": 1, "b1": 0, "due": 0})
            for sessions in (None, "a", [1], [""], ["x" * 201]):
                with self.assertRaises(ValueError):
                    tasks.notify_history_status({"action": "read-chat", "sessions": sessions})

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
        with patch.object(wintoast, "available", return_value=True), patch.object(wintoast.subprocess, "run") as run:
            run.return_value.returncode = 0
            for sound, name, expected in (
                (True, "Reminder", "Reminder"),
                (False, "Reminder", ""),
                (True, "Other", "Default"),
            ):
                with self.subTest(sound=sound, name=name):
                    url = "http://localhost:8765/#/chat?session=a&other=b"
                    self.assertTrue(wintoast.show("通知 '<&>", "本文", url, "bridge-test", sound, name))
                    values = list(map(base64.b64decode, run.call_args.kwargs["input"].split(b"\n")[:-1]))
                    self.assertEqual(values[6:], [text.encode() for text in ("通知 '<&>", "本文", url, expected)])
                    toast = ET.fromstring(values[4])
                    self.assertEqual(toast.attrib, {"activationType": "protocol", "launch": url})
                    self.assertEqual(toast.find("audio").attrib, {"silent": "true"})
                    self.assertEqual(values[5], b"bridge-test")
                    if wintoast.NATIVE and wintoast.HELPER.is_file():
                        self.assertEqual(values[0], str(wintoast.HELPER).encode())
                        self.assertEqual(values[2], b"")
                    else:
                        self.assertEqual(values[2], wintoast.SOURCE.read_bytes())
                    self.assertEqual(values[3], wintoast.ICON.read_bytes())

    def test_linux_notifier_sends_day_shirube_identity_and_respects_mute(self):
        with TemporaryDirectory() as folder, patch.dict("os.environ", XDG_DATA_HOME=folder), \
             patch.object(wintoast, "available", return_value=False), patch.object(macnotify, "available", return_value=False), \
             patch.object(linuxnotify.sys, "platform", "linux"), patch.object(linuxnotify, "_call", return_value=True) as call:
            name, notifier = tasks._notifier({"notify_sound": False})
            self.assertEqual(name, "linux")
            self.assertFalse(notifier.opens_url())
            self.assertTrue(notifier.show('会議 "<>"', "A&B", url="http://localhost:8765/#/today", tag="bridge-test"))
            method, app_name, _, icon, title, body, actions, hints, _ = call.call_args.args
            self.assertEqual((method, app_name, actions), ("Notify", "DayShirube", "[]"))
            self.assertIn(linuxnotify.ICON.as_uri(), icon)
            self.assertEqual(title, r'"会議 \"<>\""')
            self.assertEqual(body, '"A&amp;B"')
            self.assertIn(linuxnotify.APP_ID, hints)
            self.assertIn("'suppress-sound': <true>", hints)
            entry = Path(folder) / "applications" / f"{linuxnotify.APP_ID}.desktop"
            self.assertIn(f"Name=DayShirube\nIcon={linuxnotify.ICON}\n", entry.read_text(encoding="utf-8"))
