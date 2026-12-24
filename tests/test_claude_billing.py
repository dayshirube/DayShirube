from pathlib import Path
import datetime as dt
import json
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import claude_billing as billing
import notification_history as history
import spare_queue

PLAN = {"loggedIn": True, "authMethod": "claude.ai", "apiProvider": "firstParty", "subscriptionType": "max", "email": "user@example.com"}
CONSOLE = {"loggedIn": True, "authMethod": "oauth_token", "apiProvider": "firstParty"}


class ClaudeBillingTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.folder = Path(temp.name)
        self.path = self.folder / "claude_limits.json"

    def notices(self):
        return [x for x in history.status(self.folder)["items"] if x["kind"] == billing.KIND]

    def detect(self, auth, source="none", env=None):
        done = subprocess.CompletedProcess([], 0, json.dumps(auth), "")
        with patch.object(billing.subprocess, "run", return_value=done):
            return billing.detect(source, "claude", env or {})

    def test_console_sign_in_is_not_the_plan(self):
        self.assertEqual(self.detect(PLAN), "subscription")
        self.assertEqual(self.detect(CONSOLE), "api")
        self.assertEqual(self.detect(CONSOLE, env={"CLAUDE_CODE_OAUTH_TOKEN": "x"}), "subscription")
        self.assertEqual(self.detect(PLAN, source="ANTHROPIC_API_KEY"), "api")
        self.assertIsNone(self.detect({"loggedIn": False}))
        with patch.object(billing.subprocess, "run", side_effect=OSError):
            self.assertIsNone(billing.detect("none", "claude", {}))

    def test_switch_warns_once_and_adds_up_the_cost_until_the_plan_is_back(self):
        self.path.write_text('{"billing": "subscription", "unifiedWindows": {"five_hour": {"utilization": 0.3}}}')
        self.assertIsNone(billing.add_cost(self.path, 1))
        for _ in range(2):
            data = billing.record(self.path, "api", self.folder, source="none")
        self.assertTrue(data["payg_since"])
        self.assertEqual(len(self.notices()), 1)
        billing.add_cost(self.path, 0.5)
        self.assertEqual(billing.add_cost(self.path, 0.25)["payg_cost"], 0.75)
        self.assertIsNone(spare_queue.claude_quota(data, 0))
        # An unreadable sign-in keeps what is known.
        self.assertEqual(billing.record(self.path, None, self.folder)["billing"], "api")
        data = billing.record(self.path, "subscription", self.folder)
        self.assertNotIn("payg_since", data)
        self.assertIn("five_hour", data["unifiedWindows"])

    def test_an_api_key_from_the_start_is_not_a_switch(self):
        data = billing.record(self.path, "api", self.folder, source="ANTHROPIC_API_KEY")
        self.assertNotIn("payg_since", data)
        self.assertEqual(self.notices(), [])

    def test_guard_stops_before_the_first_reply_until_someone_agrees(self):
        self.path.write_text('{"billing": "subscription"}')
        with patch.object(billing, "auth_status", return_value=CONSOLE):
            for _ in range(2):
                with self.assertRaises(billing.NeedsConsent):
                    billing.guard(self.path, self.folder, "claude", {})
            billing.accept(self.path)
            billing.guard(self.path, self.folder, "claude", {})
        with patch.object(billing, "auth_status", return_value=PLAN):
            billing.guard(self.path, self.folder, "claude", {})
        with patch.object(billing, "auth_status", return_value=CONSOLE), self.assertRaises(billing.NeedsConsent):
            billing.guard(self.path, self.folder, "claude", {})   # a later switch asks again
        with patch.object(billing, "auth_status", return_value=None):   # unreadable: the last known answer holds
            self.assertRaises(billing.NeedsConsent, billing.guard, self.path, self.folder, "claude", {})

    def test_guard_lets_plans_and_api_key_users_through(self):
        for auth in (PLAN, None):
            with patch.object(billing, "auth_status", return_value=auth):
                billing.guard(self.path, self.folder, "claude", {})
        self.path.write_text('{"billing": "api"}')
        with patch.object(billing, "auth_status", return_value=CONSOLE):
            billing.guard(self.path, self.folder, "claude", {})

    def test_cost_by_day_also_without_a_switch(self):
        self.path.write_text('{"billing": "api", "payg_days": {"2025-01-01": 9}}')
        day = dt.date(2026, 1, 31)
        billing.add_cost(self.path, 1.5, day)
        data = billing.add_cost(self.path, 0.5, day)
        self.assertEqual(data["payg_days"], {"2026-01-31": 2.0})
        self.assertNotIn("payg_cost", data)

    def login(self, auth, now="2026-01-10T00:00:00+00:00"):
        with patch.object(billing, "auth_status", return_value=auth):
            return billing.check_login(self.path, self.folder, "claude", {}, dt.datetime.fromisoformat(now))

    def notices_of_login(self):
        return [x for x in history.status(self.folder)["items"] if x["kind"] == billing.LOGIN_KIND]

    def test_a_lost_sign_in_is_told_once(self):
        self.login(PLAN)
        for _ in range(2):
            data = self.login({"loggedIn": False})
        self.assertEqual(data["login"]["state"], "out")
        self.assertEqual(len(self.notices_of_login()), 1)
        self.assertEqual(self.login(PLAN)["login"]["state"], "in")

    def test_expiry_is_told_once_within_three_days(self):
        plan = {**PLAN, "loginExpiresAt": "2026-01-20T00:00:00.000Z"}
        self.login(plan)
        self.assertEqual(self.notices_of_login(), [])
        self.login(plan, "2026-01-18T00:00:00+00:00")
        self.login(plan, "2026-01-18T00:05:00+00:00")
        self.assertEqual(len(self.notices_of_login()), 1)

    def test_never_signed_in_or_unreadable_says_nothing(self):
        self.login({"loggedIn": False})
        self.login(None)
        self.assertEqual(self.notices_of_login(), [])

    def test_startup_check_finds_the_switch(self):
        self.login(PLAN)
        data = self.login(CONSOLE)
        self.assertTrue(billing.needs_consent(data))
        self.assertEqual((len(self.notices()), len(self.notices_of_login())), (1, 0))


class ChatStartTest(unittest.TestCase):
    def test_a_chat_does_not_start_claude_before_the_answer(self):
        import tasks
        with tempfile.TemporaryDirectory() as path:
            root = Path(path)
            (root / "limits.json").write_text('{"billing": "subscription"}')
            with patch.multiple(tasks, CLAUDE_LIMITS=root / "limits.json", GEN=root, CHAT_JOBS={}, _claude_bin=lambda: "claude"), \
                 patch.object(billing, "auth_status", return_value=CONSOLE), \
                 patch.object(tasks, "_chat_require_slot", side_effect=AssertionError("went on")):
                with self.assertRaises(billing.NeedsConsent):
                    tasks.chat_start("hello", None, None, "safe", agent="claude")
                self.assertIsNone(tasks._claude_bin_for_extras())
                self.assertEqual(tasks.CHAT_JOBS, {})
                with self.assertRaisesRegex(AssertionError, "went on"):   # other AIs are not held up
                    tasks.chat_start("hello", None, None, "safe", agent="codex")


if __name__ == "__main__":
    unittest.main()
