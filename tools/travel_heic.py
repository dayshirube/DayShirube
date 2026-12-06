"""ブラウザで開けない iPhone の写真（HEIC・HEIF）を JPEG に変換する。

画面は変換した JPEG をさらに縮小して保存する。元の写真はワークスペースに残さない。
"""
from __future__ import annotations

import base64
import binascii
import tempfile
from pathlib import Path

import image_convert

MAX_BYTES = 40 * 1024 * 1024
MAX_EDGE = 2400


def convert(req) -> dict:
    if not isinstance(req, dict) or not isinstance(req.get("data"), str):
        raise ValueError("変換する写真を指定してください")
    if len(req["data"]) > (MAX_BYTES + 2) // 3 * 4:
        raise ValueError("写真が大きすぎます（40MB まで）")
    try:
        body = base64.b64decode(req["data"], validate=True)
    except (ValueError, binascii.Error) as exc:
        raise ValueError("写真を読み取れません。選び直してください") from exc
    if len(body) > MAX_BYTES:
        raise ValueError("写真が大きすぎます（40MB まで）")
    if not image_convert.is_heif(body):
        raise ValueError("HEIC・HEIF の写真ではありません")
    if not image_convert.available():
        raise ValueError(f"HEIC を変換できません。写真アプリで JPEG に書き出してください。{image_convert.INSTALL}")
    with tempfile.TemporaryDirectory(prefix="travel-heic-") as tmp:
        source = Path(tmp) / "photo.heic"
        source.write_bytes(body)
        try:
            jpeg = image_convert.resize(source, "jpeg", MAX_EDGE, keep_metadata=True)
        except ValueError as exc:
            raise ValueError("HEIC の写真を変換できませんでした。写真アプリで JPEG に書き出してから選んでください") from exc
    return {"image": "data:image/jpeg;base64," + base64.b64encode(jpeg).decode("ascii")}
