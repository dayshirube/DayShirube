"""旅先の候補。AI が調べた行き先を、写真と出典つきで1件ずつ保存する（旅のしおりパック）。

一覧は写真の画像を含まない見出しだけを返し、写真は1件ずつ取りにいく。
"""
from __future__ import annotations

import base64
from datetime import datetime, timezone
from pathlib import Path

import image_convert
import packs
import travel_plans as plans

GROUP = "ideas"


def _list(value, label, limit, clean):
    if value is None:
        return []
    if not isinstance(value, list) or len(value) > limit:
        raise ValueError(f"{label}は{limit}件までの配列で指定してください")
    return [clean(row) for row in value]


def _source(row):
    if not isinstance(row, dict):
        raise ValueError("出典はタイトルとURLで指定してください")
    url = plans._url(row.get("url", ""))
    if not url:
        raise ValueError("出典のURLを入力してください")
    return {"title": plans._text(row.get("title", ""), "出典のタイトル", 200), "url": url}


def clean(value) -> dict:
    if not isinstance(value, dict):
        raise ValueError("候補の内容を指定してください")
    currency = value.get("currency", "JPY")
    if not isinstance(currency, str) or len(currency) != 3 or not currency.isupper() or not currency.isalpha():
        raise ValueError("現地通貨は EUR、JPY のような3文字の通貨コードで入力してください")
    trip = value.get("trip", "")
    return {
        "id": plans._trip_id(value.get("id")),
        "name": plans._text(value.get("name"), "行き先の名前", 80, required=True),
        "country": plans._text(value.get("country", ""), "国・地域", 80),
        "english": plans._text(value.get("english", ""), "英語の名前", 80),
        "theme": plans._text(value.get("theme", ""), "ひとことのテーマ", 120),
        "description": plans._text(value.get("description", ""), "どんな場所か", 1000),
        "why": plans._text(value.get("why", ""), "おすすめの理由", 1000),
        "season": plans._text(value.get("season", ""), "ベストシーズン", 200),
        "days": plans._number(value.get("days"), "目安の日数", 1, 60, integer=True, optional=True),
        "budget": plans._number(value.get("budget"), "1人の旅費の目安（円）", 0, 10**9, integer=True, optional=True),
        "budgetNote": plans._text(value.get("budgetNote", ""), "旅費の目安の条件", 300),
        "currency": currency,
        "highlights": _list(value.get("highlights"), "見どころ", 8, lambda x: plans._text(x, "見どころ", 120, required=True)),
        "sources": _list(value.get("sources"), "出典", 8, _source),
        "checked": plans._date(value.get("checked"), "調べた日"),
        "status": plans._choice(value.get("status", "idea"), {"idea", "dropped"}, "候補の状態"),
        "trip": plans._trip_id(trip) if trip else "",
    }


def listing(ws) -> dict:
    rows = packs.store_records(ws, plans.PACK, GROUP)
    ideas = [r for r in rows.values() if r]
    return {"ideas": sorted(ideas, key=lambda r: r["added"], reverse=True)}


def photo(ws, key) -> dict:
    record = packs.store(ws, plans.PACK, group=GROUP, key=plans._trip_id(key))
    if not record or not record.get("index"):
        raise ValueError("候補が見つかりません。一覧を更新してください")
    return {"photo": record.get("photo")}


def save(ws, req) -> dict:
    if not isinstance(req, dict):
        raise ValueError("保存する候補と読み込んだ版を指定してください")
    idea = clean(req.get("idea"))
    expected = req.get("expected")
    if type(expected) is not int or expected < 0:
        raise ValueError("候補の版を指定してください（新規は0）")
    picture = plans._photo(req["photo"]) if "photo" in req else None
    with plans._write_lock(ws):
        old = packs.store(ws, plans.PACK, group=GROUP, key=idea["id"])
        index = (old or {}).get("index") or {}
        version = index.get("revision", 0)
        if version != expected:
            raise ValueError("この候補は別の画面で更新されました。一覧を更新してください")
        now = datetime.now(timezone.utc).isoformat()
        keep = (old or {}).get("photo") if "photo" not in req else picture
        idea.update(revision=version + 1, added=index.get("added", now), updated=now, hasPhoto=bool(keep))
        if keep:
            idea["credit"] = keep.get("credit", "")
        packs.store(ws, plans.PACK, {"index": idea, "photo": keep}, write=True, group=GROUP, key=idea["id"])
    return {"idea": idea}


def remove(ws, req) -> dict:
    if not isinstance(req, dict):
        raise ValueError("消す候補を指定してください")
    key = plans._trip_id(req.get("id"))
    with plans._write_lock(ws):
        old = packs.store(ws, plans.PACK, group=GROUP, key=key)
        if not old or not old.get("index"):
            return {"deleted": True}
        if old["index"]["revision"] != req.get("expected"):
            raise ValueError("この候補は別の画面で更新されました。一覧を更新してください")
        packs.store(ws, plans.PACK, {"index": None, "photo": None}, write=True, group=GROUP, key=key)
    return {"deleted": True}


def photo_file(path: str, meta: dict) -> dict:
    """AI が保存した写真のファイルを、しおり用の JPEG（90KiB まで）にする。"""
    source = Path(path).expanduser()
    if not source.is_file():
        raise ValueError(f"写真のファイルが見つかりません: {path}")
    body = source.read_bytes()
    if not (body.startswith(b"\xff\xd8\xff") and len(body) <= plans.PHOTO_MAX):
        if not image_convert.available():
            raise ValueError(f"写真を90KiB以下の JPEG にしてください。{image_convert.INSTALL}")
        for edge, quality in ((1400, 80), (1100, 72), (900, 66), (700, 60)):
            body = image_convert.resize(source, "jpeg", edge, quality)
            if len(body) <= plans.PHOTO_MAX:
                break
    image = "data:image/jpeg;base64," + base64.b64encode(body).decode("ascii")
    return plans._photo({**meta, "image": image})
