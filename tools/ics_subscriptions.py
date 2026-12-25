"""PC-local HTTPS calendar feeds and their last successful downloads."""
from __future__ import annotations

import datetime as dt
from functools import cache
import http.client
import ipaddress
import json
import os
import socket
import tempfile
import threading
import time
import uuid
from pathlib import Path
from urllib.parse import urljoin, urlsplit
from zoneinfo import ZoneInfoNotFoundError

import ics_calendar

MAX_BYTES = 2 * 1024 * 1024
MAX_FEEDS = 6
REFRESH_SECONDS = 15 * 60
FETCH_ERROR = "購読先の予定を取得できませんでした"


def _url(value):
    if not isinstance(value, str) or len(value) > 4096:
        raise ValueError("HTTPSまたはwebcalの購読URLを入力してください")
    value = value.strip()
    if any(ord(c) <= 32 or ord(c) == 127 or c == "\\" for c in value):
        raise ValueError("HTTPSまたはwebcalの購読URLを入力してください")
    try:
        u = urlsplit(value)
        valid_port = u.port in (None, 443)
    except ValueError:
        raise ValueError("HTTPSまたはwebcalの購読URLを入力してください") from None
    if (u.scheme not in ("https", "webcal") or not u.hostname or u.username is not None
            or u.password is not None or not valid_port or u.fragment):
        raise ValueError("HTTPSまたはwebcalの購読URLを入力してください")
    return u._replace(scheme="https")


def _public_addresses(host):
    addresses = socket.getaddrinfo(host, 443, type=socket.SOCK_STREAM, proto=socket.IPPROTO_TCP)
    for _, _, _, _, endpoint in addresses:
        address = ipaddress.ip_address(endpoint[0])
        if isinstance(address, ipaddress.IPv6Address) and address.ipv4_mapped:
            address = address.ipv4_mapped
        if not address.is_global or address.is_multicast or address.is_reserved:
            raise ValueError("公開されているHTTPSの購読先を指定してください")
    if not addresses:
        raise OSError("No addresses")
    return addresses


class _PinnedHTTPS(http.client.HTTPSConnection):
    def __init__(self, host, addresses):
        super().__init__(host, port=443, timeout=5)
        self.addresses = addresses

    def connect(self):
        # Connect to the vetted address. TLS still authenticates the original hostname.
        last_error = None
        for family, kind, protocol, _, endpoint in self.addresses[:3]:
            try:
                with socket.socket(family, kind, protocol) as raw:
                    raw.settimeout(self.timeout)
                    raw.connect(endpoint)
                    self.sock = self._context.wrap_socket(raw, server_hostname=self.host)
                    return
            except OSError as error:
                last_error = error
        raise last_error or OSError("No connection")


def _body(response, deadline):
    payload = bytearray()
    while time.monotonic() < deadline:
        chunk = response.read1(min(65536, MAX_BYTES + 1 - len(payload)))
        if not chunk:
            return payload.decode("utf-8-sig")
        payload.extend(chunk)
        if len(payload) > MAX_BYTES:
            raise ValueError("購読先の予定表が大きすぎます")
    raise TimeoutError("Calendar download timed out")


def download(value):
    deadline = time.monotonic() + 20
    for _ in range(4):
        if time.monotonic() >= deadline:
            raise TimeoutError("Calendar download timed out")
        u = _url(value)
        host = u.hostname.encode("idna").decode("ascii")
        connection = _PinnedHTTPS(host, _public_addresses(host))
        try:
            path = u.path or "/"
            connection.request("GET", path + ("?" + u.query if u.query else ""), headers={
                "Accept": "text/calendar, application/ics, */*;q=0.5", "Accept-Encoding": "identity",
            })
            response = connection.getresponse()
            if response.status in (301, 302, 303, 307, 308) and response.getheader("Location"):
                value = urljoin(u.geturl(), response.getheader("Location"))
                continue
            if response.status != 200:
                raise ValueError(FETCH_ERROR)
            return _body(response, deadline)
        finally:
            connection.close()
    raise ValueError("購読先の転送が多すぎます")


@cache
def _feed_state(path):
    """Serialize changes and stale downloads across the server and the planning loop."""
    return threading.Lock(), threading.Event()


