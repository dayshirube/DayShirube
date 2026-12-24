"""Which chats reach the phone, and what its "Waiting on you" lists."""
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import time
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import chat_approve
import notification_history
import notify_presence
import phone_waiting
import remote
import tasks
import webpush


class PhoneWaiting(unittest.TestCase):
    def setUp(self):
        folder = TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.addCleanup(notify_presence.report, False)
        self.ws = Path(folder.name)
        notify_presence.report(False)
        push = patch.object(webpush, "_http_send", return_value=201)
        self.push = push.start()
        self.addCleanup(push.stop)
        webpush.subscribe(self.ws, "phone", "https://fcm.googleapis.com/fcm/send/a")

    def inbox(self):
        return webpush.pending(self.ws, "phone")

    def waiting(self, **job):
        queue = chat_approve.Approvals(lambda event: None)
        queue.pending["one"] = chat_approve.Pending(time.monotonic() + 60)
        return {"session": "chat-1", "approvals": queue, **job}

    def test_approval_opens_its_chat_without_a_title(self):
        phone_waiting.approval(self.ws, self.waiting(title="secret plan")).join()
        item, = self.inbox()
        self.assertEqual(item["url"], "m.html#pc-chat=chat-1")
        self.assertNotIn("secret plan", str(item))

    def test_approval_answered_at_the_pc_is_not_sent(self):
        notify_presence.report(True, True)
        job = self.waiting()
        phone_waiting.approval(self.ws, job, sleep=lambda s: job["approvals"].answer("one", True)).join()
        self.assertEqual(self.inbox(), [])
        slept = []
        phone_waiting.approval(self.ws, self.waiting(), sleep=slept.append).join()
        self.assertEqual((slept, len(self.inbox())), ([phone_waiting.AT_PC_GRACE], 1))

    def test_finished_goes_to_the_phone_unless_someone_is_at_the_pc(self):
        job = {"session": "chat-1"}
        notify_presence.report(True, True)
        self.assertIsNone(phone_waiting.finished(self.ws, job, True))
        phone_waiting.finished(self.ws, dict(job, from_phone=True), True).join()
        phone_waiting.finished(self.ws, dict(job, session="chat-2"), False).join()
        self.assertEqual([x["url"] for x in self.inbox()], ["m.html#pc-chat=chat-1", "m.html#pc-chat=chat-2"])
        notify_presence.report(True)   # left open, nobody there: the earlier use has to expire first
        with patch.object(notify_presence.time, "monotonic", return_value=time.monotonic() + 80):
            phone_waiting.finished(self.ws, job, True).join()
        self.assertEqual(len(self.inbox()), 1)

    def test_requests_already_followed_by_a_phone_are_not_repeated(self):
        self.assertIsNone(phone_waiting.finished(self.ws, {"session": "a", "phone_watched": True}, True))
        self.assertIsNone(phone_waiting.approval(self.ws, self.waiting(phone_watched=True)))

    def test_nothing_happens_without_a_subscribed_phone(self):
        webpush.unsubscribe(self.ws, "phone")
        self.assertIsNone(phone_waiting.finished(self.ws, {"session": "a"}, True))
        self.push.assert_not_called()

    def test_odd_session_opens_today(self):
        phone_waiting.finished(self.ws, {"session": "../x#y"}, True).join()
        self.assertEqual(self.inbox()[0]["url"], "m.html#pc-waiting")

    def test_completion_hook(self):
        job = {"session": "chat-1", "title": "t", "events": [{"k": "done", "ok": True}]}
        with patch.object(tasks, "GEN", self.ws), patch.object(tasks, "load_profile", return_value={}), \
             patch.object(phone_waiting, "finished") as finished:
            tasks.notify_chat_completed("1", job)
            tasks.notify_chat_completed("2", dict(job, stopped=True))
            tasks.notify_chat_completed("3", dict(job, events=[{"k": "done", "ok": False}]))
        self.assertEqual([c.args[2] for c in finished.call_args_list], [True, False])

    def test_recent_meeting_only_exposes_start_time(self):
        row = {"kind": "meeting", "title": "23:59 Private", "seen": False,
               "link": time.strftime("%Y-%m-%d"), "created": time.time()}
        with patch.object(notification_history, "status", return_value={"items": [row]}), \
             patch.object(tasks, "chat_running", return_value=[]), patch.object(tasks, "_chat_approval_notifications", return_value=[]):
            self.assertEqual(tasks.phone_waiting_status(), {"items": [], "meeting_start": "23:59"})
            row["seen"] = True
            self.assertEqual(tasks.phone_waiting_status(), {"items": []})
            row.update(seen=False, created=time.time() - 61)
            self.assertEqual(tasks.phone_waiting_status(), {"items": []})

    def test_list_and_read(self):
        now = time.time()
        row = lambda kind, link, seen=0, created=now: {"kind": kind, "link": link, "title": link, "seen": seen, "created": created}
        rows = [row("chat", "a"), row("chat", "b", 1), row("chat-failed", "c"), row("chat", "busy"),
                row("chat", "old", created=now - 90000), row("overdue", "X-1"), row("chat-approval", "a", 1, now - 9)]
        self.assertEqual([(x["kind"], x["session"]) for x in phone_waiting.items(rows, {"busy"})],
                         [("approval", "a"), ("failed", "c")])
        with patch.object(tasks, "GEN", self.ws):
            notification_history.record(self.ws, [(notification_history.event_id("chat", "1"), "chat", "T", "s1")])
            self.assertEqual([x["session"] for x in tasks.phone_waiting_status()["items"]], ["s1"])
            self.assertEqual(tasks.phone_waiting_status({"action": "read", "sessions": ["s1"]}), {"items": []})
            with self.assertRaises(ValueError):
                tasks.phone_waiting_status({"action": "read-all"})

    def test_remote_passes_only_reading(self):
        ok = {"action": "read", "sessions": ["s1"]}
        self.assertEqual(remote._post_ok("/api/chat-waiting", ok), ok)
        for bad in ({"action": "read"}, dict(ok, action="x"), dict(ok, extra=1), dict(ok, sessions=[1])):
            self.assertIsNone(remote._post_ok("/api/chat-waiting", bad))


if __name__ == "__main__":
    unittest.main()
