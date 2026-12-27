"""クローゼットの台帳と写真。写真の追加・差し替えを台帳の版と一緒に確定する。"""
from __future__ import annotations

import base64
import binascii
from contextlib import contextmanager
from datetime import date, datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import re
import tempfile
import uuid

SHAPES = {"top": ("short", "long", "sleeveless"), "bottom": ("trousers", "skirt", "shorts"),
          "outer": ("jacket", "coat"), "dress": ("short", "long", "sleeveless"),
          "shoes": (), "accessory": ("bag", "hat", "scarf")}
ANGLES = ("front", "right", "back", "left")
IMAGE_KEY = re.compile(r"[a-f0-9]{64}")
SCAN_BOUNDARY = re.compile(rb"\xff(?![\xff\x00\xd0-\xd7])")
MAX_JPEG = 3 * 1024 * 1024
LEDGER = "wardrobe.private.json"


def _directory(ws):
    return ws / "data" / "wardrobe"


def load(ws):
    try:
        state = json.loads((_directory(ws) / LEDGER).read_text(encoding="utf-8"))
        if (isinstance(state, dict) and type(state.get("revision")) is int and state["revision"] >= 0
                and isinstance(state.get("items"), list) and isinstance(state.get("looks"), list)
                and isinstance(state.get("photos"), dict)):
            return state
    except FileNotFoundError:
        return {"revision": 0, "items": [], "looks": [], "photos": {}}
    except (UnicodeError, ValueError):
        pass
    raise ValueError("クローゼットの台帳を開けません。data/wardrobe/ の記録を確認してください")


def _atomic(path, data):
    with tempfile.NamedTemporaryFile(dir=path.parent, prefix=".wardrobe-", delete=False) as stream:
        tmp = Path(stream.name)
        try:
            stream.write(data)
            stream.flush()
            os.fsync(stream.fileno())
            stream.close()
            tmp.replace(path)
        finally:
            tmp.unlink(missing_ok=True)


@contextmanager
def locked(ws):
    # flock は CLI と serve の間でも版確認・差し替え・不要になった写真の削除を直列化する。
    folder = _directory(ws)
    if (folder.resolve() != ws.resolve() / "data" / "wardrobe"
            or any((folder / child).is_symlink() for child in ("media", ".gitignore", ".lock", LEDGER))):
        raise ValueError("クローゼットの保存先を確認してください。ワークスペース内の実フォルダを使用します")
    folder.mkdir(mode=0o700, parents=True, exist_ok=True)
    ignore = folder / ".gitignore"
    if not ignore.exists():
        _atomic(ignore, b"*\n")
    with (folder / ".lock").open("a+b") as lock:
        if os.name == "nt":
            import msvcrt
            if lock.tell() == 0:
                lock.write(b"0")
                lock.flush()
            lock.seek(0)
            msvcrt.locking(lock.fileno(), msvcrt.LK_LOCK, 1)
        else:
            import fcntl
            fcntl.flock(lock, fcntl.LOCK_EX)
        yield folder


def _text(value, label, limit, required=False):
    if not isinstance(value, str) or len(value.strip()) > limit:
        raise ValueError(f"{label}は{limit}字以内で入力してください")
    value = value.strip()
    if not value and required:
        raise ValueError(f"{label}を入力してください")
    return value


def _row(rows, key):
    row = next((entry for entry in rows if entry["id"] == key), None)
    if row is None:
        raise ValueError("記録が見つかりません。画面を開き直してください")
    return row


def _now():
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds")


def _record(rows, change):
    if "id" in change:
        return _row(rows, change["id"])
    record = {"id": uuid.uuid4().hex, "createdAt": _now()}
    rows.append(record)
    return record


