"""Verify the rule profiles used by interactive and one-shot requests."""
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))


class RuleReaders(unittest.TestCase):
    def test_rule_readers(self):
        import bridge_ai_agent
        import oneshot
        for mode in ("records", "core", "full"):
            text = bridge_ai_agent.bridge_rules(mode)
            self.assertIn("権限とデータの保護", text)
            self.assertIn("タスクのスキーマ", text)
            self.assertEqual("## 時間割の組み方" in text, mode != "records")
        self.assertIn("## チーム運営", bridge_ai_agent.bridge_rules("full"))
        self.assertIn("## 時間割の組み方", oneshot._rules())
        self.assertIn("## 棚卸", oneshot._rules())
