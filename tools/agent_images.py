"""DayShirube AI が画像を見るための部品（read で開いた PNG・JPEG を、AI への入力の画像にする）。

- 図（drawio png・doc shot）を画像にして AI が自分で見て直すために使う。
- 大きい画像は Mac の sips または ImageMagick で縮める。
- 会話に残す画像は直近の KEEP 件だけ。古い画像は文字の印に置き換える（中継に送る大きさと代金を抑える）。
"""
from __future__ import annotations

import base64
import struct
from pathlib import Path

import image_convert

TYPES = {".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif"}
MAX_B64 = 180_000      # 1枚の上限（base64 の文字数）。入口は 1 枚 250,000 文字まで受け付ける
MAX_SIDE = 1600        # 縮めるときの長い辺（px）
KEEP = 2               # 会話に残す画像の数
MARK = "[DayShirube] read で開いた画像"
DROPPED = "（前に見た画像。必要なら read で開き直す）"


def supported(f: Path) -> bool:
    return f.suffix.lower() in TYPES


def _size(data: bytes) -> tuple[int, int] | None:
    try:
        if data[:8] == b"\x89PNG\r\n\x1a\n":
            return struct.unpack(">II", data[16:24])
        if data[:6] in (b"GIF87a", b"GIF89a"):
            return struct.unpack("<HH", data[6:10])
        if data[:2] == b"\xff\xd8":   # JPEG: SOF の印を探す
            i = 2
            while i < len(data) - 9:
                if data[i] != 0xFF:
                    i += 1
                    continue
                m, n = data[i + 1], struct.unpack(">H", data[i + 2:i + 4])[0]
                if m in (0xC0, 0xC1, 0xC2):
                    h, w = struct.unpack(">HH", data[i + 5:i + 9])
                    return w, h
                i += 2 + n
    except struct.error:
        pass
    return None


def _shrink(f: Path) -> bytes:
    """まず PNG を試し、転送の上限に収まらなければ JPEG にする。"""
    if not image_convert.available():
        raise ValueError(f"画像が大きすぎます。小さくしてから開いてください。{image_convert.INSTALL}")
    for fmt, edge, quality in (("png", MAX_SIDE, 85), ("jpeg", MAX_SIDE, 75), ("jpeg", MAX_SIDE, 55),
                                ("jpeg", 1200, 55), ("jpeg", 900, 50)):
        try:
            data = image_convert.resize(f, fmt, edge, quality)
        except ValueError:
            continue
        if len(data) <= MAX_B64 // 4 * 3:
            return data
    raise ValueError("画像が大きすぎて縮めきれません")


def load(f: Path) -> tuple[str, str]:
    """(data URL, 説明の一行)。読めないときは ValueError。"""
    data = f.read_bytes()
    size = _size(data)
    if len(base64.b64encode(data)) > MAX_B64 or (size and max(size) > MAX_SIDE):
        data = _shrink(f)
        size = _size(data)
    mime = TYPES[f.suffix.lower()]
    if data.startswith(b"\xff\xd8"):
        mime = "image/jpeg"
    elif data.startswith(b"\x89PNG\r\n\x1a\n"):
        mime = "image/png"
    url = f"data:{mime};base64," + base64.b64encode(data).decode()
    return url, (f"{size[0]}x{size[1]}" if size else "大きさ不明")


def message(seen: list[tuple[str, str]]) -> dict:
    """read で開いた画像を、道具の結果のすぐあとに渡す項目（入口が受け付ける形）。"""
    text = MARK + ": " + "、".join(p for p, _ in seen)
    return {"role": "user", "content": [{"type": "input_text", "text": text}]
            + [{"type": "input_image", "image_url": u, "detail": "auto"} for _, u in seen]}


def _is_image_item(it: dict) -> bool:
    return isinstance(it.get("content"), list) and any(c.get("type") == "input_image" for c in it["content"])


def drop_old(items: list[dict], keep: int = KEEP) -> list[dict]:
    """新しいほうから keep 枚を残し、それより古い画像を文字の印に置き換える（items はそのまま）。"""
    out, left = list(items), keep
    for i in range(len(out) - 1, -1, -1):
        it = out[i]
        if not _is_image_item(it):
            continue
        parts = []
        for c in reversed(it["content"]):
            if c.get("type") == "input_image":
                if left > 0:
                    left -= 1
                    parts.append(c)
                else:
                    parts.append({"type": "input_text", "text": DROPPED})
            else:
                parts.append(c)
        out[i] = {**it, "content": list(reversed(parts))}
    return out
