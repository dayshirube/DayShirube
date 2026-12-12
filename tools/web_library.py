"""Bookmarks and history for the right-panel Web (the screen side is app/js/features/web-library.js).

- Bookmarks: data/bookmarks.yaml in the workspace (`bookmarks: [{url, title, added}]`). The AI may read and edit it too.
- History: .bridge/web_history.json (generated, not backed up). Newest first, one entry per address, capped.
Only http(s) addresses are kept. Served from /api/web-library, and only to the screen on this PC.
"""
from __future__ import annotations

import datetime as dt
import json
import os
import tempfile
import threading
from pathlib import Path
from urllib.parse import urlsplit

import yaml

MAX_BOOKMARKS = 500
MAX_HISTORY = 1000
MAX_URL = 4096
MAX_TITLE = 300
_LOCK = threading.Lock()


def _now() -> str:
    return dt.datetime.now().isoformat(timespec="seconds")


def _url(value) -> str:
    if not isinstance(value, str):
        raise ValueError("bad url")
    value = value.strip()
    if not value or len(value) > MAX_URL or any(ord(c) < 32 for c in value):
        raise ValueError("bad url")
    try:
        u = urlsplit(value)
    except ValueError:
        raise ValueError("bad url") from None
    if u.scheme not in ("http", "https") or not u.hostname or u.username or u.password:
        raise ValueError("bad url")
    return value


def _title(value) -> str:
    return " ".join(str(value or "").split())[:MAX_TITLE]


def _write(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=path.parent, prefix="." + path.name, suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            f.write(text)
        os.replace(tmp, path)
    except BaseException:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise


# ---------- bookmarks (data/bookmarks.yaml) ----------
def _bm_file(data: Path) -> Path:
    return data / "bookmarks.yaml"


def load_bookmarks(data: Path) -> list[dict]:
    f = _bm_file(data)
    try:
        raw = yaml.safe_load(f.read_text(encoding="utf-8")) if f.exists() else {}
    except (OSError, yaml.YAMLError):
        return []
    out = []
    for b in (raw or {}).get("bookmarks") or []:
        if not isinstance(b, dict):
            continue
        try:
            url = _url(b.get("url"))
        except ValueError:
            continue
        out.append({"url": url, "title": _title(b.get("title")) or urlsplit(url).hostname, "added": str(b.get("added") or "")})
    return out


def _save_bookmarks(data: Path, items: list[dict]) -> None:
    head = "# Bookmarks for the right-panel Web. Added with the star button; the AI may edit this too.\n"
    body = yaml.safe_dump({"bookmarks": items}, allow_unicode=True, sort_keys=False, width=10**6)
    _write(_bm_file(data), head + body)


# ---------- history (.bridge/web_history.json) ----------
def _hist_file(gen: Path) -> Path:
    return gen / "web_history.json"


def load_history(gen: Path) -> list[dict]:
    try:
        raw = json.loads(_hist_file(gen).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return []
    return [h for h in raw if isinstance(h, dict) and isinstance(h.get("url"), str)] if isinstance(raw, list) else []


def _save_history(gen: Path, items: list[dict]) -> None:
    _write(_hist_file(gen), json.dumps(items[:MAX_HISTORY], ensure_ascii=False))


def view(data: Path, gen: Path) -> dict:
    return {"bookmarks": load_bookmarks(data), "history": load_history(gen)}


def change(data: Path, gen: Path, req: dict) -> dict:
    act = req.get("action")
    with _LOCK:
        if act == "visit":
            url, title = _url(req.get("url")), _title(req.get("title"))
            hist = load_history(gen)
            old = next((h for h in hist if h["url"] == url), None)
            hist = [h for h in hist if h["url"] != url]
            hist.insert(0, {"url": url, "title": title or (old or {}).get("title") or "", "at": _now()})
            _save_history(gen, hist)
        elif act == "forget":   # one address from history
            url = _url(req.get("url"))
            _save_history(gen, [h for h in load_history(gen) if h["url"] != url])
        elif act == "clear_history":
            _save_history(gen, [])
        elif act == "bookmark":
            url, title = _url(req.get("url")), _title(req.get("title"))
            items = load_bookmarks(data)
            hit = next((b for b in items if b["url"] == url), None)
            if hit:
                if title:
                    hit["title"] = title
            else:
                if len(items) >= MAX_BOOKMARKS:
                    raise ValueError("too many bookmarks")
                items.insert(0, {"url": url, "title": title or urlsplit(url).hostname, "added": _now()})
            _save_bookmarks(data, items)
        elif act == "unbookmark":
            url = _url(req.get("url"))
            _save_bookmarks(data, [b for b in load_bookmarks(data) if b["url"] != url])
        else:
            raise ValueError("unknown action")
    return view(data, gen)
