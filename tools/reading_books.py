"""読書記録の本探し。書名か ISBN から、書誌（書名・著者・ページ数・出版社）・表紙・新聞などの書評の掲載を集める。

- 書名: Open Library の全文検索（日本語の書名でも当たる）→ 見つかった日本の ISBN を openBD で補う。
- ISBN: openBD（版元ドットコムの書誌。日本の本に強い）と Open Library。
- 表紙: Open Library と openBD の画像だけを取りに行き、data URL にして本棚に保存する（画面は外へ通信しない）。
国立国会図書館サーチは営利の利用に申請が要るため使わない。
"""
from __future__ import annotations

import base64
from collections import OrderedDict
from datetime import datetime, timezone
from http.client import HTTPException
import json
import re
import threading
import time
from urllib.error import HTTPError
from urllib.parse import urlencode, urlparse
from urllib.request import Request, urlopen

AGENT = "DayShirube/ReadingLog"
OPENBD = "https://api.openbd.jp/v1/get"
OPENLIBRARY = "https://openlibrary.org/search.json"
COVER_HOSTS = ("covers.openlibrary.org", "cover.openbd.jp")
COVER_FINAL_HOSTS = COVER_HOSTS + ("archive.org",)   # Open Library の表紙は archive.org へ転送される
COVER_MAX = 400 * 1024
_cache: OrderedDict = OrderedDict()
_cache_seconds = 6 * 60 * 60
_lock = threading.Lock()
_next_openlibrary = 0.0


def isbn_of(text: str) -> str:
    """ISBN として読める文字列なら、数字だけ（末尾の X は大文字）にして返す。"""
    raw = re.sub(r"[\s\-‐－―]", "", str(text or "")).upper()
    raw = raw[4:] if raw.startswith("ISBN") else raw
    if re.fullmatch(r"97[89]\d{10}", raw) or re.fullmatch(r"\d{9}[\dX]", raw):
        return raw
    return ""


def _fetch(url: str, *, limit: int = 512 * 1024, timeout: float = 8):
    request = Request(url, headers={"User-Agent": AGENT, "Accept": "application/json"})
    with urlopen(request, timeout=timeout) as response:
        body = response.read(limit + 1)
    if len(body) > limit:
        raise ValueError("response too large")
    return json.loads(body)


def _person(name: str) -> str:
    """「岸見, 一郎, 1956-」→「岸見一郎」、「Clear, James」→「James Clear」。"""
    parts = [p.strip() for p in str(name).split(",") if p.strip() and not re.fullmatch(r"[\d\-–?.]+", p.strip())]
    if len(parts) >= 2:
        family, given = parts[0], parts[1]
        return f"{given} {family}" if (family + given).isascii() else family + given
    return parts[0] if parts else ""


def _main_title(title: str) -> str:
    return re.split(r"\s+:\s+", str(title).strip(), maxsplit=1)[0].strip()


def _month(value: str) -> str:
    value = re.sub(r"\D", "", str(value or ""))
    if len(value) >= 6:
        return f"{value[:4]}-{value[4:6]}"
    return value[:4]


def _openbd(isbns: list[str]) -> dict:
    """ISBN → 書誌。見つからない ISBN は入れない。"""
    if not isbns:
        return {}
    data = _fetch(OPENBD + "?" + urlencode({"isbn": ",".join(isbns[:20])}))
    found = {}
    for isbn, row in zip(isbns, data if isinstance(data, list) else []):
        if not isinstance(row, dict):
            continue
        summary = row.get("summary") or {}
        detail = ((row.get("onix") or {}).get("DescriptiveDetail") or {})
        names = [_person((c.get("PersonName") or {}).get("content", "")) for c in detail.get("Contributor") or []
                 if isinstance(c, dict)]
        pages = None
        for extent in detail.get("Extent") or []:
            value = str((extent or {}).get("ExtentValue", ""))
            if value.isdigit() and 0 < int(value) < 100000:
                pages = int(value)
                break
        reviews = []
        for r in ((row.get("hanmoto") or {}).get("reviews") or [])[:8]:
            if not isinstance(r, dict) or not r.get("source"):
                continue
            link = str(r.get("link") or "")
            reviews.append({"source": str(r["source"])[:80], "reviewer": str(r.get("reviewer") or "")[:120],
                            "date": str(r.get("appearance") or "")[:10],
                            "link": link if link.startswith("https://") and len(link) <= 500 else ""})
        cover = str(summary.get("cover") or "")
        found[isbn] = {
            "title": _main_title(summary.get("title") or ""), "author": "、".join(n for n in names if n)[:240],
            "publisher": str(summary.get("publisher") or "")[:120], "published": _month(summary.get("pubdate")),
            "totalPages": pages, "isbn": isbn, "pressReviews": reviews,
            "coverUrl": cover if urlparse(cover).hostname in COVER_HOSTS else "",
        }
    return found


