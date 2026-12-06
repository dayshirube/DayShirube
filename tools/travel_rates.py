"""旅行パック向けの円換算レート。公開通貨ペアの履歴だけを取得する。"""
from __future__ import annotations

from datetime import date, datetime, timedelta, timezone
from http.client import HTTPException
import json
import math
from pathlib import Path
import re
from tempfile import NamedTemporaryFile
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import Request, urlopen


SOURCE = "https://frankfurter.dev/"
RATES_API = "https://api.frankfurter.dev/v2/rates"
CACHE_TTL = timedelta(hours=6)


def _session_points(rows, currency, start, end):
    """通貨ペア・日付・正の有限値を確かめ、観測日を昇順にそろえる。"""
    if not isinstance(rows, list):
        return []
    observed = {}
    for row in rows:
        if not isinstance(row, dict) or row.get("base") != currency or row.get("quote") != "JPY":
            continue
        try:
            when = date.fromisoformat(row["date"])
            value = row["rate"]
            if type(value) not in (int, float) or not math.isfinite(value) or value <= 0:
                continue
        except (KeyError, ValueError, TypeError, OverflowError):
            continue
        if start <= when <= end:
            observed[when.isoformat()] = value
    return [{"date": day, "rate": observed[day]} for day in sorted(observed)]


def _read_cache(path, currency, now):
    try:
        saved = json.loads(path.read_text(encoding="utf-8"))
        if saved.get("currency") != currency:
            return None
        fetched = datetime.fromisoformat(saved["fetchedAt"])
        if fetched.tzinfo is None or fetched > now:
            return None
        points = _session_points(saved["rows"], currency, date.min, fetched.date())
        if points:
            return {"currency": currency, "fetchedAt": fetched.isoformat(), "points": points}
    except (OSError, KeyError, ValueError, TypeError, AttributeError):
        pass
    return None


def _write_cache(path, saved):
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = NamedTemporaryFile(dir=path.parent, mode="w", encoding="utf-8", delete=False)
    temp_path = Path(temp.name)
    try:
        with temp:
            json.dump(saved, temp, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
        temp_path.replace(path)
    finally:
        temp_path.unlink(missing_ok=True)


def lookup(workspace, currency):
    now = datetime.now(timezone.utc)
    today = now.date()
    currency = str(currency).strip().upper()
    if not re.fullmatch(r"[A-Z]{3}", currency):
        raise ValueError("通貨コードは英字3文字で指定してください。")
    if currency == "JPY":
        return {"status": "domestic", "currency": currency}

    path = Path(workspace) / ".bridge" / "travel-rates" / (currency + ".json")
    pair = {"currency": currency, "quote": "JPY", "source": SOURCE}
    cached = _read_cache(path, currency, now)
    if cached and now - datetime.fromisoformat(cached["fetchedAt"]) < CACHE_TTL:
        return {**pair, **cached, "status": "cached"}

    # 土日・祝日の観測欠けを見込んで、直近180日の表示範囲より少し長く取得する。
    start = today - timedelta(days=190)
    query = urlencode({"base": currency, "quotes": "JPY", "from": start.isoformat(), "to": today.isoformat()})
    request = Request(RATES_API + "?" + query, headers={"Accept": "application/json", "User-Agent": "DayShirube/TravelPlanner"})
    message = "為替データを取得できませんでした。通信状況を確認してもう一度お試しください。"
    try:
        with urlopen(request, timeout=15) as response:
            rows = json.loads(response.read(256 * 1024))
        points = _session_points(rows, currency, start, today)
        if points:
            result = {"currency": currency, "fetchedAt": now.isoformat(), "points": points}
            try:
                # API の拡張フィールドはキャッシュに持たせない。
                _write_cache(path, {"currency": currency, "fetchedAt": result["fetchedAt"],
                                    "rows": [{"base": currency, "quote": "JPY", **point} for point in points]})
            except OSError:
                pass  # 書き込みできない環境でも今回の表示には実データを使う。
            return {**pair, **result, "status": "fetched"}
        message = "この通貨ペアには、対象期間の観測値がありません。"
    except HTTPError as error:
        if error.code in (400, 404, 422):
            message = "この通貨ペアの履歴は提供されていません。"
    except (OSError, ValueError, HTTPException):
        pass
    if cached:
        return {**pair, **cached, "status": "stale", "message": message}
    return {**pair, "status": "unavailable", "points": [], "message": message}
