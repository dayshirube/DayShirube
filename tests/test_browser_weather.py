"""The lake only uses fresh, matching airport observations."""
from datetime import datetime, timezone
import json
from pathlib import Path
import sys
import time
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import browser_weather as weather
import remote


class BrowserWeatherTests(unittest.TestCase):
    def setUp(self):
        self.enterContext(patch.object(weather, "_cache", {}))
        self.enterContext(patch.object(weather, "_last_request", float("-inf")))
        self.enterContext(patch.object(weather, "_forecasts", {}))
        self.enterContext(patch.object(weather, "_last_forecast", float("-inf")))
        self.connect = self.enterContext(patch.object(weather.http.client, "HTTPSConnection"))
        self.client = self.connect.return_value
        self.response = self.client.getresponse.return_value
        self.response.status = 200
        self.now = int(time.time())
        self.report = dict(icaoId="RJTT", obsTime=self.now, cover="BKN", rawOb="TEMPO RA")

    def test_fixed_host_and_pc_only(self):
        self.assertFalse(remote.full_ok("GET", "/api/browser-weather"))
        for station in ("RJTT&ids=KJFK", "../", "a", "", "RJTT\n", None, ["RJTT"]):
            self.assertFalse(weather.lookup(station))
        self.connect.assert_not_called()
        self.response.read.return_value = json.dumps([self.report]).encode()
        result = weather.lookup("RJTT")
        self.assertEqual(result, dict(station="RJTT", observed=self.now, weather="cloudy"))
        self.connect.assert_called_once_with("aviationweather.gov", timeout=6)
        self.assertEqual(self.client.request.call_args.args, ("GET", "/api/data/metar?ids=RJTT&format=json"))
        self.assertEqual(weather.lookup("RJTT"), result)
        self.assertEqual(weather.lookup("KJFK"), {"busy": True})
        self.client.request.assert_called_once()

    def test_temperature_and_relative_humidity(self):
        for temp, dew, percent in [(20, 10, 53), (3, 2, 93), (0, 0, 100), (-5.2, -8, 81)]:
            with self.subTest(temp=temp, dew=dew):
                self.response.read.return_value = json.dumps([dict(self.report, temp=temp, dewp=dew)]).encode()
                result = weather._fetch("RJTT")
                self.assertEqual(result["tempC"], temp)
                self.assertEqual(result["humidity"], percent)

    def test_missing_or_invalid_readings_do_not_hide_weather(self):
        for invalid in (None, False, "3", -999, 999, float("nan"), float("inf")):
            self.assertEqual(weather._readings({"temp": invalid, "dewp": -8}), {})
            self.assertEqual(weather._readings({"temp": 0, "dewp": invalid}), {"tempC": 0})
        self.assertEqual(weather._readings({"temp": 8, "dewp": 10}), {"tempC": 8})
        self.response.read.return_value = json.dumps([dict(self.report, temp=-3)]).encode()
        result = weather._fetch("RJTT")
        self.assertEqual(result["weather"], "cloudy")
        self.assertEqual(result["tempC"], -3)
        self.assertNotIn("humidity", result)
        self.response.read.return_value = json.dumps([dict(self.report, cover=None, temp=3, dewp=2)]).encode()
        result = weather._fetch("RJTT")
        self.assertIsNone(result["weather"])
        self.assertEqual(result["humidity"], 93)

    def test_precipitation_and_cloud_cover(self):
        for symbol, expected in [("-RA", "rain"), ("+TSRA", "rain"), ("DZ", "rain"),
                                 ("FG", "fog"), ("BR", "fog"), ("-RASN", "snow"), ("SHSN", "snow")]:
            self.assertEqual(weather._weather(dict(self.report, wxString=symbol)), expected)
        for cover in ("OVC", "BKN", "OVX"):
            self.assertEqual(weather._weather({"cover": cover}), "cloudy")
        for cover in ("FEW", "CLR", "SCT", "SKC", "CAVOK"):
            self.assertEqual(weather._weather({"cover": cover}), "clear")
        self.assertIsNone(weather._weather({}))

    def test_reject_stale_future_mismatched_and_missing(self):
        for changes in (dict(obsTime=self.now-7201), dict(obsTime=self.now+3600),
                        dict(icaoId="RJCC"), dict(obsTime=None), dict(cover=None)):
            self.response.read.return_value = json.dumps([dict(self.report, **changes)]).encode()
            self.assertFalse(weather._fetch("RJTT"))
        self.response.status = 204
        self.assertFalse(weather._fetch("RJTT"))

    def test_retry_after_failure(self):
        with patch.object(weather.time, "monotonic", side_effect=[100, 200, 401, 1302]):
            self.response.read.side_effect = [TimeoutError(), b"not JSON", json.dumps([self.report])]
            self.assertFalse(weather.lookup("RJTT"))
            self.assertFalse(weather.lookup("RJTT"))
            self.assertEqual(self.client.request.call_count, 1)
            self.assertFalse(weather.lookup("RJTT"))
            self.assertEqual(weather.lookup("RJTT")["weather"], "cloudy")

    def test_forecast_uses_station_only_on_request_and_caches(self):
        self.response.read.return_value = json.dumps([dict(self.report, lat=35.5531, lon=139.781)]).encode()
        weather.lookup("RJTT")
        self.assertEqual(self.connect.call_count, 1)
        stamp = datetime.fromtimestamp(self.now, timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        data = {"instant": {"details": {"air_temperature": -1.5}},
                "next_1_hours": {"summary": {"symbol_code": "sleet"}},
                "next_6_hours": {"summary": {"symbol_code": "rain"}}}
        rows = [{"time": stamp, "data": data}, {}, {"time": "invalid", "data": data}]
        self.response.read.return_value = json.dumps({"properties": {"timeseries": rows}})
        with patch.object(weather, "_precipitation", side_effect=TimeoutError):
            result = weather.forecast("RJTT")
        self.assertEqual(result, {"station": "RJTT", "precipitation": [], "samples": [[self.now, -1.5, "sleet"]]})
        self.connect.assert_called_with("api.met.no", timeout=8)
        self.assertEqual(self.client.request.call_args.args,
                         ("GET", "/weatherapi/locationforecast/2.0/compact?lat=35.553&lon=139.781"))
        self.assertEqual(weather.forecast("RJTT"), result)
        self.assertEqual(self.connect.call_count, 2)
        self.assertEqual(weather._condition({"next_6_hours": {"summary": {"symbol_code": "rainshowersandthunder_day"}}}), "thunder")

    def test_jma_periods_use_matching_area_and_keep_zero(self):
        self.assertEqual(weather._precipitation("KJFK"), [])
        self.connect.assert_not_called()
        def series(code, values):
            return {"timeDefines": ["2026-06-01T00:00:00+09:00"] * len(values),
                    "areas": [{"area": {"code": code}, "pops": values}]}
        self.response.read.return_value = json.dumps([
            {"timeSeries": [series("014010", ["90"]), series("014020", ["0", "101", "", None])]},
            {"timeSeries": [series("014000", ["60"])]},
        ])
        start = int(datetime.fromisoformat("2026-06-01T00:00:00+09:00").timestamp())
        self.assertEqual(weather._precipitation("RJCK"), [[start, 6, 0], [start, 24, 60]])
        self.client.request.assert_called_once_with("GET", "/bosai/forecast/data/forecast/014100.json")

        self.response.read.return_value = json.dumps([
            {"timeSeries": []},
            {"timeSeries": [series("020100", ["90"]), series("020030", ["40"])]},
        ])
        self.assertEqual(weather._precipitation("RJSA"), [[start, 24, 90]])
        self.assertEqual(weather._precipitation("RJSM"), [[start, 24, 40]])

    def test_forecast_rejects_untrusted_locations_and_recovers_from_errors(self):
        self.assertFalse(weather.forecast("RJTT&lat=0"))
        self.connect.assert_not_called()
        self.response.read.return_value = json.dumps([dict(self.report, lat=91, lon=120)])
        self.assertFalse(weather.forecast("RJTT"))
        self.assertEqual(self.connect.call_count, 1)
        with patch.object(weather, "lookup", return_value={"point": (35, 140)}), \
                patch.object(weather.time, "monotonic", side_effect=[10, 12, 14, 16]):
            self.response.read.side_effect = [TimeoutError(), "not json", "{}", '{"properties":{"timeseries":[null]}}']
            for _ in range(4):
                self.assertFalse(weather.forecast("RJTT"))

    def test_solar_events_match_tokyo_almanac(self):
        # NAOJ Tokyo (sea level), June and December 2026. Allow rounding and
        # the difference between a standard horizon and almanac corrections.
        for date, dawn, dusk in (("06-21", "04:25", "19:00"), ("12-20", "06:46", "16:31")):
            def stamp(time):
                return datetime.fromisoformat(f"2026-{date}T{time}:00+09:00").timestamp()
            noon = stamp("12:00")
            solar = weather._solar_events((35.6581, 139.7414), noon)
            events = {kind: at for at, kind in solar["events"] if abs(at - noon) < 43200}
            self.assertAlmostEqual(events["rise"], stamp(dawn), delta=120)
            self.assertAlmostEqual(events["set"], stamp(dusk), delta=120)

    def test_polar_day_and_night_and_missing_coordinates(self):
        for month, daylight in [(6, True), (12, False)]:
            now = datetime(2026, month, 21, tzinfo=timezone.utc).timestamp()
            self.assertEqual(weather._solar_events((78.25, 15.47), now),
                             {"initialDaylight": daylight, "events": []})
        for lat, valid in [(None, False), (91, False), (35.553, True)]:
            self.response.read.return_value = json.dumps([dict(self.report, lat=lat, lon=139.781)])
            self.assertEqual("solar" in weather._fetch("RJTT"), valid)
