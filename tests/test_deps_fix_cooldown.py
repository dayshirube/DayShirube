"""deps.py: 脆弱性の修正版は待ち期間（COOLDOWN_DAYS）を飛ばし、それより新しい版は待つ。"""
import datetime as dt
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import deps  # noqa: E402


def _meta(ages: dict, deprecated=()):
    now = dt.datetime.now(dt.timezone.utc)
    return {"versions": {v: ({"deprecated": "bad"} if v in deprecated else {}) for v in ages},
            "time": {v: (now - dt.timedelta(days=d)).isoformat().replace("+00:00", "Z") for v, d in ages.items()}}


class FixCooldownTest(unittest.TestCase):
    def test_without_vuln_new_versions_wait(self):
        tg = deps.npm_targets(_meta({"1.0.0": 90, "1.0.1": 2}), "1.0.0")
        self.assertIsNone(tg["same"])
        self.assertEqual([h["version"] for h in tg["held"]], ["1.0.1"])
        self.assertEqual(tg["held"][0]["age"] + tg["held"][0]["days_left"], deps.COOLDOWN_DAYS)

    def test_fix_version_skips_cooldown_but_newer_waits(self):
        meta = _meta({"1.0.0": 90, "1.0.1": 2, "1.0.2": 1})
        tg = deps.npm_targets(meta, "1.0.0", vulns=[{"id": "X", "fixed": "1.0.1", "fixed_all": ["1.0.1"]}])
        self.assertEqual((tg["fix"], tg["same"]), ("1.0.1", "1.0.1"))
        self.assertEqual([h["version"] for h in tg["held"]], ["1.0.2"])

    def test_fix_uses_smallest_release_covering_all_vulns(self):
        meta = _meta({"2.0.0": 90, "2.0.2": 3, "2.0.3": 1, "3.0.0": 1})
        vulns = [{"id": "A", "fixed_all": ["1.9.9", "2.0.1"]}, {"id": "B", "fixed_all": ["2.0.2", "3.0.0"]}]
        self.assertEqual(deps.fix_version(meta, "2.0.0", vulns), "2.0.2")

    def test_deprecated_fix_is_not_used(self):
        meta = _meta({"1.0.0": 90, "1.0.1": 2, "1.0.2": 1}, deprecated={"1.0.1"})
        tg = deps.npm_targets(meta, "1.0.0", vulns=[{"id": "X", "fixed_all": ["1.0.1"]}])
        self.assertEqual(tg["fix"], "1.0.2")

    def test_no_fix_released_keeps_waiting(self):
        tg = deps.npm_targets(_meta({"1.0.0": 90, "1.0.1": 2}), "1.0.0", vulns=[{"id": "X", "fixed_all": []}])
        self.assertIsNone(tg["fix"])
        self.assertIsNone(tg["same"])


if __name__ == "__main__":
    unittest.main()
