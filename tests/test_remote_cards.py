"""What a paired phone may write from the cards in a chat reply (app/js/mobile/chat-cards.js)."""
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import remote


class RemoteCards(unittest.TestCase):
    def test_delegate_is_one_new_chat(self):
        target = {"kind": "new-chat", "id": "codex", "message": "調べて"}
        ok = {"action": "delegate", "session": "s1", "request": "a" * 32, "targets": [target], "auto_resume": True}
        self.assertEqual(remote._post_ok("/api/chat", ok), ok)
        for bad in (dict(ok, targets=[target, target]), dict(ok, targets=[dict(target, kind="bot")]), dict(ok, targets=[dict(target, extra=1)]),
                    dict(ok, targets=[dict(target, message=" ")]), dict(ok, targets=[dict(target, message="x" * 4001)]),
                    dict(ok, request="x"), dict(ok, run="r"), dict(ok, targets=None), dict(ok, targets=[None])):
            self.assertIsNone(remote._post_ok("/api/chat", bad), bad)

    def test_task_picks(self):
        add = {"action": "add", "project": "misc", "title": "確認", "due": "2026-12-24", "check_duplicate": True}
        due = {"action": "update", "id": "T-1", "fields": {"due": "2026-12-24"}, "expected_due": None}
        for ok in (add, dict(add, due=None), dict(add, request_id="b" * 32), due, dict(due, expected_due="2026-12-20")):
            self.assertEqual(remote._post_ok("/api/task", ok), ok)
        for bad in (dict(add, due="2026-13-01"), dict(add, check_duplicate=False), dict(add, status="done"), dict(add, title=""),
                    dict(due, fields={"due": "soon"}), dict(due, fields={"due": "2026-12-24", "status": "done"}),
                    dict(due, fields={"due": None}), dict(due, expected_due="x"),
                    {k: v for k, v in due.items() if k != "expected_due"}):
            self.assertIsNone(remote._post_ok("/api/task", bad), bad)

    def test_card_files_are_served(self):
        root = Path(remote.__file__).resolve().parents[1] / "app"
        for path in ("/js/mobile/chat-cards.js", "/js/locales/mobile-cards.js", "/js/features/chat-delegate-card.js", "/js/features/chat-review.js",
                     "/js/features/chat-schedule.js", "/js/features/chat-map.js", "/chat-map.css", "/vendor/leaflet.js", "/vendor/leaflet.css"):
            self.assertIn(path, remote.STATIC)
            self.assertTrue((root / path[1:]).is_file(), path)


if __name__ == "__main__":
    unittest.main()
