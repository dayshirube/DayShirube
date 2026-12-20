"""Airport observations and on-demand forecasts for the new tab."""
from datetime import datetime, timezone
import http.client
import json
import math
import re
import threading
import time

_HOST = "aviationweather.gov"
_cache = {}
_lock = threading.Lock()
_last_request = float("-inf")
_MAX_AGE = 7200


def _weather(report):
    # Decode only the observed phenomena, never trends in the raw METAR.
    wx = report.get("wxString") or ""
    if not isinstance(wx, str):
        return None
    if any(code in wx for code in ("SN", "SG", "PL", "IC", "GS", "GR")):
        return "snow"
    if any(code in wx for code in ("RA", "DZ", "UP")):
        return "rain"
    if "FG" in wx or "BR" in wx:
        return "fog"
    cover = report.get("cover")
    if cover in ("BKN", "OVC", "OVX", "VV") or "TS" in wx:
        return "cloudy"
    if cover in ("CLR", "SKC", "FEW", "SCT", "CAVOK", "NSC", "NCD"):
        return "clear"
    return None


def _readings(report):
    """Keep missing or inconsistent METAR fields out of the display."""
    temp, dew = report.get("temp"), report.get("dewp")
    if type(temp) not in (int, float) or not -100 <= temp <= 70:
        return {}
    readings = {"tempC": round(temp, 1)}
    if type(dew) in (int, float) and -100 <= dew <= temp:
        # Relative humidity over water: ratio of saturation vapour pressures
        # at the dew point and air temperature (Bolton approximation, Celsius).
        exponent = 17.67 * (dew / (243.5 + dew) - temp / (243.5 + temp))
        readings["humidity"] = round(100 * math.exp(exponent))
    return readings


