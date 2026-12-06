"""旅行パックの計画。各旅行をワークスペースのパックストアに一件ずつ保存する。"""
from __future__ import annotations

import base64
import binascii
from contextlib import contextmanager
from datetime import date, datetime, timezone
import math
import os
import re
from urllib.parse import urlsplit
from uuid import UUID

import packs

PACK = "travel-planner"
GROUP = "trips"
PHOTO_MAX = 90 * 1024
PHOTO_PREFIX = "data:image/jpeg;base64,"
# 予約の状態。空は未確認、needed は要予約（未予約）、booked は予約済み、none は予約不要。
BOOKING = ("", "needed", "booked", "none")
ITEM_KEEP = ("address", "hours", "closed", "hoursChecked", "hoursUrl", "booking", "bookingRef", "cancelBy",
             "end", "moveMin", "moveBy")


def _text(value, label, maximum, required=False):
    if not isinstance(value, str) or len(value) > maximum:
        raise ValueError(f"{label}は{maximum}文字以内で入力してください")
    value = value.strip()
    if required and not value:
        raise ValueError(f"{label}を入力してください")
    return value


def _choice(value, allowed, label):
    if not isinstance(value, str) or value not in allowed:
        raise ValueError(f"{label}を選んでください")
    return value


def _number(value, label, low, high, *, integer=False, optional=False):
    if optional and value is None:
        return None
    types = (int,) if integer else (int, float)
    if type(value) not in types or not low <= value <= high or not math.isfinite(value):
        raise ValueError(f"{label}は{low}〜{high}の{'整数' if integer else '数値'}で入力してください")
    return value


def _date(value, label):
    if value in (None, ""):
        return ""
    if isinstance(value, str) and re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", value):
        try:
            return date.fromisoformat(value).isoformat()
        except ValueError:
            pass
    raise ValueError(f"{label}は実在する日付を YYYY-MM-DD で入力してください")


def _url(value):
    value = _text(value, "出典URL", 2048)
    if value:
        parsed = urlsplit(value)
        if (parsed.scheme not in {"https", "http"} or not parsed.hostname or parsed.username is not None
                or parsed.password is not None or "\\" in value or any(c.isspace() or ord(c) < 32 for c in value)):
            raise ValueError("出典URLは http または https のウェブページを指定してください")
    return value


def _trip_id(value):
    try:
        if isinstance(value, str) and str(UUID(value)) == value:
            return value
    except ValueError:
        pass
    raise ValueError("旅行IDはハイフン付きの小文字UUIDで指定してください")


def _rows(values, clean):
    if not isinstance(values, list):
        raise ValueError("候補・行程・現地ガイドは配列で指定してください")
    result = []
    ids = set()
    for value in values:
        if not isinstance(value, dict):
            raise ValueError("項目の内容を確認してください")
        key = value.get("id")
        if not isinstance(key, str) or not re.fullmatch(r"[a-zA-Z0-9_-]{1,64}", key) or key in ids:
            raise ValueError("項目ごとに重複しない半角英数字・ハイフン・下線のIDを指定してください")
        ids.add(key)
        result.append({"id": key, **clean(value)})
    return result


