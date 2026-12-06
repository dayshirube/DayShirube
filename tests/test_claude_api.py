"""tools/claude_api.py（秘書のループの項目 ⇔ Claude の Messages API）の変換。ネットワークは使わない。"""
import json
import sys
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "tools"))
import bridge_ai_agent as agent  # noqa: E402
import claude_api  # noqa: E402


class ToMessagesTest(unittest.TestCase):
    def test_tool_round_trip_and_images(self):
        items = [
            {"role": "user", "content": "今日の予定は？"},
            {"type": "reasoning", "id": "rs_1"},   # OpenAI 固有の項目は渡さない
            {"type": "function_call", "call_id": "c1", "name": "tasks", "arguments": json.dumps({"args": "summary"})},
            {"type": "function_call", "call_id": "c2", "name": "read", "arguments": json.dumps({"path": "a.png"})},
            {"type": "function_call_output", "call_id": "c1", "output": "要約"},
            {"type": "function_call_output", "call_id": "c2", "output": "画像"},
            {"role": "user", "content": [{"type": "input_text", "text": "開いた画像"},
                                         {"type": "input_image", "image_url": "data:image/png;base64,AAAA", "detail": "auto"}]},
        ]
        m = claude_api.to_messages(items)
        self.assertEqual([x["role"] for x in m], ["user", "assistant", "user"])
        self.assertEqual([b["type"] for b in m[1]["content"]], ["tool_use", "tool_use"])
        self.assertEqual(m[1]["content"][0]["input"], {"args": "summary"})
        # 1つの user の中は、道具の結果が先・画像と文章があと
        self.assertEqual([b["type"] for b in m[2]["content"]], ["tool_result", "tool_result", "text", "image"])
        self.assertEqual(m[2]["content"][3]["source"], {"type": "base64", "media_type": "image/png", "data": "AAAA"})

    def test_empty_and_bad_inputs(self):
        self.assertEqual(claude_api.to_messages([]), [])
        m = claude_api.to_messages([{"role": "user", "content": "  "}, {"role": "user", "content": "やあ"},
                                    {"type": "message", "role": "assistant", "content": [{"type": "output_text", "text": ""}]},
                                    {"type": "function_call", "call_id": "c", "name": "list", "arguments": "{壊れた"}])
        self.assertEqual(m[0], {"role": "user", "content": [{"type": "text", "text": "やあ"}]})   # 空の文章は送らない
        self.assertEqual(m[1]["content"][0]["input"], {})                                         # 壊れた引数は空にする

    def test_text_message_becomes_assistant_text(self):
        m = claude_api.to_messages([{"role": "user", "content": "a"},
                                    {"type": "message", "role": "assistant", "content": [{"type": "output_text", "text": "返事"}]},
                                    {"role": "user", "content": "b"}])
        self.assertEqual([x["role"] for x in m], ["user", "assistant", "user"])
        self.assertEqual(m[1]["content"], [{"type": "text", "text": "返事"}])


class ToolsAndOutputTest(unittest.TestCase):
    def test_tools_use_the_same_definitions_as_openai(self):
        t = claude_api.to_tools(agent.TOOLS + [agent.WEB], "claude-sonnet-5-5")
        self.assertEqual(len(t), len(agent.TOOLS) + 1)   # 道具の数がずれない
        self.assertTrue(all("input_schema" in x for x in t[:-1]))
        self.assertEqual(t[-1]["type"], "web_search_20260209")
        self.assertEqual(claude_api.to_tools([agent.WEB], "claude-haiku-5-5")[0]["type"], "web_search_20250305")

    def test_output_merges_text_and_maps_calls(self):
        out = claude_api.to_output([
            {"type": "thinking", "thinking": ""},
            {"type": "text", "text": "調べます。"},
            {"type": "server_tool_use", "id": "s1", "name": "web_search", "input": {"query": "法改正"}},
            {"type": "web_search_tool_result", "tool_use_id": "s1", "content": []},
            {"type": "text", "text": "結果は"}, {"type": "text", "text": "こうです。"},
            {"type": "tool_use", "id": "t1", "name": "read", "input": {"path": "a"}},
        ])
        self.assertEqual([o["type"] for o in out], ["message", "web_search_call", "message", "function_call"])
        self.assertEqual(out[1]["action"]["query"], "法改正")
        self.assertEqual(out[2]["content"][0]["text"], "結果はこうです。")   # 引用で分かれた文章は1つにする
        self.assertEqual((out[3]["call_id"], json.loads(out[3]["arguments"])), ("t1", {"path": "a"}))


class CallTest(unittest.TestCase):
    def body(self):
        return {"model": "claude-haiku-5-5", "instructions": "ルール\n# 今\n2026-12-06", "input": [{"role": "user", "content": "やあ"}],
                "tools": agent.TOOLS, "reasoning": {"effort": "low"}}

    def test_usage_matches_openai_shape_and_cost_is_consistent(self):
        sent = []

        def post(req):
            sent.append(req)
            return {"content": [{"type": "text", "text": "はい"}], "stop_reason": "end_turn",
                    "usage": {"input_tokens": 100, "output_tokens": 10, "cache_read_input_tokens": 1000, "cache_creation_input_tokens": 40}}
        with mock.patch.object(claude_api, "_post", post):
            r = claude_api.call(self.body())
        self.assertEqual(sent[0]["system"][0]["cache_control"], {"type": "ephemeral"})   # 前半だけキャッシュの目印
        self.assertNotIn("cache_control", sent[0]["system"][1])
        self.assertEqual(sent[0]["output_config"], {"effort": "low"})
        u = r["usage"]
        self.assertEqual((u["input_tokens"], u["input_tokens_details"]["cached_tokens"], u["output_tokens"]), (100 + 50 + 1000, 1000, 10))
        # 代金 = 入力 150×0.10 + キャッシュ読み込み 1000×0.01 + 出力 10×0.50（100万トークンあたり）
        cost = agent.cost_usd("claude-haiku-5-5", {"input_tokens": u["input_tokens"], "cached_tokens": 1000, "output_tokens": 10})
        self.assertAlmostEqual(cost, (150 * 0.10 + 1000 * 0.01 + 10 * 0.50) / 1e6, places=6)

    def test_pause_turn_continues_and_sums_usage(self):
        replies = [{"content": [{"type": "server_tool_use", "id": "s", "name": "web_search", "input": {"query": "q"}}], "stop_reason": "pause_turn",
                    "usage": {"input_tokens": 10, "output_tokens": 1}},
                   {"content": [{"type": "text", "text": "答え"}], "stop_reason": "end_turn", "usage": {"input_tokens": 20, "output_tokens": 2}}]
        with mock.patch.object(claude_api, "_post", side_effect=replies) as p:
            r = claude_api.call(self.body())
        self.assertEqual(p.call_count, 2)
        self.assertEqual(r["usage"]["input_tokens"], 30)
        self.assertEqual([o["type"] for o in r["output"]], ["web_search_call", "message"])


if __name__ == "__main__":
    unittest.main()
