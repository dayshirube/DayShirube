"""No real tokens, vault or agent calls."""
from pathlib import Path
import secrets
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import chat_approve
import journal_store
import secrets_vault as vault


class CredentialTest(unittest.TestCase):
    def setUp(self):
        self.values = [prefix + secrets.token_hex(16) for prefix in
                       ("sk_live_", "rk_live_", "whsec_", "sk_test_", "rk_test_", "sk-proj-")]

    def test_shared_patterns(self):
        text = " ".join("鍵は" + v for v in self.values)
        self.assertEqual(len(vault.find_raw(text)), len(self.values))
        expected = " ".join(["鍵は[REDACTED]"] * len(self.values))
        self.assertEqual(vault.redact(text), expected)
        self.assertEqual(vault.redact(expected), expected)
        with patch.object(vault, "_save") as save, patch.object(vault, "_read", return_value={}):
            import tempfile
            with tempfile.TemporaryDirectory() as temp:
                body, moved = vault.mask_text(Path(temp), text)
            self.assertEqual(len(moved), len(self.values))
            save.assert_called_once()
        for val in self.values:
            self.assertNotIn(val, body)
            self.assertNotIn(val, chat_approve._mask(val))
        keep = "🔒『決済用』 ch_abc pi_123 po_456 task-" + "a"*30
        self.assertEqual(vault.redact(keep), keep)

    def test_environment(self):
        env = dict(PATH="/bin", STRIPE_SECRET_KEY="short", stripe_webhook_secret="another",
                   ALIAS=self.values[0], STRIPE_ACCOUNT="acct_123", DAYSHIRUBE_CHAT_JOB="test")
        self.assertEqual(vault.agent_env(env), dict(PATH="/bin", STRIPE_ACCOUNT="acct_123",
                                                   DAYSHIRUBE_CHAT_JOB="test"))
        self.assertIn("STRIPE_SECRET_KEY", env)

    def test_proposal_and_screen(self):
        row = dict(id="a", status="pending", date="2027-02-01", dr="通信費", cr="普通預金",
                   tax="out", amount=150, history=[dict(by="ai", at="1")])
        for val in self.values:
            for reviewed in (True, False):
                with self.assertRaises(PermissionError) as err:
                    journal_store._check("2027-02", None, dict(entries=[dict(row,memo=val)]), reviewed)
                self.assertNotIn(val, str(err.exception))
        journal_store._check("2027-02", None, dict(entries=[dict(row, memo="Stripe入金 po_123")]), False)