def _item(value, days):
    lat = _number(value.get("lat"), "緯度", -90, 90, optional=True)
    lon = _number(value.get("lon"), "経度", -180, 180, optional=True)
    if (lat is None) != (lon is None):
        raise ValueError("地図の緯度と経度は両方入力してください")
    time = _text(value.get("time", ""), "時刻", 5)
    if time and not re.fullmatch(r"(?:[01][0-9]|2[0-3]):[0-5][0-9]", time):
        raise ValueError("時刻は現地の24時間表記 HH:MM で入力してください")
    end = _text(value.get("end", ""), "終了時刻", 5)
    if end and not re.fullmatch(r"(?:[01][0-9]|2[0-3]):[0-5][0-9]", end):
        raise ValueError("終了時刻は現地の24時間表記 HH:MM で入力してください")
    item = {
        "name": _text(value.get("name"), "項目名", 180, required=True),
        "kind": _choice(value.get("kind"), {"sight", "stay", "move", "food", "other"}, "項目の種類"),
        "day": _number(value.get("day", 0), "候補または旅行の日", 0, days, integer=True),
        "time": time, "place": _text(value.get("place", ""), "場所", 300), "lat": lat, "lon": lon,
        "amount": _number(value.get("amount"), "見積金額", 0, 10**12, optional=True),
        "mode": _text(value.get("mode", ""), "移動手段", 120),
        "note": _text(value.get("note", ""), "項目メモ", 4000), "url": _url(value.get("url", "")),
    }
    for key, label, limit in (("address", "住所・乗降場所", 500), ("hours", "利用時間", 1000),
                              ("closed", "休業・運休日", 500)):
        if key in value:
            item[key] = _text(value[key], label, limit)
    if "hoursChecked" in value:
        item["hoursChecked"] = _date(value["hoursChecked"], "現地情報の確認日")
    if "hoursUrl" in value:
        item["hoursUrl"] = _url(value["hoursUrl"])
    if "end" in value:
        item["end"] = end
    if "moveMin" in value:
        item["moveMin"] = _number(value["moveMin"], "前の予定からの移動時間（分）", 0, 1440, integer=True, optional=True)
    if "moveBy" in value:
        item["moveBy"] = _text(value["moveBy"], "前の予定からの移動手段", 120)
    if "booking" in value:
        item["booking"] = _choice(value["booking"] or "", set(BOOKING), "予約の状態")
    if "bookingRef" in value:
        item["bookingRef"] = _text(value["bookingRef"], "予約番号", 120)
    if "cancelBy" in value:
        item["cancelBy"] = _date(value["cancelBy"], "無料キャンセルの期限")
    if "priceCurrency" in value:
        unit = value["priceCurrency"]
        if unit is not None and unit != "JPY":
            raise ValueError("費用の通貨は現地通貨（null）または円（JPY）を指定してください")
        item["priceCurrency"] = unit
    return item


def _guide(value):
    return {
        "kind": _choice(value.get("kind"), {"culture", "manners", "law"}, "ガイドの種類"),
        "title": _text(value.get("title"), "ガイドの見出し", 180, required=True),
        "note": _text(value.get("note", ""), "ガイドの内容", 4000), "url": _url(value.get("url", "")),
        "checked": _date(value.get("checked"), "出典の確認日"),
    }


def _prep(value):
    task = value.get("task", "")
    if not isinstance(task, str) or (task and not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.-]{0,63}", task)):
        raise ValueError("準備に紐づけるタスクIDを確認してください")
    done = value.get("done", False)
    if not isinstance(done, bool):
        raise ValueError("準備の済み・未済みを true か false で指定してください")
    return {
        "kind": _choice(value.get("kind"), {"todo", "pack"}, "準備の種類"),
        "title": _text(value.get("title"), "準備の内容", 180, required=True),
        "due": _date(value.get("due"), "準備の期限"), "done": done,
        "note": _text(value.get("note", ""), "準備のメモ", 2000), "task": task,
    }


def _members(value):
    if not isinstance(value, list) or len(value) > 30:
        raise ValueError("メンバーは30人までの名前の配列で指定してください")
    names = [_text(name, "メンバーの名前", 40, required=True) for name in value]
    if len(set(names)) != len(names):
        raise ValueError("メンバーの名前が重複しています")
    return names


def _who(value, members, label):
    if not isinstance(value, str) or (value and value not in members):
        raise ValueError(f"{label}はメンバーから選んでください")
    return value


def _settlement(value, members):
    unit = value.get("priceCurrency")
    if unit is not None and unit != "JPY":
        raise ValueError("精算の通貨は現地通貨（null）または円（JPY）を指定してください")
    payer, payee = _who(value.get("from"), members, "精算で払う人"), _who(value.get("to"), members, "精算で受け取る人")
    if not payer or not payee or payer == payee:
        raise ValueError("精算は別々のメンバーの間で記録してください")
    return {"from": payer, "to": payee, "amount": _number(value.get("amount"), "精算の金額", 0, 10**12),
            "priceCurrency": unit, "date": _date(value.get("date"), "精算した日")}


