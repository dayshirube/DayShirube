"""Read the event fields used by DayShirube from an iCalendar subscription."""
from __future__ import annotations

import datetime as dt
import re
from calendar import monthrange
from collections import defaultdict
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

# Some Outlook feeds use Windows zone names instead of IANA identifiers.
WINDOWS_ZONES = {
    "Tokyo Standard Time": "Asia/Tokyo", "Pacific Standard Time": "America/Los_Angeles",
    "Eastern Standard Time": "America/New_York", "GMT Standard Time": "Europe/London",
    "W. Europe Standard Time": "Europe/Berlin", "UTC": "UTC",
}
DAY = dt.timedelta(days=1)
WEEKDAYS = ("MO", "TU", "WE", "TH", "FR", "SA", "SU")
MAX_EVENTS = 20000


def timezone(name):
    name = WINDOWS_ZONES.get(name, name)
    if name == "UTC":
        return dt.timezone.utc
    if name == "Asia/Tokyo":
        return dt.timezone(dt.timedelta(hours=9), "JST")
    return ZoneInfo(name)


def _events(data: str):
    lines = re.sub(r"\r?\n[ \t]", "", data.lstrip("\ufeff")).strip().splitlines()
    if not lines or lines[0].strip().upper() != "BEGIN:VCALENDAR" or lines[-1].strip().upper() != "END:VCALENDAR":
        raise ValueError("ICS形式の予定表を読み込めませんでした")
    stack = []
    fields = None
    for line in lines:
        if len(line) > 10000:
            continue
        match = re.match(r'((?:[^:"]|"[^"]*")+):(.*)', line)
        if not match:
            continue
        head, value = match.groups()
        name, *parameters = re.split(r';(?=(?:[^"]*"[^"]*")*[^"]*$)', head)
        name = name.upper()
        if name == "BEGIN":
            stack.append(value.upper())
            if stack == ["VCALENDAR", "VEVENT"]:
                fields = defaultdict(list)
        elif name == "END":
            if not stack or stack.pop() != value.upper():
                raise ValueError("ICS形式の予定表を読み込めませんでした")
            if value.upper() == "VEVENT" and fields is not None:
                yield fields
                fields = None
        elif fields is not None and stack == ["VCALENDAR", "VEVENT"]:
            params = {key.upper(): val.strip('"') for key, _, val in (p.partition("=") for p in parameters)}
            fields[name].append((value, params))
    if stack:
        raise ValueError("ICS形式の予定表を読み込めませんでした")


def _value(event, key, default=""):
    return event[key][0][0] if event[key] else default


def _datetime(value, params, local):
    if params.get("VALUE") == "DATE" or re.fullmatch(r"[0-9]{8}", value):
        return dt.datetime.strptime(value, "%Y%m%d").date()
    instant = dt.datetime.strptime(value.rstrip("Z"), "%Y%m%dT%H%M%S")
    tzid = params.get("TZID")
    zone = dt.timezone.utc if value.endswith("Z") else timezone(tzid) if tzid else local
    return instant.replace(tzinfo=zone)


def _duration(event, start, local):
    if event["DTEND"]:
        end = _datetime(*event["DTEND"][0], local)
        if isinstance(start, dt.datetime) != isinstance(end, dt.datetime):
            raise ValueError("Invalid end time")
        return end - start
    if not event["DURATION"]:
        return dt.timedelta(0) if isinstance(start, dt.datetime) else DAY
    match = re.fullmatch(r"P(?:(\d+)W|(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?)", _value(event, "DURATION"))
    if not match:
        raise ValueError("Invalid duration")
    w, d, h, m, s = (int(v or 0) for v in match.groups())
    return dt.timedelta(weeks=w, days=d, hours=h, minutes=m, seconds=s)


def _date(value):
    return value.date() if isinstance(value, dt.datetime) else value


def _identity(value):
    return value.astimezone(dt.timezone.utc) if isinstance(value, dt.datetime) else value


