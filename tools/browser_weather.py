"""Latest airport observation for the optional new-tab scenery."""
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
                return {"station": station, "observed": observed, "weather": weather, **readings}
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
