"""Fetch site icons for the browser pack, never sending bookmark paths or cookies."""
from __future__ import annotations

import base64
import http.client
import re
import threading
import time
from html.parser import HTMLParser
from urllib.parse import urljoin, urlsplit

from ics_subscriptions import _PinnedHTTPS, _public_addresses

_LIMIT = 384 * 1024
_CACHE = {}
_LOCK = threading.Lock()
_SLOTS = threading.BoundedSemaphore(4)


def public_name(url):
    try:
        u = urlsplit(url)
        host = (u.hostname or "").encode("idna").decode("ascii").lower()
        if (u.scheme in ("http", "https") and u.username is None and u.password is None
                and u.port in (None, 443 if u.scheme == "https" else 80)
                and re.fullmatch(r"[a-z0-9.-]+\.[a-z]{2,63}", host)
                and not host.endswith((".localhost", ".local", ".internal", ".test", ".invalid"))):
            return host
    except ValueError:
        pass
    return ""


def _get(url, deadline):
    for _ in range(3):
        host = public_name(url)
        u = urlsplit(url)
        if not host or u.scheme != "https" or time.monotonic() >= deadline:
            break
        connection = _PinnedHTTPS(host, _public_addresses(host))
        connection.timeout = min(3, max(.1, deadline - time.monotonic()))
        try:
            path = (u.path or "/") + ("?" + u.query if u.query else "")
            connection.request("GET", path, headers={"Accept-Encoding": "identity"})
            response = connection.getresponse()
            if response.status in (301, 302, 303, 307, 308) and response.getheader("Location"):
                url = urljoin(url, response.getheader("Location"))
                continue
            if response.status != 200:
                break
            data = bytearray()
            while len(data) <= _LIMIT and time.monotonic() < deadline:
                chunk = response.read1(min(16384, _LIMIT + 1 - len(data)))
                if not chunk:
                    return url, bytes(data)
                data.extend(chunk)
                if len(data) >= 65536 and b"</head>" in data.lower():
                    return url, bytes(data)
            break
        finally:
            connection.close()
    raise ValueError("Unavailable site icon")


class _Links(HTMLParser):
    def __init__(self):
        super().__init__()
        self.links = []

    def handle_starttag(self, tag, attrs):
        if tag != "link":
            return
        a = dict(attrs)
        rel = (a.get("rel") or "").lower().split()
        if a.get("href") and ("icon" in rel or "apple-touch-icon" in rel):
            self.links.append(a["href"])


def _image(data):
    if not 20 <= len(data) <= _LIMIT:
        return ""
    for signature, mime in [(b"\x89PNG\r\n\x1a\n", "png"), (b"\0\0\1\0", "x-icon"),
                            (b"GIF8", "gif"), (b"\xff\xd8\xff", "jpeg")]:
        if data.startswith(signature):
            break
    else:
        if data.startswith(b"RIFF") and data[8:12] == b"WEBP":
            mime = "webp"
        elif re.match(rb"\s*(?:<\?xml[^>]*>\s*)?<svg[\s>]", data):
            mime = "svg+xml"
        else:
            return ""
    return "data:image/" + mime + ";base64," + base64.b64encode(data).decode("ascii")


_ERRORS = (OSError, ValueError, http.client.HTTPException, AssertionError)


def _discover(host):
    root = "https://" + host + "/"
    deadline = time.monotonic() + 8
    standard = root + "favicon.ico"
    try:
        icon = _image(_get(standard, deadline)[1])
        if icon:
            return icon
    except _ERRORS:
        pass
    try:
        final, page = _get(root, deadline)
        links = _Links()
        links.feed(page.decode("utf-8", "replace"))
        seen = {standard}
        for href in links.links:
            url = urljoin(final, href)
            if url in seen or not public_name(url) or not url.startswith("https://"):
                continue
            seen.add(url)
            try:
                icon = _image(_get(url, deadline)[1])
                if icon:
                    return icon
            except _ERRORS:
                pass
            if len(seen) >= 4:
                break
    except _ERRORS:
        pass
    return ""


def lookup(host, bookmarks, history):
    if not host or public_name("https://" + host + "/") != host:
        return ""
    if not any(public_name(x.get("url", "")) == host for rows in (bookmarks, history) for x in rows):
        return ""
    with _LOCK:
        expiry, icon = _CACHE.get(host, (0, ""))
        if expiry > time.monotonic():
            return icon
    with _SLOTS:
        icon = _discover(host)
    with _LOCK:
        if len(_CACHE) >= 64:
            _CACHE.pop(next(iter(_CACHE)))
        _CACHE[host] = (time.monotonic() + (86400 if icon else 300), icon)
    return icon