def _item(state, change):
    row = _record(state["items"], change)
    for key, label, limit in (("name", "服の名前", 120), ("brand", "ブランド", 120),
                              ("store", "購入店", 200), ("note", "メモ", 3000)):
        row[key] = _text(change.get(key, row.get(key, "")), label, limit, required=key == "name")
    status = change.get("status", row.get("status", "owned"))
    if status not in ("owned", "wishlist"):
        raise ValueError("持っている服・気になる服のいずれかを選んでください")
    category = change.get("category", row.get("category", "top"))
    if not isinstance(category, str) or category not in SHAPES:
        raise ValueError("服の種類を選んでください")
    shape = change.get("shape", row.get("shape", "") if row.get("category") == category else "")
    if shape != "" and shape not in SHAPES[category]:
        raise ValueError("服の種類に合う形を選んでください")
    color = change.get("color", row.get("color", "#888888"))
    if not isinstance(color, str) or not re.fullmatch(r"#[0-9a-fA-F]{6}", color):
        raise ValueError("服の色を選んでください")
    purchased = change.get("purchasedOn", row.get("purchasedOn", ""))
    if purchased != "":
        try:
            if not isinstance(purchased, str) or date.fromisoformat(purchased).isoformat() != purchased:
                raise ValueError
        except ValueError:
            raise ValueError("購入日は年月日で入力してください") from None
    row.update(status=status, category=category, shape=shape, color=color.lower(), purchasedOn=purchased,
               photo=row.get("photo", ""), updatedAt=_now())
    for look in state["looks"]:
        if row["id"] in look["itemIds"]:
            _look_items(look["itemIds"], state["items"])
    return row


def _look_items(keys, items):
    if not isinstance(keys, list) or not 1 <= len(keys) <= len(SHAPES):
        raise ValueError("コーデには少なくとも1着、種類ごとに1点まで選んでください")
    categories = [_row(items, key)["category"] for key in keys]
    if len(set(categories)) != len(keys):
        raise ValueError("コーデに同じ種類の服が重なります。組み合わせを見直してください")
    if "dress" in categories and ("top" in categories or "bottom" in categories):
        raise ValueError("ワンピースはトップス・ボトムスと入れ替えてください")
    return list(keys)


def _remove_item(state, key):
    state["items"].remove(_row(state["items"], key))
    for look in list(state["looks"]):
        if key in look["itemIds"]:
            look["itemIds"].remove(key)
            if look["itemIds"]:
                look["updatedAt"] = _now()
            else:
                state["looks"].remove(look)