def _solar_events(point, now):
    """Find UTC horizon crossings around the report, including adjacent local dates."""
    lat, lon = map(math.radians, point)
    sin_lat, cos_lat = math.sin(lat), math.cos(lat)
    # Standard apparent sunrise/sunset at a level horizon, including refraction.
    horizon = math.sin(math.radians(-0.833))

    def up(at):
        # USNO approximate solar coordinates: https://aa.usno.navy.mil/faq/sun_approx
        days = (at - 946728000) / 86400  # J2000.0
        anomaly = math.radians(357.529 + 0.98560028 * days)
        mean = math.radians(280.459 + 0.98564736 * days)
        lng = mean + math.radians(1.915 * math.sin(anomaly) + 0.020 * math.sin(2 * anomaly))
        tilt = math.radians(23.439 - 0.00000036 * days)
        ra = math.atan2(math.cos(tilt) * math.sin(lng), math.cos(lng))
        decl = math.asin(math.sin(tilt) * math.sin(lng))
        hour = math.tau * (at % 86400 / 86400 - 0.5) + lon + mean - ra
        return sin_lat * math.sin(decl) + cos_lat * math.cos(decl) * math.cos(hour) >= horizon

    # Bracket crossings, then refine to the nearest display minute. No crossing
    # is a valid result at high latitudes. UTC avoids assumptions about local DST.
    start = int(now // 600) * 600 - 36 * 3600
    daylight = up(start)
    result = {"initialDaylight": daylight, "events": []}
    for end in range(start + 600, start + 72 * 3600 + 1, 600):
        if up(end) == daylight:
            continue
        lo, hi = end - 600, end
        while hi - lo > 1:
            mid = (lo + hi) // 2
            if up(mid) == daylight:
                lo = mid
            else:
                hi = mid
        daylight = not daylight
        result["events"].append([((hi + 30) // 60) * 60, "rise" if daylight else "set"])
    return result


def _fetch(station):
    connection = http.client.HTTPSConnection(_HOST, timeout=6)
    try:
        connection.request("GET", f"/api/data/metar?ids={station}&format=json",
                           headers={"User-Agent": "DayShirube/1.0 (browser weather)"})
        response = connection.getresponse()
        if response.status != 200:
            return {}
        reports = json.loads(response.read(65536))
    finally:
        connection.close()
    if not isinstance(reports, list):
        return {}
    now = time.time()
    for row in reports:
        if not isinstance(row, dict) or row.get("icaoId") != station:
            continue
        observed = row.get("obsTime")
        if type(observed) is int and -300 <= now - observed < _MAX_AGE:
            weather = _weather(row)
            readings = _readings(row)
            if weather or readings:
                result = {"station": station, "observed": observed, "weather": weather, **readings}
                lat, lon = row.get("lat"), row.get("lon")
                if (type(lat) in (int, float) and -90 <= lat <= 90
                        and type(lon) in (int, float) and -180 <= lon <= 180):
                    result["point"] = (round(lat, 3), round(lon, 3))
                    result["solar"] = _solar_events(result["point"], now)
                return result
    return {}


def lookup(station):
    """Bound outbound traffic across tabs, including on service errors."""
    global _last_request
    if not isinstance(station, str) or not re.fullmatch("[A-Z]{4}", station):
        return {}
    with _lock:
        now = time.monotonic()
        until, result = _cache.get(station, (0, {}))
        if until > now:
            return result
        if now - _last_request < 1:
            return {"busy": True}
        _last_request = now
        try:
            result = _fetch(station)
        except (OSError, http.client.HTTPException, ValueError, RecursionError):
            result = {}
        if len(_cache) >= 64:
            _cache.pop(next(iter(_cache)))
        ttl = min(900, result["observed"] + _MAX_AGE - time.time()) if result else 300
        _cache[station] = (now + ttl, result)
        return result


_forecasts = {}
_forecast_lock = threading.Lock()
_last_forecast = float("-inf")


def _condition(data):
    # Use the shortest available interval. Later days have six-hour steps.
    for key in ("next_1_hours", "next_6_hours"):
        summary = (data.get(key) or {}).get("summary") or {}
        symbol = summary.get("symbol_code")
        if not isinstance(symbol, str):
            continue
        for kind in ("thunder", "snow", "sleet", "rain", "fog", "partlycloudy", "cloudy"):
            if kind in symbol:
                return kind
        if symbol.startswith(("clearsky", "fair")):
            return "clear"
    return None


def _fetch_forecast(point):
    lat, lon = point
    connection = http.client.HTTPSConnection("api.met.no", timeout=8)
    try:
        connection.request("GET", f"/weatherapi/locationforecast/2.0/compact?lat={lat:.3f}&lon={lon:.3f}",
                           headers={"User-Agent": "DayShirube/1.0 (https://dayshirube.com)"})
        response = connection.getresponse()
        if response.status != 200:
            return []
        series = json.loads(response.read(524288))["properties"]["timeseries"]
    finally:
        connection.close()
    if not isinstance(series, list):
        return []
    samples = []
    now = time.time()
    for row in series[:256]:
        try:
            at = datetime.strptime(row["time"], "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc).timestamp()
            data = row["data"]
            temp = data["instant"]["details"]["air_temperature"]
            if (now - 3600 < at < now + 8 * 86400
                    and type(temp) in (int, float) and -100 <= temp <= 70):
                samples.append([int(at), temp, _condition(data)])
        except (ValueError, TypeError, KeyError, AttributeError):
            continue
    return samples


# JMA short-range forecast area for each built-in station. The weekly
# forecast sometimes covers a wider area than the six-hour periods.
_AREAS = {
    "RJCC": "016010", "RJCO": "016010", "RJCH": "017010", "RJEC": "012010",
    "RJCK": "014020", "RJCM": "013010", "RJCB": "014030", "RJSA": "020010",
    "RJSM": "020030", "RJSI": "030010", "RJSK": "050010", "RJSS": "040010",
    "RJSC": "060010", "RJSF": "070010", "RJAA": "120010", "RJTT": "130010",
    "RJAH": "080020", "RJSN": "150010", "RJNT": "160010", "RJNK": "170010",
    "RJNW": "170020", "RJAF": "200020", "RJNS": "220010", "RJGG": "230010",
    "RJOO": "270000", "RJBB": "270000", "RJBE": "280010", "RJOB": "330010",
    "RJOA": "340010", "RJOH": "310020", "RJOR": "310010", "RJOC": "320010",
    "RJOW": "320020", "RJDC": "350010", "RJOK": "390010", "RJOT": "370000",
    "RJOM": "380010", "RJOS": "360010", "RJFR": "400020", "RJFF": "400010",
    "RJFO": "440020", "RJFS": "410010", "RJFU": "420010", "RJFT": "430010",
    "RJFM": "450010", "RJFK": "460010", "ROAH": "471010", "ROMY": "473000",
    "ROIG": "474010",
}


def _precipitation(station):
    area = _AREAS.get(station)
    if not area:
        return []
    office = {"014": "014100", "460": "460100"}.get(area[:3], area[:3] + "000")
    weekly = {"014100": "014000", "070000": "070100",
              "200000": "200100", "420000": "420100"}.get(office, office)
    if area == "020010":
        weekly = "020100"  # Aomori and Shimokita. Misawa keeps 020030.
    connection = http.client.HTTPSConnection("www.jma.go.jp", timeout=3)
    try:
        connection.request("GET", f"/bosai/forecast/data/forecast/{office}.json")
        response = connection.getresponse()
        if response.status != 200:
            return []
        reports = json.loads(response.read(262144))
    finally:
        connection.close()
    result = []
    for report, hours in zip(reports, (6, 24)):
        for series in report["timeSeries"]:
            for row in series["areas"]:
                code = row["area"]["code"]
                if code != area and not (hours == 24 and code == weekly):
                    continue
                for stamp, value in zip(series["timeDefines"], row.get("pops", [])):
                    if not isinstance(value, str) or not re.fullmatch(r"[0-9]{1,2}|100", value):
                        continue
                    start = datetime.fromisoformat(stamp)
                    if start.tzinfo:
                        result.append([int(start.timestamp()), hours, int(value)])
    return result


def forecast(station):
    """Only use verified station coordinates. Never accept coordinates from the client."""
    global _last_forecast
    with _forecast_lock:
        now = time.monotonic()
        if isinstance(station, str) and station in _forecasts:
            until, result = _forecasts[station]
            if until > now:
                return result
        point = lookup(station).get("point")
        if not point or now - _last_forecast < 1:
            return {}
        _last_forecast = now
        try:
            samples = _fetch_forecast(point)
        except (OSError, http.client.HTTPException, ValueError, TypeError, KeyError, RecursionError):
            return {}
        if not samples:
            return {}
        # MET Norway requests at least three hours between identical global lookups.
        result = {"station": station, "samples": samples}
        try:
            result["precipitation"] = _precipitation(station)
        except (OSError, http.client.HTTPException, ValueError, TypeError, KeyError, AttributeError, RecursionError):
            result["precipitation"] = []
        if len(_forecasts) >= 64:
            _forecasts.pop(next(iter(_forecasts)))
        _forecasts[station] = (now + 10800, result)
        return result
