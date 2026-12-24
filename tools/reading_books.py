"""Book search of the reading log: title, author, pages, publisher and cover for a title or an ISBN.

Only Open Library is asked (its full-text search also finds Japanese titles). Covers are fetched once and kept in the shelf
as data URLs, so the screen itself never connects. Not used, because of their terms: openBD (only for promoting or
introducing books) and National Diet Library Search (commercial use needs an application).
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
from urllib.parse import urlencode, urlparse
from urllib.request import Request, urlopen

AGENT = "DayShirube/ReadingLog"
OPENLIBRARY = "https://openlibrary.org/search.json"
COVER_HOSTS = ("covers.openlibrary.org",)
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
            "published": str(doc.get("first_publish_year") or ""), "isbn": isbn,
            "totalPages": pages if type(pages) is int and 0 < pages < 100000 else None,
            "coverUrl": f"https://covers.openlibrary.org/b/id/{cover}-M.jpg" if type(cover) is int else "",
        })
    return rows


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
    try:
        rows = _openlibrary({"isbn": isbn} if isbn else {"q": query})
    except (OSError, ValueError, HTTPException):   # not "nothing found": the screen says it could not connect
        return {"status": "unavailable", "candidates": []}
    found, seen = [], set()
    for row in rows:
        mark = row["isbn"] or row["title"]
        if row["title"] and mark not in seen:
            seen.add(mark)
            found.append(row)
    result = {"status": "ok", "candidates": found[:8], "checkedAt": datetime.now(timezone.utc).isoformat(timespec="seconds")}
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
    """Fetch a cover from Open Library as a data URL."""
    parts = urlparse(str(url or ""))
    if parts.scheme != "https" or parts.hostname not in COVER_HOSTS:
        raise ValueError("表紙は Open Library の画像だけを取り込めます")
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
