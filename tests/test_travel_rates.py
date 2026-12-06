"""旅行の為替履歴は日付と通貨を保ち、通信できない日も前回の観測値を使う。"""
from datetime import datetime, timedelta, timezone
from io import BytesIO
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.parse import parse_qs, urlparse

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import travel_rates


class TravelRatesTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.workspace = Path(temp.name)
        now = datetime.now(timezone.utc)
        self.latest = (now.date() - timedelta(days=1)).isoformat()
        self.earliest = (now.date() - timedelta(days=4)).isoformat()
        self.rows = [
            {"date": self.latest, "rate": 175.2, "base": "EUR", "quote": "JPY"},
            {"date": self.earliest, "rate": 174.9, "base": "EUR", "quote": "JPY"},
        ]

    def fetch(self, rows=None):
        fixture = self.rows if rows is None else rows
        with patch.object(travel_rates, "urlopen", return_value=BytesIO(json.dumps(fixture).encode())) as request:
            result = travel_rates.lookup(self.workspace, "eur")
        url = urlparse(request.call_args.args[0].full_url)
        query = parse_qs(url.query)
        self.assertEqual(url.hostname, "api.frankfurter.dev")
        self.assertEqual(query["base"], ["EUR"])
        self.assertEqual(query["quotes"], ["JPY"])
        self.assertEqual(set(query), {"base", "quotes", "from", "to"})
        return result

    def test_observation_dates_quote_direction_and_cached_result(self):
        rows = self.rows + [
            dict(self.rows[0], base="JPY", quote="EUR", rate=0.006),
            dict(self.rows[1], rate=-1), dict(self.rows[1], rate=float("inf")),
            dict(self.rows[0], date="明日"), dict(self.rows[1], date="1999-12-31"),
        ]
        result = self.fetch(rows)
        self.assertEqual(result["status"], "fetched")
        self.assertEqual(result["points"], [{"date": self.earliest, "rate": 174.9},
                                            {"date": self.latest, "rate": 175.2}])
        with patch.object(travel_rates, "urlopen", side_effect=AssertionError("キャッシュ内で外部に接続")):
            cached = travel_rates.lookup(self.workspace, "EUR")
        self.assertEqual(cached["status"], "cached")
        self.assertEqual(cached["points"], result["points"])
        self.assertEqual(cached["fetchedAt"], result["fetchedAt"])

    def test_network_failure_returns_dated_old_values(self):
        first = self.fetch()
        path = self.workspace / ".bridge/travel-rates/EUR.json"
        saved = json.loads(path.read_text())
        saved["fetchedAt"] = (datetime.now(timezone.utc) - timedelta(hours=8)).isoformat()
        path.write_text(json.dumps(saved))
        with patch.object(travel_rates, "urlopen", side_effect=TimeoutError):
            result = travel_rates.lookup(self.workspace, "EUR")
        self.assertEqual(result["status"], "stale")
        self.assertEqual(result["fetchedAt"], saved["fetchedAt"])
        self.assertEqual(result["points"], first["points"])

    def test_unavailable_series_never_substitutes_a_rate(self):
        with patch.object(travel_rates, "urlopen", side_effect=HTTPError("", 422, "", {}, None)):
            result = travel_rates.lookup(self.workspace, "ZZZ")
        self.assertEqual(result["status"], "unavailable")
        self.assertEqual(result["points"], [])
        self.assertIn("提供されていません", result["message"])

    def test_domestic_and_invalid_codes_make_no_network_calls(self):
        with patch.object(travel_rates, "urlopen", side_effect=AssertionError("外部接続")):
            self.assertEqual(travel_rates.lookup(self.workspace, "JPY")["status"], "domestic")
            for invalid in ["", "../EUR", "https://a.test", "USD&quotes=CNY"]:
                with self.subTest(invalid=invalid), self.assertRaises(ValueError):
                    travel_rates.lookup(self.workspace, invalid)


if __name__ == "__main__":
    unittest.main()