class Subscriptions:
    def __init__(self, directory: Path):
        self.path = directory / "ics-subscriptions.json"
        self.lock, self._refreshing = _feed_state(self.path)

    @property
    def refreshing(self):
        return self._refreshing.is_set()

    def _read(self):
        if not self.path.exists():
            return []
        return json.loads(self.path.read_text(encoding="utf-8"))

    def _save(self, feeds):
        self.path.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.NamedTemporaryFile(dir=self.path.parent, delete=False, mode="w", encoding="utf-8") as f:
            path = Path(f.name)
            try:
                json.dump(feeds, f, ensure_ascii=False)
                f.close()
                os.replace(path, self.path)
            finally:
                path.unlink(missing_ok=True)

    @staticmethod
    def _rows(feeds):
        return [{key: feed[key] for key in ("id", "name", "updated", "error")} for feed in feeds]

    def _refresh(self, feed):
        try:
            data = download(feed["url"])
            today = dt.date.today()
            ics_calendar.read_range(data, today, today + ics_calendar.DAY, dt.timezone.utc)
            feed.update(data=data, updated=dt.datetime.now().astimezone().isoformat(timespec="minutes"), error="")
        except (ValueError, OSError, http.client.HTTPException):
            # Do not echo server errors or URLs: a subscription URL can contain a private token.
            feed["error"] = FETCH_ERROR
        feed["attempt"] = int(time.time())

    def change(self, req):
        with self.lock:
            feeds = self._read()
            action = req.get("action")
            if action == "add":
                url = _url(req.get("url"))
                name = req.get("name")
                if not isinstance(name, str) or not name.strip() or len(name.strip()) > 80:
                    raise ValueError("購読名は1〜80文字で入力してください")
                if any(feed["url"] == url.geturl() for feed in feeds):
                    raise ValueError("同じ予定表を購読済みです")
                if len(feeds) >= MAX_FEEDS:
                    raise ValueError("購読できる予定表は6件までです")
                feed = {"id": uuid.uuid4().hex, "name": " ".join(name.split()), "url": url.geturl()}
                self._refresh(feed)
                if feed["error"]:
                    raise ValueError(feed["error"])
                feeds.append(feed)
            elif action in ("refresh", "remove"):
                feed = next((f for f in feeds if f["id"] == req.get("id")), None)
                if feed is None:
                    raise ValueError("購読が見つかりません")
                if action == "refresh":
                    self._refresh(feed)
                else:
                    feeds.remove(feed)
            else:
                raise ValueError("操作が不明です")
            self._save(feeds)
            return {"feeds": self._rows(feeds)}

    def _refresh_stale(self, stale):
        try:
            for feed in stale:
                original_attempt = feed["attempt"]
                self._refresh(feed)
                with self.lock:
                    current = self._read()
                    for index, saved in enumerate(current):
                        if saved["id"] == feed["id"] and saved["attempt"] == original_attempt:
                            current[index] = feed
                            self._save(current)
                            break
        finally:
            with self.lock:
                self._refreshing.clear()

    def view(self, first="", stop="", tz=""):
        if first or stop:
            first, stop = dt.date.fromisoformat(first), dt.date.fromisoformat(stop)
            if not 0 < (stop - first).days <= 42:
                raise ValueError("表示期間は42日までです")
        with self.lock:
            feeds = self._read()
            if first and stop and not self.refreshing:
                stale = [feed.copy() for feed in feeds if time.time() - feed["attempt"] >= REFRESH_SECONDS]
                if stale:
                    self._refreshing.set()
                    threading.Thread(target=self._refresh_stale, args=(stale,), daemon=True).start()
        days = {}
        errors = []
        if first and stop:
            try:
                zone = ics_calendar.timezone(tz)
            except (ValueError, ZoneInfoNotFoundError):
                zone = dt.datetime.now().astimezone().tzinfo
            for feed in feeds:
                try:
                    rows, skipped = ics_calendar.read_range(feed["data"], first, stop, zone)
                except (ValueError, OverflowError):
                    errors.append({"name": feed["name"], "message": "ICS形式の予定表を読み込めませんでした"})
                    continue
                if skipped:
                    errors.append({"name": feed["name"], "skipped": skipped})
                for day, events in rows.items():
                    days.setdefault(day, []).extend({"source": feed["name"], **event} for event in events)
            for events in days.values():
                events.sort(key=lambda event: (event["start"], event["title"]))
        return {"feeds": self._rows(feeds), "days": days, "errors": errors}