def _jpeg_bytes(value):
    prefix = "data:image/jpeg;base64,"
    if (not isinstance(value, str) or not value.startswith(prefix)
            or len(value) > len(prefix) + 4 * ((MAX_JPEG + 2) // 3)):
        raise ValueError("写真は3 MB以内のJPEGで指定してください")
    try:
        raw = base64.b64decode(value[len(prefix):], validate=True)
    except (ValueError, binascii.Error):
        raise ValueError("写真のデータを開けません") from None
    if len(raw) > MAX_JPEG or not raw.startswith(b"\xff\xd8"):
        raise ValueError("JPEGの写真を選んでください")
    # ブラウザのJPEGを検査し、EXIF・コメントなどアプリケーション固有のセグメントを除く。
    clean = bytearray(raw[:2])
    offset = 2
    has_size = has_scan = has_quant = has_huffman = False
    while offset + 1 < len(raw) and raw[offset] == 255:
        while offset < len(raw) and raw[offset] == 255:
            offset += 1
        if offset == len(raw):
            break
        marker = raw[offset]
        offset += 1
        if marker == 0xd9:
            if has_size and has_scan and has_quant and has_huffman and offset == len(raw):
                return bytes(clean) + b"\xff\xd9"
            break
        if offset + 2 > len(raw):
            break
        length = int.from_bytes(raw[offset:offset + 2], "big")
        end = offset + length
        if length < 2 or end > len(raw):
            break
        if marker in (0xc0, 0xc1, 0xc2):
            if length < 11 or raw[offset + 2] != 8:
                break
            height = int.from_bytes(raw[offset + 3:offset + 5], "big")
            width = int.from_bytes(raw[offset + 5:offset + 7], "big")
            if not (1 <= height <= 2048 and 1 <= width <= 2048):
                raise ValueError("写真の長辺は2048ピクセル以内に縮小してください")
            has_size = True
        elif marker == 0xdb:
            has_quant = True
        elif marker == 0xc4:
            has_huffman = True
        if marker == 0xda:
            if not has_size or length < 8:
                break
            # 圧縮スキャン内の ff00 と再開マーカーは画像本体の一部。
            boundary = SCAN_BOUNDARY.search(raw, end)
            if not boundary or boundary.start() == end:
                break
            end = boundary.start()
            has_scan = True
        if not (0xe0 <= marker <= 0xef or marker == 0xfe):
            clean.extend((255, marker))
            clean.extend(raw[offset:end])
        offset = end
    raise ValueError("JPEGの写真が壊れています。写真を選び直してください")


def references(state):
    return {row[side] for row in state["items"] for side in ("photo", "backPhoto") if row.get(side)} | set(state["photos"].values())


def _image_path(folder, key):
    return folder / "media" / f"{key}.private.jpg"


def image_path(ws, key):
    if not isinstance(key, str) or not IMAGE_KEY.fullmatch(key) or key not in references(load(ws)):
        raise FileNotFoundError("写真が見つかりません")
    path = _image_path(_directory(ws), key)
    if path.is_symlink() or path.resolve() != path:
        raise FileNotFoundError("写真が見つかりません")
    return path


def image(ws, key):
    return image_path(ws, key).read_bytes()


def _change(state, request, photo_key, back_key):
    action = request.get("action")
    if action == "item.save":
        row = _item(state, request)
        if "photoData" in request:
            row["photo"] = photo_key
        if "backPhotoData" in request:
            row["backPhoto"] = back_key
    elif action == "item.remove":
        _remove_item(state, request.get("id"))
    elif action == "look.save":
        row = _record(state["looks"], request)
        row["name"] = _text(request.get("name", row.get("name")), "コーデの名前", 120, required=True)
        row["itemIds"] = _look_items(request.get("itemIds", row.get("itemIds")), state["items"])
        row["updatedAt"] = _now()
    elif action == "look.remove":
        state["looks"].remove(_row(state["looks"], request.get("id")))
    elif action == "photo.set":
        angle = request.get("angle")
        if angle not in ANGLES or "photoData" not in request:
            raise ValueError("全身写真の向きと写真を指定してください")
        if photo_key:
            state["photos"][angle] = photo_key
        else:
            state["photos"].pop(angle, None)
    else:
        raise ValueError("クローゼットの操作を指定してください")


def save(ws, request):
    if not isinstance(request, dict) or type(request.get("revision")) is not int or request["revision"] < 0:
        raise ValueError("保存前にクローゼットを読み込んでください")
    pictures = {}   # key → bytes
    keys = {"photoData": "", "backPhotoData": ""}
    for name, actions in (("photoData", ("item.save", "photo.set")), ("backPhotoData", ("item.save",))):
        if request.get(name, "") == "":
            continue
        if request.get("action") not in actions:
            raise ValueError("写真を保存する服か向きを選んでください")
        raw = _jpeg_bytes(request[name])
        keys[name] = hashlib.sha256(raw).hexdigest()
        pictures[keys[name]] = raw
    with locked(ws) as folder:
        state = load(ws)
        if request["revision"] != state["revision"]:
            raise ValueError("別の画面でクローゼットが更新されました。最新の記録を読み直してください")
        previous = references(state)
        _change(state, request, keys["photoData"], keys["backPhotoData"])
        state["revision"] += 1
        added = []
        for key, raw in pictures.items():
            target = _image_path(folder, key)
            if not target.exists():
                target.parent.mkdir(mode=0o700, exist_ok=True)
                _atomic(target, raw)
                added.append((key, target))
        try:
            _atomic(folder / LEDGER, (json.dumps(state, ensure_ascii=False, indent=2) + "\n").encode("utf-8"))
        except OSError:
            for key, target in added:
                if key not in previous:
                    target.unlink(missing_ok=True)
            raise
        # 写真→台帳の順で保存する。前回この間に停止しても、未参照の実体を次の保存で回収する。
        active = references(state)
        for picture in (folder / "media").glob("*.private.jpg"):
            key = picture.name.removesuffix(".private.jpg")
            if IMAGE_KEY.fullmatch(key) and key not in active:
                picture.unlink(missing_ok=True)
    return state
