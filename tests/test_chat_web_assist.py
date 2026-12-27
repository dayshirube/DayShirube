"""Real screen calls, synthetic page and approval responses."""
import unittest
from test_chat_screen import FakeApprovals, answer_soon, chat_screen, chat_approve


class BrowserConsent(unittest.TestCase):
    url = "https://example.org"

    def test_approval_contains_only_visible_web_fields(self):
        events = []
        approvals = chat_approve.Approvals(events.append)
        self.addCleanup(approvals.close)
        approvals.agent_label = "Codex"
        approvals.on_request = lambda: approvals.answer(events[-1]["id"], False)
        args = {"op": "web-fill", "url": self.url, "purpose": "Find a book",
                "target": {"ref": 3, "text": "Find · book"}, "value": "A ← B"}
        self.assertEqual(chat_screen.call(approvals, args), chat_screen.REFUSED)
        card = events[0]
        self.assertEqual(card["agent_label"], "Codex")
        self.assertEqual(card["note"], "Find a book")
        self.assertEqual(card["web"], {"op": "web-fill", "url": self.url, "target": "Find · book", "value": "A ← B"})
        self.assertFalse(any(e["k"] == "screen-web" for e in events))

    def test_purpose_is_not_sent_to_the_site(self):
        approvals = FakeApprovals()
        self.ask(approvals, {"op": "web-open", "url": self.url, "purpose": "Find a book"})
        self.assertNotIn("purpose", approvals.events[-1])

    def test_registered_and_scoped(self):
        tool = chat_approve._McpHandler._call(None, {"method": "tools/list"}, screen=True)["tools"][0]
        self.assertIn("web-look", tool["inputSchema"]["properties"]["op"]["enum"])
        approvals = FakeApprovals()
        self.assertTrue(chat_screen.consent(approvals))
        approvals.allow = False
        self.assertEqual(chat_screen.call(approvals, {"op":"web-look", "url":self.url}), chat_screen.REFUSED)
        self.assertFalse(approvals.events)

    def ask(self, approvals, op):
        answer_soon(approvals, {"screen":"shown"}, "screen-web")
        return chat_screen.call(approvals, op)

    def test_reading_a_site_is_approved_once_per_request(self):
        look = {"op":"web-look", "url":self.url}
        for first in (look, {"op":"web-open", "url":self.url + "/read"}):
            approvals = FakeApprovals()
            self.assertIn("shown", self.ask(approvals, first))
            approvals.allow = False   # any further card would be refused
            for _ in range(2):
                self.assertIn("shown", self.ask(approvals, look))
            self.assertEqual(approvals.asked.count("Web"), 1)
            # Another site, a new address and a change still ask.
            for op in [{"op":"web-look", "url":"https://www.example.org"},
                       {"op":"web-open", "url":self.url + "/other"},
                       {"op":"web-fill", "url":self.url, "target":{"ref":3,"text":"Search"}, "value":"test"},
                       {"op":"web-review", "url":self.url, "target":{"ref":2,"text":"Send"}}]:
                self.assertEqual(chat_screen.call(approvals, op), chat_screen.REFUSED)
            self.assertEqual(approvals.asked.count("Web"), 5)
            # The next request starts without it.
            self.assertEqual(chat_screen.call(FakeApprovals(allow=False), look), chat_screen.REFUSED)

    def test_a_refusal_or_another_approval_does_not_allow_reading(self):
        look = {"op":"web-look", "url":self.url}
        approvals = FakeApprovals(allow=False)
        self.assertEqual(chat_screen.call(approvals, {"op":"web-open", "url":self.url}), chat_screen.REFUSED)
        approvals.allow = True
        self.ask(approvals, {"op":"web-fill", "url":self.url, "target":{"ref":3,"text":"Search"}, "value":"test"})
        approvals.allow = False
        self.assertEqual(chat_screen.call(approvals, look), chat_screen.REFUSED)

    def test_web_actions_need_permission(self):
        approvals = FakeApprovals()
        for op in [{"op":"web-open", "url":self.url + "/read"},
                   {"op":"web-look", "url":self.url},
                   {"op":"web-fill", "url":self.url, "target":{"ref":3,"text":"Search"}, "value":"test"},
                   {"op":"web-review", "url":self.url, "target":{"ref":2,"text":"Send"}}]:
            answer_soon(approvals, {"screen":"shown"}, "screen-web")
            self.assertIn("shown", chat_screen.call(approvals, op))
            self.assertEqual(approvals.events[-1]["op"], op["op"])
        self.assertEqual(approvals.asked.count("Web"), 3, "opening covers the read that follows")

    def test_chrome_open_does_not_grant_read_access(self):
        approvals = FakeApprovals()
        op = {"op":"chrome-open", "url":self.url + "/access"}
        self.ask(approvals, op)
        self.assertIsNone(chat_screen.web.reads(op))
        approvals.allow = False
        for action in [op, {"op":"web-look","url":self.url}]:
            self.assertEqual(chat_screen.call(approvals, action), chat_screen.REFUSED)
        for end in ["?query", "#private"]:
            with self.assertRaises(ValueError):
                chat_screen.call(approvals, {**op, "url": op["url"] + end})

    def test_chrome_guidance_is_not_click_or_search_permission(self):
        approvals = FakeApprovals()
        args = {"op":"chrome-guide","url":self.url,"steps":["Windows","検索欄"]}
        self.ask(approvals,args)
        self.assertEqual(approvals.events[-1]["op"],"chrome-guide")
        self.assertIsNone(chat_screen.web.reads(args))
        self.assertEqual(chat_screen.web.approval(args)["web"]["target"],"Windows → 検索欄")
        approvals.allow = False
        for op in ["chrome-browse","chrome-guide"]:
            self.assertEqual(chat_screen.call(approvals,{**args,"op":op}),chat_screen.REFUSED)
        for changes in [{"steps":[]},{"value":"hello"},{"steps":["password"]},{"steps":["x"]*5}]:
            with self.assertRaises(ValueError):
                chat_screen.call(approvals,{**args,**changes})

    def test_chrome_batch_never_reuses_web_consent(self):
        approvals = FakeApprovals()
        self.ask(approvals, {"op":"web-look", "url":self.url})
        op = {"op":"chrome-browse", "url":self.url, "value":"help", "steps":["Windows", "Guide"]}
        self.ask(approvals, op)
        self.assertEqual(approvals.events[-1]["steps"], op["steps"])
        self.assertEqual(chat_screen.web.approval(op)["web"]["target"], "Windows → Guide")
        approvals.allow = False
        self.assertEqual(chat_screen.call(approvals, op), chat_screen.REFUSED)
        for changes in ({"steps":["x"]*5}, {"steps":None}, {"value":"123456"}, {"value":"person@example.org"}, {"url":self.url+"/page"}):
            with self.assertRaises(ValueError):
                chat_screen.call(approvals, {**op, **changes})

    def test_invalid_requests_stop_before_approval(self):
        approvals = FakeApprovals()
        invalid = [{"op":"web-open","url":x} for x in (
            "http://example.org", "https://127.0.0.1", "https://localhost", "javascript:1",
            "https://example.org@example.com", "https://0x7f.1", "https://example.org\\@localhost",
            "https://example.org:9000", "https://example.local", "https://example.org/?token=abc")]
        invalid += [{"op":"web-look", "url":self.url, "tabs":["X"]},
                    {"op":"web-fill", "url":self.url,"value":"test","target":{"selector":"body"}},
                    {"op":"web-review", "url":self.url,"target":{"ref":True,"text":"OK"}}]
        for value in ("123456", "one  two", "x" * 155, "[REDACTED]"):
            invalid.append({"op":"web-fill", "url":self.url, "target":{"ref":1, "text":"Search"}, "value":value})
        for args in invalid:
            with self.subTest(args=args), self.assertRaises(ValueError):
                chat_screen.call(approvals, args)
        self.assertEqual(approvals.asked, [])
