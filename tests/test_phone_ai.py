"""Only the submitting phone can follow and stop its own safe PC chat."""
from concurrent.futures import ThreadPoolExecutor
from email.message import Message
import json
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
from threading import Event, RLock
import unittest
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import chat_approve
import phone_ai
import remote
import webpush


class PhoneAITest(unittest.TestCase):
    def setUp(self):
        provider = dict(id="codex", label="Codex", ok=True, modes=[["safe", "limited"]], path="private")
        self.agents = Mock(return_value=[provider, dict(provider, id="disabled", ok=False),
                                         dict(provider, id="auto", modes=[["auto", "auto"]])])
        self.start = Mock(return_value="job1")
        self.poll = Mock(return_value={"done": False, "session": "private", "events": []})
        self.stop = Mock()
        self.approve = Mock()
        self.pc = phone_ai.PhoneAI(self.agents, self.start, self.poll, self.stop, RLock(), self.approve)
        self.ticket = {"instance": self.pc.instance, "request_id": "a"*32}
        self.request = dict(self.ticket, kind="ai_start", agent="codex", message="Prepare a checklist")
        self.query = dict(self.ticket, kind="ai_status")

    def test_followup_is_bound_to_a_finished_request_and_idempotent(self):
        self.pc.handle("phone", self.request)
        req = dict(self.ticket, kind="ai_followup", request_id="b"*32, parent_id="a"*32, message="Revise it")
        for field in ("agent", "session", "mode", "job", "active_session"):
            with self.assertRaises(ValueError):
                self.pc.handle("phone", dict(req, **{field: "other"}))
        self.assertEqual(self.pc.handle("other", req), {"error": "ai_missing"})
        self.assertEqual(self.pc.handle("phone", req), {"error": "ai_cannot_resume"})
        self.poll.return_value.update(done=True, events=[dict(k="done", ok=False)])
        self.assertEqual(self.pc.handle("phone", req), {"error": "ai_cannot_resume"})
        self.poll.return_value.update(events=[dict(k="done")], session=None)
        self.assertEqual(self.pc.handle("phone", req), {"error": "ai_cannot_resume"})
        self.assertEqual(self.start.call_count, 1)
        self.poll.return_value["session"] = "original"
        self.start.return_value = "job2"
        with ThreadPoolExecutor(4) as pool:
            replies = list(pool.map(lambda _: self.pc.handle("phone", req), range(4)))
        self.assertNotIn("original", str(replies))
        self.assertEqual(self.start.call_count, 2)
        self.start.assert_called_with(dict(message="Revise it", agent="codex", mode="safe",
                                           session="original", active_session="original"))
        self.poll.assert_called_with("job2", 0)
        self.assertEqual(self.pc.handle("phone", dict(req, parent_id="c"*32)), {"error": "ai_conflict"})
        self.pc.handle("phone", self.query)
        self.poll.assert_called_with("job1", 0)

    def test_only_last_thirty_completion_links_per_device(self):
        self.poll.return_value = dict(done=True, next=1, events=[dict(k="done")])
        with patch.object(webpush, "phone_ai") as send:
            self.pc._watch("other", "job2")
            for i in range(31):
                self.pc._watch("phone", str(i))
        self.assertEqual(len(self.pc.results["phone"]), 30)
        self.assertNotIn(send.call_args_list[1].kwargs["notice"], self.pc.results["phone"])
        self.assertEqual(len(self.pc.results["other"]), 1)

    def test_center_shows_only_requested_device_summaries(self):
        self.pc.handle("phone", dict(self.request, message="Title\nprivate details"))
        self.poll.return_value = dict(done=False, events=[dict(k="approve", id="secret", text="private")])
        query = dict(kind="ai_list", instance=self.pc.instance, request_ids=["a"*32, "b"*32])
        self.assertEqual(self.pc.handle("other", query), {"requests": []})
        row, = self.pc.handle("phone", query)["requests"]
        self.assertIsInstance(row.pop("created"), int)
        self.assertEqual(row, dict(title="Title", agent="codex", state="approval", request_id="a"*32))
        self.assertEqual(self.pc.handle("phone", dict(query, instance="old")), {"error": "ai_expired"})
        with self.assertRaises(ValueError):
            self.pc.handle("phone", dict(query, request_ids=["a"*32]*31))
        self.poll.side_effect = ValueError
        self.assertEqual(self.pc.handle("phone", query), {"requests": []})

    def test_completion_link_only_reads_the_original_terminal_job(self):
        self.poll.return_value = dict(done=True, next=2, events=[
            dict(k="text", text="result"), dict(k="done", stopped=True)])
        with patch.object(webpush, "phone_ai") as send:
            self.pc._watch("phone", "job1", "Check")
        lookup = dict(kind="ai_result", notice=send.call_args.kwargs["notice"])
        self.assertEqual(self.pc.handle("other", lookup), {"state": "closed"})
        self.assertEqual(self.pc.handle("phone", dict(lookup, kind="ai_notice_answer", allow=True)),
                         {"state": "closed"})
        self.assertEqual(self.pc.handle("phone", lookup), dict(state="stopped", title="Check", text="result", truncated=False))
        self.poll.assert_called_with("job1", 0)
        self.poll.return_value["done"] = False
        self.assertEqual(self.pc.handle("phone", lookup), {"state": "closed"})
        self.poll.side_effect = ValueError
        self.assertEqual(self.pc.handle("phone", lookup), {"state": "closed"})
        self.start.assert_not_called()
        self.approve.assert_not_called()

    def test_available_and_concurrent_resend(self):
        options = self.pc.handle("phone", {"kind": "ai_options"})
        self.assertEqual(options, {"instance": self.pc.instance, "agents": [{"id": "codex", "label": "Codex"}],
                                   "push": False})
        with ThreadPoolExecutor(4) as pool:
            replies = list(pool.map(lambda _: self.pc.handle("phone", self.request), range(8)))
        self.assertEqual([r["state"] for r in replies], ["running"]*8)
        self.start.assert_called_once_with({"message": self.request["message"], "mode": "safe", "agent": "codex"})
        changed = dict(self.request, message="different")
        self.assertEqual(self.pc.handle("phone", changed), {"error": "ai_conflict"})

    def test_one_watcher_per_subscribed_job_even_on_replay(self):
        with TemporaryDirectory() as folder, patch("phone_ai.threading.Thread") as thread:
            self.pc.workspace = Path(folder)
            webpush.subscribe(self.pc.workspace, "phone", "https://fcm.googleapis.com/fcm/send/a")
            self.assertTrue(self.pc.handle("phone", {"kind": "ai_options"})["push"])
            self.pc.handle("other", self.request)
            thread.assert_not_called()
            for _ in range(2):
                self.pc.handle("phone", self.request)
            thread.assert_called_once_with(target=self.pc._watch, args=("phone", "job1", self.request["message"]), daemon=True)
            thread.return_value.start.assert_called_once()

    def test_push_follows_only_actionable_cards_without_phone_polls(self):
        def batch(cursor, *events, done=False):
            return {"events": events, "next": cursor, "done": done}

        self.poll.side_effect = [
            batch(3, dict(k="approve", id="closed"), dict(k="approved", id="closed"),
                  dict(k="approve", id="child", sub=True)),
            batch(5, dict(k="approve", id="one", text="secret"), dict(k="approve", id="two")),
            batch(5), batch(6, dict(k="approved", id="one")),
            batch(8, dict(k="approved", id="two"), dict(k="done", ok=False)),
            batch(9, dict(k="done", ok=True)), batch(9, done=True),
        ]
        with patch("phone_ai.time.sleep"), patch.object(webpush, "phone_ai") as send:
            send.side_effect = [OSError(), 1, 1]
            with patch("phone_ai.sys.stderr"):
                self.pc._watch("phone", "job1")
        calls = [c.args for c in send.call_args_list]
        self.assertEqual([c[3] for c in calls], ["approval", "approval", "done"])
        self.assertEqual({c[1] for c in calls}, {"phone"})
        self.assertEqual(len({c[2] for c in calls}), 1)
        self.assertNotIn("secret", str(calls))
        links = [call.kwargs["notice"] for call in send.call_args_list]
        self.assertNotEqual(links[0], links[1])
        self.assertEqual(self.pc.results["phone"][links[2]], ("job1", ""))
        self.assertEqual(self.pc.notices, {})
        self.assertEqual([c.args[1] for c in self.poll.call_args_list], [0, 3, 5, 5, 6, 8, 9])

    def test_notice_is_read_only_and_bound_to_device_and_original_card(self):
        token = "c" * 32
        self.pc.notices["phone", token] = ("job1", "one")
        events = [dict(k="text", text="private"), dict(k="approve", id="one", name="Bash",
                                                        summary="check", text="preview", command="private")]
        self.poll.return_value["events"] = events
        lookup = dict(kind="ai_notice", notice=token)
        answer = dict(lookup, kind="ai_notice_answer", allow=True)
        for data in (lookup, answer):
            self.assertEqual(self.pc.handle("other", data), {"state": "closed"})
        for invalid in (dict(lookup, allow=True), dict(lookup, notice="bad"), dict(answer, allow=1),
                        dict(answer, remember=True), dict(answer, job="job2")):
            with self.assertRaises(ValueError):
                self.pc.handle("phone", invalid)
        self.assertEqual(self.pc.handle("phone", lookup), {"state": "approval", "approval": {
            "name": "Bash", "summary": "check", "text": "preview"}})
        events[-1].update(effects=["writes a file"], note="Check the generated report")
        self.assertEqual(self.pc.handle("phone", lookup), {"state": "approval", "approval": {
            "name": "Bash", "summary": "check", "text": "preview",
            "effects": ["writes a file"], "note": "Check the generated report"}})
        events.extend([dict(k="approved", id="one", expired=True), dict(k="approve", id="two")])
        self.assertEqual(self.pc.handle("phone", lookup), {"state": "closed"})
        self.assertEqual(self.pc.handle("phone", answer), {"state": "closed"})
        self.approve.assert_not_called()
        self.pc.notices["phone", "d"*32] = ("job1", "two")
        deny = dict(answer, notice="d"*32, allow=False)
        self.assertEqual(self.pc.handle("phone", deny), {"state": "denied"})
        self.assertEqual(self.pc.handle("phone", deny), {"state": "closed"})
        self.approve.assert_called_once_with("job1", "two", False, remember=False)

    def test_notification_to_live_approval_without_a_status_poll(self):
        events = []
        queue = chat_approve.Approvals(events.append)
        ready = Event()
        queue.on_request = ready.set
        self.approve.side_effect = lambda job, aid, allow, remember: queue.answer(aid, allow, remember=remember)
        self.poll.side_effect = lambda job, start: dict(events=events[start:], next=len(events),
                                                       done=bool(events and events[-1]["k"] == "approved"))
        with TemporaryDirectory() as folder, ThreadPoolExecutor(2) as pool:
            self.pc.workspace = Path(folder)
            webpush.subscribe(self.pc.workspace, "phone", "https://fcm.googleapis.com/fcm/send/a")
            delivered = Event()
            try:
                waiting = pool.submit(queue.request, "Bash", {"command": "echo example"})
                self.assertTrue(ready.wait(timeout=3))
                with patch.object(webpush, "_http_send", side_effect=lambda *_: delivered.set() or 201):
                    watch = pool.submit(self.pc._watch, "phone", "job1")
                    self.assertTrue(delivered.wait(timeout=3))
                    msg, = webpush.pending(self.pc.workspace, "phone")
                    token = msg["url"].split("#pc-approval=")[1]
                    lookup = dict(kind="ai_notice", notice=token)
                    self.assertEqual(self.pc.handle("phone", lookup)["state"], "approval")
                    self.approve.assert_not_called()
                    answer = dict(lookup, kind="ai_notice_answer", allow=True)
                    self.assertEqual(self.pc.handle("phone", answer)["state"], "allowed")
                    self.assertEqual(self.pc.handle("phone", answer)["state"], "closed")
                    self.assertEqual(waiting.result(timeout=3)["behavior"], "allow")
                    watch.result(timeout=3)
                self.approve.assert_called_once()
            finally:
                queue.close()

    def test_terminal_push_supersedes_any_outstanding_card(self):
        for state, flags in [("failed", {"ok": False}), ("stopped", {"stopped": True})]:
            self.poll.return_value = dict(done=True, next=2, events=[dict(k="approve", id="old"),
                                                                    dict(k="done", **flags)])
            with patch.object(webpush, "phone_ai") as send:
                self.pc._watch("phone", "job1")
            send.assert_called_once()
            self.assertEqual(send.call_args.args[-1], state)

    def test_no_control_over_other_jobs_or_unsafe_options(self):
        for key in ("session", "project", "cwd", "mode", "action", "job", "device", "images"):
            with self.assertRaises(ValueError):
                self.pc.handle("phone", dict(self.request, **{key: "auto"}))
        for message in (" ", 7, "x"*20001):
            with self.assertRaises(ValueError):
                self.pc.handle("phone", dict(self.request, message=message))
        for agent in ("auto", "disabled", "unknown"):
            self.assertEqual(self.pc.handle("phone", dict(self.request, agent=agent)), {"error": "ai_unavailable"})
        self.assertEqual(self.pc.handle("phone", dict(self.request, instance="old")), {"error": "ai_expired"})
        self.start.assert_not_called()
        self.pc.handle("phone", self.request)
        for kind in ("ai_status", "ai_stop"):
            self.assertEqual(self.pc.handle("other", dict(self.ticket, kind=kind)), {"error": "ai_missing"})
        self.stop.assert_not_called()
        self.pc.handle("phone", dict(self.ticket, kind="ai_stop"))
        self.stop.assert_called_once_with("job1")

    def test_only_visible_answer_and_approval_state(self):
        self.pc.handle("phone", self.request)
        events = [{"k": "delta", "id": "a", "text": "Draft"}, {"k": "tool", "text": "private"},
                  {"k": "text", "sub": True, "text": "private"}, {"k": "approve", "id": "1", "name": "Read", "text": "demo", "command": "private"}]
        self.poll.return_value["events"] = events
        self.assertEqual(self.pc.handle("phone", self.query), {
            "state": "approval", "text": "Draft", "truncated": False,
            "approval": {"id": "1", "name": "Read", "text": "demo", "summary": ""}})
        events.extend([{"k": "approved", "id": "1"}, {"k": "text", "id": "a", "text": "Answer"}])
        self.assertEqual(self.pc.handle("phone", self.query)["state"], "running")
        self.poll.return_value["done"] = True
        events.append({"k": "done", "ok": True})
        self.assertEqual(self.pc.handle("phone", self.query), {
            "state": "done", "text": "Answer", "truncated": False, "decision": {"id": "1", "outcome": "closed"}})
        events.append({"k": "done", "ok": False, "text": "private"})
        self.assertEqual(self.pc.handle("phone", self.query)["state"], "failed")
        events.append({"k": "done", "stopped": True})
        self.assertEqual(self.pc.handle("phone", self.query)["state"], "stopped")

    def test_only_current_card_from_submitting_device_can_be_answered(self):
        self.pc.handle("phone", self.request)
        events = [{"k": "approve", "id": "first"}, {"k": "approve", "id": "later"}]
        self.poll.return_value["events"] = events
        req = dict(self.ticket, kind="ai_approve", approval_id="first", allow=True)
        for fields in ({"remember": True}, {"job": "other"}, {"allow": 1}, {"allow": "false"}, {"approval_id": ""}):
            with self.assertRaises(ValueError):
                self.pc.handle("phone", dict(req, **fields))
        self.assertEqual(self.pc.handle("other", req)["error"], "ai_missing")
        self.assertEqual(self.pc.handle("phone", dict(req, request_id="b"*32))["error"], "ai_missing")
        self.assertEqual(self.pc.handle("phone", dict(req, instance="old"))["error"], "ai_expired")
        self.assertEqual(self.pc.handle("phone", dict(req, approval_id="later"))["error"], "ai_approval_closed")
        events.append({"k": "approved", "id": "first", "allow": False, "expired": True})
        self.assertEqual(self.pc.handle("phone", req)["error"], "ai_approval_closed")
        progress = self.pc.handle("phone", self.query)
        self.assertEqual(progress["decision"]["outcome"], "expired")
        self.assertEqual(progress["approval"]["id"], "later")
        self.poll.return_value["done"] = True
        self.assertEqual(self.pc.handle("phone", dict(req, approval_id="later"))["error"], "ai_approval_closed")
        self.approve.assert_not_called()

    def test_live_approval_queue_and_repeat_taps(self):
        self.pc.handle("phone", self.request)
        events = self.poll.return_value["events"]
        queue = chat_approve.Approvals(events.append, remember_scope=("workspace",))
        ready = Event()
        queue.on_request = ready.set
        self.approve.side_effect = lambda job, aid, allow, remember: queue.answer(aid, allow, remember=remember)
        with ThreadPoolExecutor(3) as pool:
            try:
                for allow in (True, False):
                    ready.clear()
                    waiting = pool.submit(queue.request, "Bash", {"command": "echo private-argument"}, identity=("same",))
                    self.assertTrue(ready.wait(timeout=3))
                    card = self.pc.handle("phone", self.query)["approval"]
                    self.assertNotIn("private-argument", json.dumps(card))
                    self.assertNotIn("can_remember", card)
                    req = dict(self.ticket, kind="ai_approve", approval_id=card["id"], allow=allow)
                    results = list(pool.map(lambda _: self.pc.handle("phone", req), range(2)))
                    self.assertEqual(sum(r.get("error") == "ai_approval_closed" for r in results), 1)
                    self.approve.assert_called_with("job1", card["id"], allow, remember=False)
                    self.assertEqual(waiting.result(timeout=3)["behavior"], "allow" if allow else "deny")
                    self.assertEqual(self.pc.handle("phone", self.query)["decision"]["outcome"],
                                     "allowed" if allow else "denied")
                self.assertEqual(self.approve.call_count, 2)
            finally:
                queue.close()

    def test_remote_binds_pairing_and_requires_focus(self):
        with TemporaryDirectory() as home:
            root = Path(home)
            token = remote.pair(root, remote.new_code(root), "Phone")
            cls = remote.make_handler(root, 8765)
            handler = cls.__new__(cls)
            handler.path = "/api/phone-ai"
            handler.headers = Message()
            handler._read_post_body = Mock(return_value=json.dumps(self.request).encode())
            handler._json, handler._forward = Mock(), Mock()
            handler.do_POST()
            self.assertEqual(handler._json.call_args.args[0], 403)
            handler.headers["X-Focus"] = "1"
            handler.do_POST()
            self.assertEqual(handler._json.call_args.args[0], 401)
            handler._forward.assert_not_called()
            handler.headers["Cookie"] = remote.COOKIE + "=" + token
            handler.do_POST()
            method, path, raw = handler._forward.call_args.args
            self.assertEqual((method, path), ("POST", "/api/phone-ai"))
            self.assertEqual(json.loads(raw), [remote.device_of(root, token)["id"], self.request])
