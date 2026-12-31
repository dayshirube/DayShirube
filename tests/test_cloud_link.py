import io
import json
from pathlib import Path
import sys
import tempfile
import unittest
import urllib.error
import uuid
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))

import cloud_link
import relay_link
import secrets_vault


class CloudLinkTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.workspace = Path(folder.name)
        self.url = "https://cloud.example"
        self.conf = {"url": self.url, "token": "test-token", "user": "tester"}

    def save_legacy_connection(self):
        secrets_vault.action(self.workspace / "data", {"action": "set", "name": cloud_link.SECRET,
                                                       "value": json.dumps(self.conf)})

    def test_ai_payment_required_explains_how_to_restore_access(self):
        error = urllib.error.HTTPError(self.url, 402, "Payment Required", {}, io.BytesIO(b'{"error":"ai_payment_required"}'))
        with patch.object(cloud_link, "_post", side_effect=error):
            with self.assertRaisesRegex(RuntimeError, "一時停止.*アカウント"):
                cloud_link.ask_ai(self.conf, "first_chat", "hello")

    def test_ai_uses_operation_id_on_the_wire_and_keeps_separate_sends_distinct(self):
        request_id = str(uuid.uuid4())
        with patch("urllib.request.urlopen") as send:
            send.return_value.__enter__.return_value.read.return_value = b'{"text":"ok"}'
            for key in (request_id, request_id, None, None):
                cloud_link.ask_ai(self.conf, "first_chat", "hello", request_id=key)
        requests = [call.args[0] for call in send.call_args_list]
        ids = [dict(req.header_items())["Idempotency-key"] for req in requests]
        self.assertEqual(ids[:2], [request_id, request_id])
        self.assertEqual(len(set(ids)), 3)
        for req in requests:
            self.assertEqual(req.full_url, self.url + "/api/ai")
            self.assertEqual(req.get_header("Authorization"), "Bearer test-token")
            self.assertEqual(json.loads(req.data), {"operation": "first_chat", "input": "hello"})

    def test_ai_expiry_and_lack_of_funds_explain_the_rejection(self):
        for code, message in (("trial_expired", "試用期間"), ("quota_exceeded", "試用枠が足りません"),
                              ("trial_daily_limit", "明日またお使いください"), ("trial_not_open", "AI 付きの有料プランで利用できます"),
                              ("paid_allowance_exceeded", "プランと利用状況")):
            error = urllib.error.HTTPError(self.url, 429, "", {}, io.BytesIO(json.dumps({"error": code}).encode()))
            with self.subTest(code=code), patch.object(cloud_link, "_post", side_effect=error), self.assertRaisesRegex(RuntimeError, message):
                cloud_link.ask_ai(self.conf, "first_chat", "hello")

    def test_high_speed_uses_agent_timeout_and_old_cloud_explains_the_limit(self):
        error = urllib.error.HTTPError(self.url, 400, "", {}, io.BytesIO(b'{"error":"invalid_operation"}'))
        with patch.object(cloud_link, "_post", side_effect=error) as post:
            with self.assertRaisesRegex(RuntimeError, "速度を標準") as rejected:
                cloud_link.ask_ai(self.conf, "agent_step_fast", "hello")
            self.assertNotIsInstance(rejected.exception, cloud_link.Unsupported)
            self.assertEqual(post.call_args.kwargs["timeout"], 200)
            self.assertEqual(post.call_args.args[1]["operation"], "agent_step_fast")

    def test_cloud_chat_keeps_fast_for_tool_calls_in_the_same_turn(self):
        import bridge_ai_agent
        output = [{"type": "function_call", "call_id": "one", "name": "list", "arguments": "{}"}]
        answer = [{"type": "message", "content": [{"type": "output_text", "text": "答え"}]}]
        with patch.object(cloud_link, "ask_ai", side_effect=[
            {"output": output, "usage": {"cost_microusd": 50}},
            {"output": answer, "usage": {"cost_microusd": 75}},
        ]) as ask:
            reply = bridge_ai_agent.run_turn(self.workspace, self.workspace, {}, "質問", key="", relay=self.conf, speed="fast")
        self.assertEqual(reply["text"], "答え")
        self.assertEqual(reply["usage"]["cost_usd"], .000125)
        self.assertEqual([call.args[1] for call in ask.call_args_list], ["agent_step_fast", "agent_step_fast"])

    def test_mobile_relay_preserves_only_recognized_speeds(self):
        import remote
        for speed in ("fast", "default", "unknown"):
            request = remote._post_ok("/api/chat", {"message": "質問", "service_tier": speed, "mode": "auto"})
            self.assertEqual(request["mode"], "safe")
            self.assertEqual(request.get("service_tier"), speed if speed != "unknown" else None)
        self.assertIn("/js/core/chat-options.js", remote.ALLOW_GET)

    def test_missing_trial_consent_points_to_settings(self):
        error = urllib.error.HTTPError(self.url, 403, "", {}, io.BytesIO(b'{"error":"trial_consent_required"}'))
        with patch.object(cloud_link, "_post", side_effect=error), self.assertRaisesRegex(RuntimeError, "プランと利用状況"):
            cloud_link.ask_ai(self.conf, "first_chat", "hello")

    def test_desktop_relay_operations_keep_the_submitted_ids(self):
        import bridge_ai
        import decide
        import os
        import remote
        ids = [str(uuid.uuid4()) for _ in range(3)]
        with patch.object(cloud_link, "_post", return_value={"text": "ok", "choice": "TEST-1"}) as post, \
                patch.object(bridge_ai, "emit"), patch.object(bridge_ai.oneshot, "morning_context", return_value="today"):
            for message, key in zip(("hello", "/morning"), ids):
                body = remote._post_ok("/api/chat", {"message": message, "agent": "bridge-ai", "request_id": key})
                with patch.dict(os.environ, DAYSHIRUBE_AI_REQUEST_ID=body["request_id"]):
                    result = bridge_ai.cloud_chat(self.workspace, self.conf, bridge_ai._load(self.workspace, None), message)
                    self.assertEqual(result, 0)
            with patch.object(decide.codex_api, "openai_key", return_value=(None, None)), patch.object(cloud_link, "load", return_value=self.conf):
                result = decide.next_task(self.workspace, [{"tasks": [{"id": "TEST-1"}]}], "today", request_id=ids[2])
                self.assertEqual(result["choice"], "TEST-1")
            self.assertEqual([call.kwargs["request_id"] for call in post.call_args_list], ids)
            self.assertEqual([call.args[1]["operation"] for call in post.call_args_list], ["first_chat", "morning_plan", "next_task"])

    def test_forget_keeps_key_until_gateway_confirms_revocation(self):
        self.save_legacy_connection()
        for unconfirmed in (OSError("offline"), {}, {"revoked": False}):
            with self.subTest(unconfirmed=unconfirmed), patch.object(cloud_link, "_post") as post:
                if isinstance(unconfirmed, OSError):
                    post.side_effect = unconfirmed
                else:
                    post.return_value = unconfirmed
                with self.assertRaisesRegex(ValueError, "取り消しを確認できません"):
                    cloud_link.forget(self.workspace)
                self.assertEqual(cloud_link.load(self.workspace), self.conf)
        with patch.object(cloud_link, "_post", return_value={"revoked": True}) as post:
            cloud_link.forget(self.workspace)
            post.assert_called_once_with(self.url + "/link/revoke", {}, token="test-token")
        self.assertIsNone(cloud_link.load(self.workspace))

    def test_pairing_stores_expiry_and_public_identifier(self):
        data = {"status": "ok", "token": "test-token", "user": "tester",
                "key_id": "1" * 32, "key_expires": 1_900_000_000}
        with patch.object(cloud_link, "_post", return_value=data):
            self.assertEqual(cloud_link.poll_pairing(self.workspace, self.url, "test-poll"), "ok")
        self.assertEqual(cloud_link.load(self.workspace),
                         {**self.conf, "key_id": data["key_id"], "key_expires": data["key_expires"]})

    def test_ws_rejection_distinguishes_invalid_key_from_unavailable_gateway(self):
        link = cloud_link.CloudLink(self.conf, 8000)
        for status, rejected in (("401 Unauthorized", True), ("503 Service Unavailable", False)):
            with self.subTest(status=status):
                error = relay_link.HandshakeError(f"HTTP/1.1 {status}")
                with patch.object(relay_link, "WS", side_effect=error), self.assertRaises(relay_link.HandshakeError):
                    link.run_once()
                self.assertEqual(link.key_rejected, rejected)

    def test_retry_transient_errors_but_stop_on_rejected_key(self):
        link = cloud_link.CloudLink(self.conf, 8000, log=lambda *_: None)
        failures = [TimeoutError(), relay_link.HandshakeError("HTTP/1.1 503 Service Unavailable"),
                    relay_link.HandshakeError("HTTP/1.1 401 Unauthorized"),
                    AssertionError("Retried a rejected PC key")]
        with patch.object(relay_link, "WS", side_effect=failures), patch.object(link.stop, "wait") as wait:
            link.run()
        self.assertEqual([call.args[0] for call in wait.call_args_list], [2, 4])
        self.assertTrue(link.key_rejected)
        self.assertFalse(link.connected)
        self.assertIn("401", link.error)

    def test_rejected_link_stays_idle_until_key_changes(self):
        import remote

        link = cloud_link.CloudLink(self.conf, 8000, log=lambda *_: None)
        rejected = relay_link.HandshakeError("HTTP/1.1 401 Unauthorized")
        with patch.object(relay_link, "WS", side_effect=rejected), \
                patch.object(link.stop, "wait", side_effect=AssertionError("Unexpected retry")):
            link.run()

        prefs = {"remote": True, "remote_cloud": True}
        updated = {**self.conf, "token": "new-test-token"}
        with patch.dict(remote._BG, httpd=object(), cloud=link, pairing=None), \
                patch.object(remote, "_prefs", return_value=prefs), \
                patch.object(cloud_link, "load", return_value=self.conf) as load, \
                patch.object(cloud_link, "start", return_value=cloud_link.CloudLink(updated, 8000)) as start:
            remote.ensure(self.workspace, 8001)
            start.assert_not_called()
            self.assertTrue(remote._cloud_status(self.workspace)["cloud_key_rejected"])
            load.return_value = updated
            remote.ensure(self.workspace, 8001)
            remote.ensure(self.workspace, 8001)
            start.assert_called_once()
            self.assertTrue(link.stop.is_set())
            self.assertFalse(remote._cloud_status(self.workspace)["cloud_key_rejected"])

    def test_drain_reconnects_at_once_and_answers_on_the_old_link(self):
        import queue
        import threading

        class FakeWS:
            def __init__(self, messages):
                self.inbox, self.sent, self.closed = queue.Queue(), [], threading.Event()
                self.msg_lock = threading.Lock()
                for m in messages:
                    self.inbox.put(m)

            def recv(self):
                m = self.inbox.get(timeout=5)
                if m is None:
                    raise ConnectionError("closed by gateway")
                return m

            def send(self, data, op=None):
                self.sent.append(data)

            def close(self):
                self.closed.set()

        old = FakeWS([(1, json.dumps({"drain": {"reason": "restart"}}).encode())])
        link = cloud_link.CloudLink(self.conf, 8000, log=lambda *_: None)
        with patch.object(relay_link, "WS", return_value=old), \
                patch.object(link, "_forward", return_value=(200, {"Content-Type": "text/plain"}, b"late answer")):
            link.run_once()
            self.assertTrue(link.reconnect_now)
            self.assertFalse(old.closed.is_set())   # still open for answers owed on it
            old.inbox.put((1, json.dumps({"request": {"id": "r1", "method": "GET", "requestTarget": "/x"}}).encode()))
            for _ in range(50):
                if len(old.sent) >= 2:
                    break
                threading.Event().wait(0.05)
            self.assertEqual(json.loads(old.sent[0])["response"]["requestId"], "r1")
            self.assertEqual(old.sent[1], b"late answer")
            old.inbox.put(None)
            self.assertTrue(old.closed.wait(5))

    def test_reconnect_now_skips_the_backoff(self):
        link = cloud_link.CloudLink(self.conf, 8000, log=lambda *_: None)
        calls = []

        def once():
            calls.append(1)
            if len(calls) == 1:
                link.reconnect_now = True
                return
            link.stop.set()

        with patch.object(link, "run_once", side_effect=once), patch.object(link.stop, "wait", wraps=link.stop.wait) as waits:
            link.run()
        self.assertEqual(len(calls), 2)
        self.assertEqual(waits.call_count, 1)   # only after the second (ordinary) attempt

if __name__ == "__main__":
    unittest.main()
