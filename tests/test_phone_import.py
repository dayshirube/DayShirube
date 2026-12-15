"""Phone workspace transfers keep PC data local and replay only identical writes."""
import io
import json
import unittest
from email.message import Message
from unittest.mock import Mock, patch

import test_task_request_ids as fixtures
from test_task_request_ids import Workspace, remote, request_ids, tasks
import phone_import


TASK = dict(kind="task", request_id="phone-task-original", project="PROJ", title="Check venue",
            priority="high", due="2027-02-09", note="Check room A")
MEMO = dict(kind="memo", request_id="phone-memo-original", title="Draft", body="One\nTwo")


class PhoneTasks(Workspace):
    def test_transfer_and_replay(self):
        method, path, data = phone_import.prepare(json.dumps(TASK))
        self.assertEqual((method, path), ("POST", "/api/task"))
        first = tasks.task_action(json.loads(data))
        again = tasks.task_action(json.loads(data))
        self.assertEqual(again["id"], first["id"])
        self.assertTrue(again["replayed"])
        saved = self.tasks_in_file()
        self.assertEqual(len(saved), 2)
        self.assertEqual(str(saved[1]["due"]), TASK["due"])
        self.assertEqual(saved[1]["priority"], "high")
        self.assertEqual(saved[1]["log"][0]["note"], TASK["note"])
        self.assertEqual(phone_import.receipt(path, json.dumps({"result": first, "data": "private"})),
                         {"id": first["id"], "replayed": False})
        with self.assertRaises(request_ids.RequestConflict):
            tasks.task_action({**json.loads(data), "title": "Changed"})

    def test_phone_requires_registered_device_and_focus(self):
        root = self.projects.parent
        token = remote.pair(root, remote.new_code(root), "Phone")
        cls = remote.make_handler(root, 8765)
        handler = cls.__new__(cls)
        handler.headers = Message()
        handler.path = "/api/phone-transfer"
        handler._read_post_body = Mock(return_value=b'{"kind":"projects"}')
        handler._json = Mock()
        handler.do_POST()
        self.assertEqual(handler._json.call_args.args[0], 403)
        handler.headers["X-Focus"] = "1"
        handler.do_POST()
        self.assertEqual(handler._json.call_args.args[0], 401)
        handler.headers["Cookie"] = remote.COOKIE + "=" + token
        data = {"projects": [{"id": "PROJ", "name": "Example", "tasks": ["private"]},
                             {"id": "done", "status": "done"}], "profile": "private"}
        response = io.BytesIO(json.dumps({"data": data}).encode())
        response.status, response.headers = 200, {}
        with patch("urllib.request.urlopen", return_value=response) as fetch:
            handler.do_POST()
            self.assertEqual(fetch.call_args.args[0].full_url, "http://127.0.0.1:8765/api/data")
        handler._json.assert_called_with(200, {"projects": [{"id": "PROJ", "name": "Example"}]})

    def test_rejects_updates_and_extra_fields(self):
        for item in [dict(TASK, due="2027-02-30"), dict(TASK, priority="top"), dict(TASK, request_id="no"),
                     dict(TASK, action="delete"), dict(TASK, note="x"*5001), dict(MEMO,id="old"),
                     dict(MEMO, body=""), {"kind": "projects", "project": "x"}, None,
                     {"request_id": TASK["request_id"], "title": "Missing kind"}]:
            with self.assertRaises(ValueError):
                phone_import.prepare(json.dumps(item))


class PhoneMemo(unittest.TestCase):
    def test_duplicate_does_not_create_another_file(self):
        fixture = fixtures.MemoIds()
        fixture.setUp()
        self.addCleanup(fixture.tearDown)
        method, path, data = phone_import.prepare(json.dumps(MEMO))
        self.assertEqual((method, path), ("POST", "/api/memo"))
        first = tasks.memo_action(json.loads(data))
        again = tasks.memo_action(json.loads(data))
        self.assertEqual(len(list(fixture.dir.glob("*.md"))), 1)
        self.assertEqual(phone_import.receipt(path, json.dumps({"memo": again, "memos": ["private"]})),
                         {"id": first["id"], "replayed": True})
