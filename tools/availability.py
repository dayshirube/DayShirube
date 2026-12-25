"""Local free/busy snapshot. Only the server refreshes it; planning never waits on HTTP."""
from __future__ import annotations

import datetime as dt
import json
import os
from pathlib import Path
import tempfile
import time

import google_calendar

TTL = 900
NOTICE = "外部予定は未確認です。カレンダーの更新後にもう一度お試しください。"


class Unchecked(ValueError):
    """A plan cannot be placed until the connected calendars have been checked."""


def intervals(sources):
    """Use the same rules for setup and regular planning. Keep no titles or links."""
    days = {}
    for source in sources:
        for day, events in source.get("days", {}).items():
            for event in events:
                if event.get("busy") is False:
                    continue
                a, b = event.get("start"), event.get("end")
                if not a and not b:
                    a, b = "00:00", "24:00"
                start, end = (int(t[:2]) * 60 + int(t[3:]) for t in (a, b))
                if 0 <= start < end <= 1440:
                    days.setdefault(day, []).append((start, end))
    for day, spans in days.items():
        merged = []
        for a, b in sorted(spans):
            if merged and a <= merged[-1][1]:
                a, old = merged.pop()
                b = max(b, old)
            merged.append((a, b))
        days[day] = merged
    return days


def _zone():
    # Use the IANA name where available so future dates follow DST.
    name = os.environ.get("TZ") or str(Path("/etc/localtime").resolve()).partition("/zoneinfo/")[2]
    return name or dt.datetime.now().astimezone().tzinfo


def _signature(directory):
    def stamp(path):
        try:
            return path.stat().st_mtime_ns
        except FileNotFoundError:
            return 0
    return [stamp(google_calendar.credentials_path(directory)), stamp(directory / "ics-subscriptions.json"), str(_zone())]


def _load(directory):
    try:
        value = json.loads((directory / "availability.json").read_text(encoding="utf-8"))
        if isinstance(value, dict) and isinstance(value.get("days"), dict):
            return value
    except (OSError, ValueError):
        pass
    return {}


def snapshot(directory):
    try:
        key = _signature(directory)
        if not any(key[:2]):
            return {}
        state = _load(directory)
        if key == state.get("key") and 0 <= time.time() - state["at"] < TTL + 120:
            return state if state["connected"] else {}
    except (OSError, KeyError, TypeError):
        pass
    return {"pending": True, "days": {}}


def pending(state, day):
    return bool(state and (state.get("pending") or not state.get("first", "") <= str(day) < state.get("stop", "")))


def refresh(directory, feeds, today):
    key = _signature(directory)
    path = directory / "availability.json"
    if not any(key[:2]):
        if path.exists():
            path.unlink(missing_ok=True)
            return True
        return False
    old = _load(directory)
    first, stop = str(today), str(today + dt.timedelta(days=42))
    ttl = 60 if old.get("pending") else TTL
    if old.get("key") == key and old.get("first") == first and 0 <= time.time() - old.get("at", 0) < ttl:
        return False
    zone = _zone()
    sources = []
    failed = False
    try:
        if key[1]:
            sources.append(feeds.view(first, stop, zone if isinstance(zone, str) else ""))
            failed = feeds.refreshing
        if key[0]:
            sources.append(google_calendar.calendar_range(directory, first, stop, zone))
        failed |= any(s.get("errors") or any(f.get("error") for f in s.get("feeds", [])) for s in sources)
        days = intervals(sources)
    except (OSError, KeyError, ValueError, TypeError, OverflowError):
        failed, days = True, {}
    if key != _signature(directory):
        return False
    data = dict(key=key, first=first, stop=stop, pending=failed, days=days,
                connected=bool(key[0] or failed or any(s.get("feeds") for s in sources)), at=time.time())
    with tempfile.NamedTemporaryFile("w", dir=directory, delete=False, encoding="utf-8") as f:
        json.dump(data, f)
    try:
        os.replace(f.name, path)
    finally:
        Path(f.name).unlink(missing_ok=True)
    return True