def _spend(value, days, items, members=()):
    unit = value.get("priceCurrency")
    if unit is not None and unit != "JPY":
        raise ValueError("支出の通貨は現地通貨（null）または円（JPY）を指定してください")
    item = value.get("item", "")
    if not isinstance(item, str):
        raise ValueError("支出に紐づける予定のIDを確認してください")
    item = item if item in items else ""  # 消した予定への紐づけは外し、支出は残す。
    return {
        "day": _number(value.get("day", 0), "支出の日", 0, days, integer=True),
        "kind": _choice(value.get("kind"), {"sight", "stay", "move", "food", "shop", "other"}, "支出の種類"),
        "title": _text(value.get("title"), "支出の内容", 180, required=True),
        "amount": _number(value.get("amount"), "支出の金額", 0, 10**12),
        "priceCurrency": unit, "item": item, "note": _text(value.get("note", ""), "支出のメモ", 1000),
        **_shares(value, members),
    }


def _shares(value, members):
    # 払った人（空は共同の財布・未入力）と、割る人（空は全員）。
    split = value.get("split", [])
    if not isinstance(split, list) or len(set(split)) != len(split):
        raise ValueError("割る人はメンバーの名前の配列で指定してください")
    out = {"paidBy": _who(value.get("paidBy", ""), members, "払った人"),
           "split": [_who(name, members, "割る人") for name in split]}
    if any(not name for name in out["split"]):
        raise ValueError("割る人はメンバーから選んでください")
    return out


def _fx(value, currency):
    if value is None:
        return None
    if not isinstance(value, dict) or value.get("currency") != currency:
        raise ValueError("換算に使う通貨と旅の通貨をそろえてください")
    rate = _number(value.get("rate"), "為替レート", 0, 10**12)
    if rate == 0 or (currency == "JPY" and rate != 1):
        raise ValueError("1通貨あたりの円を正の数で指定してください。日本円は1です")
    asof = _date(value.get("date"), "レートの基準日")
    if not asof:
        raise ValueError("レートの基準日を入力してください")
    return {"currency": currency, "rate": rate, "date": asof, "source": _url(value.get("source", ""))}


def _photo(value):
    if value is None:
        return None
    if not isinstance(value, dict):
        raise ValueError("表紙写真の画像と出典を指定してください")
    image = value.get("image")
    if not isinstance(image, str) or not image.startswith(PHOTO_PREFIX):
        raise ValueError("表紙写真は JPEG で指定してください")
    encoded = image[len(PHOTO_PREFIX):]
    if len(encoded) > (PHOTO_MAX + 2) // 3 * 4:
        raise ValueError("表紙写真は90KiBまでです")
    try:
        body = base64.b64decode(encoded, validate=True)
    except (ValueError, binascii.Error) as exc:
        raise ValueError("表紙写真を読み取れません。画像を選び直してください") from exc
    if not body.startswith(b"\xff\xd8\xff") or not body.endswith(b"\xff\xd9"):
        raise ValueError("表紙写真のJPEGデータを確認してください")
    return {
        "image": image, "alt": _text(value.get("alt", ""), "写真の説明", 500),
        "credit": _text(value.get("credit", ""), "写真の撮影者・出典名", 300),
        "source": _url(value.get("source", "")), "licenseUrl": _url(value.get("licenseUrl", "")),
    }


def clean_trip(value):
    if not isinstance(value, dict):
        raise ValueError("保存する旅行を指定してください")
    days = _number(value.get("days"), "日数", 1, 366, integer=True)
    currency = value.get("currency")
    if not isinstance(currency, str) or not re.fullmatch("[A-Z]{3}", currency):
        raise ValueError("現地通貨は EUR、JPY のような3文字の通貨コードを入力してください")
    cover = value.get("cover", "generic")
    if not isinstance(cover, str) or not re.fullmatch(r"[a-z0-9][a-z0-9_-]{0,63}", cover):
        raise ValueError("表紙の見本IDを確認してください")
    trip = {
        "id": _trip_id(value.get("id")), "title": _text(value.get("title"), "旅の名前", 160, required=True),
        "destination": _text(value.get("destination", ""), "行き先", 240),
        "start": _date(value.get("start"), "出発日"), "days": days, "currency": currency,
        "budget": _number(value.get("budget"), "全員分の予算（円）", 0, 10**12, optional=True),
        "travelers": _number(value.get("travelers", 1), "人数", 1, 999, integer=True),
        "cover": cover,
        "notes": _text(value.get("notes", ""), "旅行メモ", 10000),
        "items": _rows(value.get("items", []), lambda row: _item(row, days)),
        "guide": _rows(value.get("guide", []), _guide),
        "fx": _fx(value.get("fx"), currency),
    }
    if "collection" in value:
        trip["collection"] = _choice(value["collection"], {"auto", "past", "planned"}, "旅行の分類")
    if "memory" in value:
        trip["memory"] = _text(value["memory"], "旅の振り返り", 6000)
    if "photo" in value:
        trip["photo"] = _photo(value["photo"])
    if "prep" in value:
        trip["prep"] = _rows(value["prep"], _prep)
    members = _members(value.get("members", []))
    if "members" in value:
        trip["members"] = members
    if "spend" in value:
        ids = {row["id"] for row in trip["items"]}
        trip["spend"] = _rows(value["spend"], lambda row: _spend(row, days, ids, members))
    if "settlements" in value:
        trip["settlements"] = _rows(value["settlements"], lambda row: _settlement(row, members))
    return trip


