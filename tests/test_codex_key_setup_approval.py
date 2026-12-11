"""Check the observed App Server approval without opening the connector."""

import io
import json
from pathlib import Path
import sys
import unittest
from unittest.mock import Mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import codex_chat


class KeySetupApprovalTest(unittest.TestCase):
    def exchange(self, approval, *, request=None, metadata=None, started=True, blocked=None,
                 form=False, origin="setup", resource_uri=codex_chat.OPENAI_KEY_FORM_URI):
        context = {"threadId": "test-thread", "turnId": "test-turn"}
        params = {
            **context,
            "serverName": "codex_apps",
            "mode": "form",
            "requestedSchema": {"type": "object", "properties": {}},
            "_meta": {
                "codex_approval_kind": "mcp_tool_call",
                "source": "connector",
                "connector_id": "connector_2de447f3f15448ebab48783d7e4f5d81",
                "tool_name": "openai_platform.open_codex_api_key_setup",
                "persist": ["session", "always"],
                "tool_params_display": "not shown in the chat approval",
                **(metadata or {}),
            },
            **(request or {}),
        }
        item = {
            "type": "mcpToolCall",
            "id": "setup",
            "server": "codex_apps",
            "tool": "openai_platform.open_codex_api_key_setup",
        }
        packets = [
            {"id": 1, "result": {}},
            {"id": 2, "result": {"thread": {"id": "test-thread"}}},
            {"id": 3, "result": {"turn": {"id": "test-turn"}}},
        ]
        if started:
            packets.append({"method": "item/started", "params": {**context, "item": item}})
        packets.extend([
            {"id": 4, "method": "mcpServer/elicitation/request", "params": params},
            {"method": "item/completed", "params": {**context, "item": {
                **item, "status": "completed",
                "appContext": {"connectorId": codex_chat.OPENAI_PLATFORM_CONNECTOR,
                               "resourceUri": resource_uri},
                "result": {"structuredContent": {"mode": "codex_target_selection", "api_key_name": "Test"}},
            }}},
            {"method": "turn/completed", "params": {
                **context, "turn": {"id": "test-turn", "status": "completed"},
            }},
        ])
        if form:
            packets.extend([
                {"id": codex_chat.KEY_FORM_READ, "result": {"originCallId": origin, "contents": [{
                    "uri": codex_chat.OPENAI_KEY_FORM_URI, "mimeType": "text/html", "text": "<p>Official form</p>",
                }]}},
                {"id": codex_chat.KEY_FORM_TARGETS, "result": {
                    "structuredContent": {"organizations": [{"title": "Test organization"}]},
                }},
            ])
        proc = Mock()
        proc.stdout = io.StringIO("".join(json.dumps(packet) + "\n" for packet in packets))
        result = list(codex_chat.events(proc, approval, cwd=Path("/example"), session=None, model=None,
                                        effort=None, message="Open the key setup", images=[], blocked=blocked,
                                        show_key_form=form))
        self.assertEqual(result[-1]["type"], "turn.completed")
        app_replies = [json.loads(call.args[0]) for call in proc.stdin.write.call_args_list]
        if form:
            return result, [reply for reply in app_replies if reply.get("method", "").startswith("mcpServer/")]
        return next(reply for reply in app_replies if reply.get("id") == 4)

    def test_only_current_explicit_approval_is_returned(self):
        for behavior, decision, content in (("allow", "accept", {}), ("deny", "decline", None)):
            with self.subTest(behavior=behavior):
                approval = Mock()
                approval.request.return_value = {"behavior": behavior}
                self.assertEqual(self.exchange(approval)["result"], {"action": decision, "content": content})
                approval.request.assert_called_once_with("OpenAI Platform", {"path": "OpenAI API key setup"})

    def test_does_not_request_other_approvals_or_collect_form_values(self):
        for options in (
            {"metadata": {"tool_name": "openai_platform.create_encrypted_openai_api_key"}},
            {"metadata": {"connector_id": "other"}},
            {"request": {"serverName": "other"}},
            {"request": {"requestedSchema": {"type": "object", "properties": {"key": {"type": "string"}}}}},
            {"started": False},
        ):
            with self.subTest(options=options):
                approval = Mock()
                self.assertEqual(self.exchange(approval, **options)["error"]["code"], -32601)
                approval.request.assert_not_called()

    def test_declines_without_active_permission_or_if_blocked(self):
        for approval, options in (
            (None, {}),
            (Mock(), {"request": {"turnId": "another-turn"}}),
            (Mock(), {"blocked": lambda _event: "blocked"}),
        ):
            with self.subTest(options=options):
                self.assertEqual(self.exchange(approval, **options)["result"], {"action": "decline", "content": None})
                if approval:
                    approval.request.assert_not_called()

    def test_fetches_bound_form_and_read_only_targets_before_completing(self):
        approval = Mock()
        approval.request.return_value = {"behavior": "allow"}
        events, requests = self.exchange(approval, form=True)
        self.assertEqual([r["method"] for r in requests], ["mcpServer/resource/read", "mcpServer/tool/call"])
        self.assertEqual(requests[0]["params"]["originCallId"], "setup")
        self.assertEqual(requests[1]["params"]["tool"], codex_chat.OPENAI_KEY_TARGETS)
        self.assertEqual(events[-2], {"type": "openai.key_form", "html": "<p>Official form</p>",
                                     "output": {"mode": "codex_target_selection", "api_key_name": "Test"},
                                     "targets": [{"title": "Test organization"}]})

    def test_does_not_return_unapproved_or_unbound_html(self):
        approval = Mock()
        approval.request.return_value = {"behavior": "allow"}
        events, requests = self.exchange(approval, form=True, origin="another-call")
        self.assertEqual([r["method"] for r in requests], ["mcpServer/resource/read"])
        self.assertEqual(events[-2], {"type": "openai.key_form"})
        events, requests = self.exchange(approval, form=True, resource_uri="ui://other")
        self.assertFalse(requests)
        self.assertIn({"type": "openai.key_form"}, events)
        approval.request.return_value = {"behavior": "deny"}
        events, requests = self.exchange(approval, form=True)
        self.assertFalse(requests)
        self.assertTrue(all(e["type"] != "openai.key_form" for e in events))


if __name__ == "__main__":
    unittest.main()
