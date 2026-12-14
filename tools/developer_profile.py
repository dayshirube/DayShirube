"""開発者プロフィール（名前・アイコン・ID・ひとこと・リンク）。Cloud の接続先・利用者ごとにワークスペースで保管する。

アイコンは画面で正方形の PNG に縮めて3つの大きさで受け取る。
  author_icon 256px（自分の画面・開発者ページ）/ public_icon 128px（置き場の developers）/ pack_icon 64px（パックの pack.yaml）
パックには 64px を写す（古い版の本体も読める大きさ）。詳しくは docs/packs.md の「開発者ページ」。
"""
import base64
import hashlib
import json
import re
from pathlib import Path
from tempfile import NamedTemporaryFile

import cloud_link

PNG = "data:image/png;base64,"
ID_RE = re.compile(r"^[a-z0-9][a-z0-9-]{1,31}$")
LINK_RE = re.compile(r"^https://[^\s<>\"']{3,200}$")
MAX_BIO = 160
MAX_LINKS = 3
# 大きさごとの data URL の上限（文字数）
LIMITS = {64: 32768, 128: 65536, 256: 262144}
# The official name. Only catalog maintainers publish under it (the catalog's CI and pack_propose check this).
OFFICIAL_ID = "dayshirube"
OFFICIAL_NAME = "DayShirube"


def profile_path(ws: Path) -> Path:
    conf = cloud_link.load(ws) or {}
    identity = str(conf.get("user") or "")
    key = hashlib.sha256((conf.get("url", "") + "\0" + identity).encode()).hexdigest() if identity else "local"
    return ws / "data" / "developer_profiles" / (key + ".json")


def _png_side(value) -> int:
    """正方形の PNG の data URL なら一辺の長さ、違えば 0"""
    if not isinstance(value, str) or len(value) > max(LIMITS.values()) or not value.startswith(PNG):
        return 0
    try:
        raw = base64.b64decode(value[len(PNG):], validate=True)
    except ValueError:
        return 0
    if not (raw.startswith(b"\x89PNG\r\n\x1a\n") and raw[12:16] == b"IHDR" and raw[16:20] == raw[20:24]):
        return 0
    side = int.from_bytes(raw[16:20], "big")
    return side if side in LIMITS and len(value) <= LIMITS[side] else 0


def avatar(value, sizes=(64,)) -> str:
    """sizes のどれかの大きさの正方形 PNG なら value、違えば空。パック・置き場のパックごとは 64 だけ"""
    return value if _png_side(value) in sizes else ""


def links(value) -> list[str]:
    if isinstance(value, str):
        value = value.splitlines()
    if not isinstance(value, list):
        return []
    out = [str(x).strip() for x in value if isinstance(x, str) and LINK_RE.match(str(x).strip())]
    return list(dict.fromkeys(out))[:MAX_LINKS]


def bio(value) -> str:
    if not isinstance(value, str):
        return ""
    return "".join(c for c in value.strip() if c == "\n" or ord(c) >= 32)[:MAX_BIO]


def is_official(manifest: dict) -> bool:
    """Whether a pack (pack.yaml or a catalog entry) claims the official name.
    Older catalogs wrote only author: DayShirube, without author_id."""
    m = manifest or {}
    aid = m.get("author_id")
    return aid == OFFICIAL_ID or (not aid and m.get("author") == OFFICIAL_NAME)


def reserved_name(name: str) -> bool:
    return "".join(str(name or "").split()).lower() == OFFICIAL_ID


def dev_id(value) -> str:
    return value if isinstance(value, str) and ID_RE.match(value) else ""


def entry(raw) -> dict:
    """置き場（catalog.json）の developers の1件を、画面に出せる形に整える。id が無ければ空"""
    if not isinstance(raw, dict) or not dev_id(raw.get("id")):
        return {}
    return {"id": raw["id"], "name": str(raw.get("name") or raw["id"])[:60], "icon": avatar(raw.get("icon"), (64, 128)),
            "bio": bio(raw.get("bio")), "links": links(raw.get("links"))}


def read(ws: Path) -> dict:
    if not (ws / "data" / "developer_profiles").is_dir():
        return {}
    try:
        profile = json.loads(profile_path(ws).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    if not isinstance(profile, dict):
        return {}
    icon = avatar(profile.get("author_icon"), (64, 256))
    small = avatar(profile.get("pack_icon")) or avatar(icon)            # 以前の 64px だけの保存も読める
    return {"author": str(profile.get("author") or "")[:60], "author_icon": icon,
            "public_icon": avatar(profile.get("public_icon"), (128, 64)) or small, "pack_icon": small,
            "id": dev_id(profile.get("id")), "bio": bio(profile.get("bio")), "links": links(profile.get("links"))}


def save(ws: Path, req: dict) -> None:
    name = req.get("author", "")
    if not isinstance(name, str) or len(name.strip()) > 60 or any(ord(c) < 32 for c in name):
        raise ValueError("開発者名は60文字以内で入力してください")
    if reserved_name(name):
        raise ValueError(f"「{OFFICIAL_NAME}」は公式の名義です。自分の開発者名にはできません")
    ident = req.get("id") or ""
    if ident and not dev_id(ident):
        raise ValueError("開発者 ID は英小文字・数字・ハイフンの2〜32文字にしてください（例: tanaka-dev）")
    if ident == OFFICIAL_ID:
        raise ValueError(f"開発者 ID「{OFFICIAL_ID}」は公式の名義です。自分の ID にはできません")
    text = req.get("bio") or ""
    if not isinstance(text, str) or len(text.strip()) > MAX_BIO:
        raise ValueError(f"ひとことは{MAX_BIO}文字以内で入力してください")
    raw_links = req.get("links") or []
    raw_links = raw_links.splitlines() if isinstance(raw_links, str) else raw_links
    given = [str(x).strip() for x in raw_links if str(x).strip()] if isinstance(raw_links, list) else []
    if len(given) > MAX_LINKS or links(given) != list(dict.fromkeys(given)):
        raise ValueError(f"リンクは https で始まる URL を{MAX_LINKS}つまで入力してください")
    icons = {"author_icon": (256, 64), "public_icon": (128, 64), "pack_icon": (64,)}
    for key, sizes in icons.items():
        if req.get(key) and not avatar(req.get(key), sizes):
            raise ValueError("アイコンの画像を読み込めません")
    path = profile_path(ws)
    path.parent.mkdir(parents=True, exist_ok=True)
    data = {"author": name.strip(), "id": ident, "bio": bio(text), "links": links(given),
            **{key: req.get(key) or "" for key in icons}}
    with NamedTemporaryFile(dir=path.parent, mode="w", encoding="utf-8", delete=False) as tmp:
        json.dump(data, tmp, ensure_ascii=False)
    Path(tmp.name).replace(path)