def cli_view(result):
    """標準出力は旅程と写真の出典だけにする。写真を省いた trip は再保存できる。"""
    trip = dict(result["trip"])
    photo = trip.pop("photo", None)
    out = {**result, "trip": trip}
    if photo:
        out["photo"] = {key: value for key, value in photo.items() if key != "image"}
    return out


@contextmanager
def _write_lock(ws):
    # 同じ旅行を開いたブラウザと CLI の版確認・置き換えをひとまとめにする。
    path = ws / ".bridge" / "travel-planner.lock"
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("a+b") as guard:
        if os.name == "nt":
            import msvcrt
            if guard.tell() == 0:
                guard.write(b"0")
                guard.flush()
            guard.seek(0)
            msvcrt.locking(guard.fileno(), msvcrt.LK_LOCK, 1)
        else:
            import fcntl
            fcntl.flock(guard, fcntl.LOCK_EX)
        yield


def listing(ws):
    records = packs.store_records(ws, PACK, GROUP)
    return {"trips": sorted(records.values(), key=lambda row: row["updated"], reverse=True)}


def load(ws, key):
    record = packs.store(ws, PACK, group=GROUP, key=_trip_id(key))
    if record is None:
        raise ValueError("旅行が見つかりません。一覧を開き直してください")
    return {"trip": record["trip"], "revision": record["index"]["revision"]}


def save(ws, request):
    if not isinstance(request, dict):
        raise ValueError("保存する旅行と読み込んだ版を指定してください")
    trip = clean_trip(request.get("trip"))
    expected = request.get("expected")
    if type(expected) is not int or expected < 0:
        raise ValueError("保存前に旅行の版を読み込んでください（新規は0）")
    with _write_lock(ws):
        old = packs.store(ws, PACK, group=GROUP, key=trip["id"])
        revision = old["index"]["revision"] if old else 0
        if old:
            for field in ("photo", "memory", "collection", "prep", "spend", "members", "settlements"):
                if field not in trip and field in old["trip"]:
                    trip[field] = old["trip"][field]
            ids = {item["id"] for item in trip["items"]}
            for row in trip.get("spend", []):
                if row["item"] and row["item"] not in ids:
                    row["item"] = ""
            # 現地情報・予約に未対応のクライアントが既存の予定を編集しても、保存済みの住所などを保つ。
            previous_items = {item["id"]: item for item in old["trip"]["items"]}
            for item in trip["items"]:
                previous = previous_items.get(item["id"], {})
                for field in ITEM_KEEP:
                    if field not in item and field in previous:
                        item[field] = previous[field]
        if old and old["trip"] == trip and expected in (revision, revision - 1):
            return {"trip": trip, "revision": revision}
        if expected != revision:
            raise ValueError("この旅行は別の画面で更新されました。最新の旅行を読み直して変更を反映してください")
        index = {key: trip[key] for key in ("id", "title", "destination", "start", "cover", "days", "currency")}
        index.update(revision=revision + 1, updated=datetime.now(timezone.utc).isoformat())
        if trip.get("collection"):
            index["collection"] = trip["collection"]
        if trip.get("photo"):
            index["hasPhoto"] = True
        packs.store(ws, PACK, {"trip": trip, "index": index}, write=True, group=GROUP, key=trip["id"])
    return {"trip": trip, "revision": revision + 1}
