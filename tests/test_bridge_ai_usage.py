"""設定の用途別内訳とチャットの月枠は同じ記録から計算する。"""
import datetime as dt
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import bridge_ai_quota as quota
import oneshot


class MonthlyUsageTest(unittest.TestCase):
    def test_groups_use_recorded_costs_and_match_quota(self):
        with tempfile.TemporaryDirectory() as directory:
            ws = Path(directory)
            when = dt.datetime(2026, 12, 1, 0, 30)
            ended = when.astimezone(dt.timezone.utc).isoformat()
            session = {"end": ended, "mtok": {"test-model": [1000000, 0, 0, 0]}}
            for job, cost in [("morning", 1), ("route", 0.5), ("chat-title", 0.25), ("future-job", 0.25)]:
                oneshot.record(ws / ".bridge", {"at": when.isoformat(), "job": job, "cost": cost})
            oneshot.record(ws / ".bridge", {"at": "2026-11-30T12:00:00", "job": "answer", "cost": 99})
            prices = {"test-model": [2, 0, 0, 0]}
            with patch.object(quota, "this_month", return_value="2026-12"), \
                 patch("codex_stats.sessions", return_value=([session], None)):
                usage = quota.monthly_usage(ws, prices)
                self.assertEqual(usage["total"], quota.spent(ws, prices))
                self.assertEqual(usage["total"], 4)
                self.assertEqual([(g["purpose"], g["count"], g["cost"]) for g in usage["groups"]],
                                 [("agent", 1, 2), ("morning", 1, 1), ("assistant", 2, 0.75), ("other", 1, 0.25)])
                status = quota.status({"bridge_ai_quota": {"monthly_usd": 5}}, usage["total"])
                self.assertEqual(status["remaining_pct"], 20)
