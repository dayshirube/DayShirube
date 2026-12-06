"""旅ごとの写真帳。予定と別の個別記録で画像を保存し、一覧は見出しだけを返す。"""
from datetime import datetime, timezone
import re

import packs
import travel_plans as plans


def _group(ws, trip):
    plans.load(ws, trip)
    return "album-" + trip


def _record(ws, trip, key):
    group = _group(ws, trip)
    return packs.store(ws, plans.PACK, group=group, key=plans._trip_id(key))


def listing(ws, trip, *, summary=False):
    rows = packs.store_records(ws, plans.PACK, _group(ws, trip))
    photos = sorted((r for r in rows.values() if r), key=lambda r: (not r["date"], r["date"], not r.get("time"), r.get("time", ""), r["added"], r["id"]))
    if summary:
        return {"count": len(photos), "firstId": photos[0]["id"] if photos else None}
    return {"photos": photos}


def load(ws, trip, key, *, thumbnail=False):
    record = _record(ws, trip, key)
    if not record or not record["index"]:
        raise ValueError("写真が見つかりません。アルバムを更新してください")
    if thumbnail:
        return {"image": record["thumbnail"]}
    return {"photo": {**record["index"], "image": record["image"]}, "revision": record["index"]["revision"]}


def _images(photo):
    thumb = photo.get("thumbnail")
    if not isinstance(thumb, str) or len(thumb) > 48 * 1024:
        raise ValueError("サムネイルが大きすぎるか、読み込めません")
    try:
        return {key: plans._photo({"image": photo.get(key)})["image"] for key in ("image", "thumbnail")}
    except ValueError as exc:
        raise ValueError("アルバム用のJPEG写真を読み取れません。写真を選び直してください") from exc


def _revision(req):
    if not isinstance(req, dict):
        raise ValueError("写真と読み込んだ版を指定してください")
    expected = req.get("expected")
    if type(expected) is not int or expected < 0:
        raise ValueError("アルバムを開き直し、写真の版を確認してください")
    return expected


def save(ws, req):
    expected = _revision(req)
    key = plans._trip_id(req.get("id"))
    group = _group(ws, req.get("trip"))
    photo = req.get("photo")
    if not isinstance(photo, dict):
        raise ValueError("写真の内容を指定してください")
    time = plans._text(photo.get("time", ""), "撮影時刻", 5)
    if time and not re.fullmatch(r"(?:[01][0-9]|2[0-3]):[0-5][0-9]", time):
        raise ValueError("撮影時刻は24時間表記 HH:MM で入力してください")
    item = photo.get("item", "")
    if not isinstance(item, str) or (item and not re.fullmatch(r"[a-zA-Z0-9_-]{1,64}", item)):
        raise ValueError("写真に結びつける予定のIDを確認してください")
    details = {
        "date": plans._date(photo.get("date"), "撮影日"), "time": time, "item": item,
        "place": plans._text(photo.get("place", ""), "撮影場所", 240),
        "note": plans._text(photo.get("note", ""), "ひとこと", 2000),
    }
    images = _images(photo) if "image" in photo or "thumbnail" in photo else None
    with plans._write_lock(ws):
        old = packs.store(ws, plans.PACK, group=group, key=key)
        if old and not old["index"]:
            raise ValueError("この写真はすでに削除されています。アルバムを更新してください")
        index = old["index"] if old else {}
        for field in ("time", "item"):  # 撮影時刻・予定を知らない古い画面の編集でも消さない。
            if field not in photo:
                details[field] = index.get(field, "")
        version = index.get("revision", 0)
        if old and expected in (version - 1, version) and all(index.get(k, "") == v for k, v in details.items()):
            if not images or all(old[k] == v for k, v in images.items()):
                return {"index": index}
        if version != expected:
            raise ValueError("写真が更新されています。アルバムを更新してもう一度編集してください")
        if not old and not images:
            raise ValueError("追加する写真を選んでください")
        now = datetime.now(timezone.utc).isoformat()
        index = {**details, "id": key, "revision": version + 1, "added": index.get("added", now), "updated": now}
        packs.store(ws, plans.PACK, {**(old or {}), **(images or {}), "index": index}, write=True, group=group, key=key)
        return {"index": index}


def remove(ws, req):
    expected = _revision(req)
    key = plans._trip_id(req.get("id"))
    group = _group(ws, req.get("trip"))
    with plans._write_lock(ws):
        old = packs.store(ws, plans.PACK, group=group, key=key)
        if old and not old["index"] and old["deletedRevision"] == expected:
            return {"deleted": True}
        if not old or not old["index"] or old["index"]["revision"] != expected:
            raise ValueError("写真の状態が変わりました。アルバムを更新してください")
        # 送信途中の古い追加要求で同じ写真が復活しないよう、消した版だけを残す。
        packs.store(ws, plans.PACK, {"index": None, "deletedRevision": expected}, write=True, group=group, key=key)
        return {"deleted": True}