def _repeat(start, rule, first, stop, local):
    parts = dict(field.split("=", 1) for field in rule.upper().split(";"))
    freq = parts.get("FREQ")
    allowed = {"FREQ", "INTERVAL", "COUNT", "UNTIL", "WKST"}
    if freq == "WEEKLY":
        allowed.add("BYDAY")
    if freq not in ("DAILY", "WEEKLY", "MONTHLY", "YEARLY") or parts.keys() - allowed:
        raise ValueError("Unsupported recurrence")
    step = int(parts.get("INTERVAL", "1"))
    count = int(parts.get("COUNT", str(10**9)))
    if step < 1 or count < 1:
        raise ValueError("Invalid recurrence")
    limit = _datetime(parts["UNTIL"], {}, getattr(start, "tzinfo", local)) if "UNTIL" in parts else None
    if limit is not None and isinstance(limit, dt.datetime) != isinstance(start, dt.datetime):
        raise ValueError("Invalid UNTIL")
    start_day = _date(start)
    wkst = WEEKDAYS.index(parts.get("WKST", "MO"))
    days = sorted({(WEEKDAYS.index(w) - wkst) % 7 for w in parts.get("BYDAY", WEEKDAYS[start_day.weekday()]).split(",")})
    anchor = start_day - DAY * ((start_day.weekday() - wkst) % 7)
    span = max(0, (stop - start_day).days)
    if freq == "DAILY":
        periods = range(span // step + 1)
    elif freq == "WEEKLY":
        periods = range((span + 6) // (7 * step) + 1)
    else:
        months = (stop.year - start_day.year) * 12 + stop.month - start_day.month
        interval = step * (12 if freq == "YEARLY" else 1)
        periods = range(max(0, months) // interval + 1)
    if freq == "DAILY":
        skip = max(0, (first - start_day).days // step)
        count -= skip
    elif freq == "WEEKLY":
        skip = max(0, (first - anchor).days // (7 * step))
        if skip:
            count -= sum(anchor + DAY * day >= start_day for day in days) + (skip - 1) * len(days)
    elif "COUNT" not in parts:
        skip = max(0, ((first.year - start_day.year) * 12 + first.month - start_day.month) // interval)
    else:
        skip = 0
    if count <= 0:
        return
    periods = periods[skip:]
    if len(periods) > 50000:
        raise ValueError("Recurrence is too large")
    for n in periods:
        if freq == "DAILY":
            candidates = [start_day + DAY * (n * step)]
        elif freq == "WEEKLY":
            candidates = [anchor + DAY * (7 * n * step + day) for day in days]
        else:
            year, month = divmod(start_day.year * 12 + start_day.month - 1 + n * interval, 12)
            month += 1
            candidates = [dt.date(year, month, start_day.day)] if start_day.day <= monthrange(year, month)[1] else []
        for day in candidates:
            if day < start_day:
                continue
            occurrence = start + (day - start_day)
            if not count or day >= stop or (limit is not None and occurrence > limit):
                return
            count -= 1
            if day >= first:
                yield occurrence


def _starts(event, start, duration, first, stop, zone):
    excluded = {_identity(_datetime(value, params, zone))
                for values, params in event["EXDATE"] for value in values.split(",")}
    added = [_datetime(value, params, zone) for values, params in event["RDATE"] for value in values.split(",")]
    # Include occurrences that may have started before the range and still overlap it.
    early = first - DAY * (max(0, duration.days) + 2)
    recurring = list(_repeat(start, _value(event, "RRULE"), early, stop + DAY, zone)) if event["RRULE"] else []
    unique = {_identity(value): value for value in [start, *recurring, *added]}
    return {key: value for key, value in unique.items() if key not in excluded}


def _rows(start, duration, title, first, stop, zone):
    if duration < dt.timedelta(0) or duration > 366 * DAY:
        raise ValueError("Invalid event duration")
    timed = isinstance(start, dt.datetime)
    end = start + duration
    if timed:
        start, end = start.astimezone(zone), end.astimezone(zone)
    day = max(first, _date(start))
    while day < stop and (day < _date(end) or timed and day == _date(end) and (end.time() != dt.time() or day == _date(start))):
        yield day.isoformat(), {
            "title": title,
            "start": (start.strftime("%H:%M") if day == start.date() else "00:00") if timed else "",
            "end": (end.strftime("%H:%M") if day == end.date() else "24:00") if timed else "",
        }
        day += DAY


def read_range(data: str, first: dt.date, stop: dt.date, zone) -> tuple[dict, int]:
    """Return day rows and the number of events omitted because their format is unsupported."""
    events = list(_events(data))
    if len(events) > MAX_EVENTS:
        raise ValueError("予定表の件数が多すぎます")
    overrides = defaultdict(set)
    skipped = 0
    for event in events:
        if event["RECURRENCE-ID"]:
            try:
                overrides[_value(event, "UID")].add(_identity(_datetime(*event["RECURRENCE-ID"][0], zone)))
            except (ValueError, OverflowError, ZoneInfoNotFoundError):
                skipped += 1
    days = defaultdict(list)
    seen = set()
    for event in events:
        if _value(event, "STATUS").upper() == "CANCELLED":
            continue
        try:
            if not event["DTSTART"] or (event["RECURRENCE-ID"] and "RANGE" in event["RECURRENCE-ID"][0][1]):
                raise ValueError("Unsupported event")
            start = _datetime(*event["DTSTART"][0], zone)
            duration = _duration(event, start, zone)
            if duration < dt.timedelta(0) or duration > 366 * DAY:
                raise ValueError("Invalid event duration")
            uid = _value(event, "UID")
            text = re.sub(r"\\([nN,;\\])", lambda m: " " if m[1].lower() == "n" else m[1], _value(event, "SUMMARY"))
            title = " ".join(text.split())[:500]
            for key, occurrence in _starts(event, start, duration, first, stop, zone).items():
                if not event["RECURRENCE-ID"] and key in overrides[uid]:
                    continue
                for day, row in _rows(occurrence, duration, title, first, stop, zone):
                    identity = (uid, day, row["start"], row["end"], title)
                    if identity not in seen:
                        if _value(event, "TRANSP").upper() == "TRANSPARENT":
                            row["busy"] = False
                        days[day].append(row)
                        seen.add(identity)
                    if len(seen) >= 10000:
                        return days, skipped + 1
        except (ValueError, OverflowError, ZoneInfoNotFoundError, TypeError):
            skipped += 1
    return days, skipped