def _openlibrary(params: dict) -> list:
    global _next_openlibrary
    with _lock:   # 匿名の利用は毎秒1回まで
        wait = _next_openlibrary - time.monotonic()
        _next_openlibrary = max(_next_openlibrary, time.monotonic()) + 1
    if wait > 0:
        time.sleep(min(wait, 3))
    fields = "key,title,author_name,isbn,cover_i,number_of_pages_median,first_publish_year,publisher"
    data = _fetch(OPENLIBRARY + "?" + urlencode({**params, "fields": fields, "limit": 10}))
    rows = []
    for doc in data.get("docs") or []:
        if not isinstance(doc, dict) or not isinstance(doc.get("title"), str):
            continue
        isbns = [i for i in doc.get("isbn") or [] if isinstance(i, str) and isbn_of(i) == i]
        japanese = [i for i in isbns if i.startswith("9784")]
        isbn = params.get("isbn") or (japanese or [i for i in isbns if len(i) == 13] or isbns or [""])[0]
        cover = doc.get("cover_i")
        pages = doc.get("number_of_pages_median")
        rows.append({
            "title": doc["title"][:240], "author": "、".join(a for a in (doc.get("author_name") or [])[:3] if isinstance(a, str))[:240],
            "publisher": next((p for p in doc.get("publisher") or [] if isinstance(p, str)), "")[:120],
            "published": str(doc.get("first_publish_year") or ""), "isbn": isbn, "pressReviews": [],
            "totalPages": pages if type(pages) is int and 0 < pages < 100000 else None,
            "coverUrl": f"https://covers.openlibrary.org/b/id/{cover}-M.jpg" if type(cover) is int else "",
        })
    return rows


def _merge(base: dict, extra: dict) -> dict:
    """openBD（その版の日本語の書誌）を優先し、欠けている欄だけ Open Library（作品全体の値）で補う。"""
    out = dict(extra)
    out.update({key: value for key, value in base.items() if value not in ("", None, [])})
    return out


def search(query: str) -> dict:
    query = str(query or "").strip()
    if not query or len(query) > 240:
        raise ValueError("探す書名か ISBN を240文字以内で入力してください")
    isbn = isbn_of(query)
    key = isbn or " ".join(query.casefold().split())
    with _lock:
        hit = _cache.get(key)
        if hit and hit[0] > time.monotonic():
            return hit[1]
    failures = 0
    try:
        rows = _openlibrary({"isbn": isbn} if isbn else {"q": query})
    except (OSError, ValueError, HTTPException, HTTPError):
        rows, failures = [], failures + 1
    wanted = [isbn] if isbn else list(dict.fromkeys(r["isbn"] for r in rows if r["isbn"].startswith("9784")))
    try:
        bd = _openbd(wanted)
    except (OSError, ValueError, HTTPException, HTTPError):
        bd, failures = {}, failures + 1
    merged, seen = [], set()
    for row in rows or ([{"title": "", "author": "", "publisher": "", "published": "", "isbn": isbn,
                          "pressReviews": [], "totalPages": None, "coverUrl": ""}] if isbn in bd else []):
        item = _merge(bd.get(row["isbn"], {}), row)
        mark = item["isbn"] or item["title"]
        if item["title"] and mark not in seen:
            seen.add(mark)
            merged.append(item)
    # 書名の検索は Open Library が頼り。つながらなければ「見つからない」ではなく「つながらない」と返す。
    if not merged and (failures == 2 or (failures and not isbn)):
        return {"status": "unavailable", "candidates": []}
    result = {"status": "ok", "candidates": merged[:8], "checkedAt": datetime.now(timezone.utc).isoformat(timespec="seconds")}
    if failures:
        return result   # 一部しか取れなかった結果は控えに残さない
    with _lock:
        _cache[key] = (time.monotonic() + _cache_seconds, result)
        while len(_cache) > 64:
            _cache.popitem(last=False)
    return result


IMAGE_KINDS = {b"\xff\xd8\xff": "image/jpeg", b"\x89PNG": "image/png", b"RIFF": "image/webp"}


def image_kind(body: bytes) -> str:
    kind = next((mime for magic, mime in IMAGE_KINDS.items() if body.startswith(magic)), "")
    return "" if kind == "image/webp" and body[8:12] != b"WEBP" else kind


def fetch_cover(url: str) -> str:
    """Open Library・openBD の表紙だけを取り、data URL にする。"""
    parts = urlparse(str(url or ""))
    if parts.scheme != "https" or parts.hostname not in COVER_HOSTS:
        raise ValueError("表紙は Open Library か openBD の画像だけを取り込めます")
    try:
        with urlopen(Request(url, headers={"User-Agent": AGENT, "Accept": "image/*"}), timeout=10) as response:
            final = urlparse(response.geturl()).hostname or ""
            if not any(final == h or final.endswith("." + h) for h in COVER_FINAL_HOSTS):
                raise ValueError("表紙の取得先が変わりました")
            body = response.read(COVER_MAX + 1)
    except (OSError, HTTPException) as error:
        raise ValueError("表紙を取得できませんでした") from error
    kind = image_kind(body)
    if len(body) > COVER_MAX or len(body) < 200 or not kind:
        raise ValueError("表紙の画像を読み込めませんでした")
    return f"data:{kind};base64," + base64.b64encode(body).decode("ascii")
