"""Add one-off events (read from a calendar screenshot by the AI) to profile.yaml `schedule_exceptions`.

The AI reads the screenshot and passes JSON: [{date: "YYYY-MM-DD", time: "HH:MM-HH:MM", title, project?}].
This module checks each event against what is already known and writes the new ones, keeping the file's
comments and layout (only lines are added). tools/parts/34_events.py reads the data and runs it.

Per event the result is one of:
- add:       new; written (unless dry run).
- known:     the same date, time and title is already in schedule_exceptions.
- fixed:     a fixed meeting (every day / weekly / biweekly) already covers it (same time, similar title).
- bad:       not a valid date / time / title.
"""
from __future__ import annotations

import datetime as dt
import json
import re

TIME_RE = re.compile(r"^([01]\d|2[0-3]):[0-5]\d-(([01]\d|2[0-3]):[0-5]\d|24:00)$")
KEY = "schedule_exceptions:"


def norm(title: str) -> str:
    """Compare titles loosely: no spaces, brackets or case."""
    return re.sub(r"[\s　（）()【】\[\]「」『』・:：|｜-]", "", str(title or "")).casefold()


def similar(a: str, b: str) -> bool:
    a, b = norm(a), norm(b)
    return bool(a and b) and (a in b or b in a)


def check_event(ev, known: list[dict], fixed: list[dict]) -> dict:
    """Return {status, event, why}. known: existing schedule_exceptions; fixed: fixed meetings of that day."""
    if not isinstance(ev, dict):
        return {"status": "bad", "event": ev, "why": "形式が不正"}
    try:
        day = dt.date.fromisoformat(str(ev.get("date"))[:10])
    except ValueError:
        return {"status": "bad", "event": ev, "why": "日付が YYYY-MM-DD ではない"}
    time = str(ev.get("time") or "").replace("〜", "-").replace("~", "-").replace(" ", "")
    title = " ".join(str(ev.get("title") or "").split())
    if not TIME_RE.match(time) or time.split("-")[0] >= time.split("-")[1].replace("24:00", "24:01"):
        return {"status": "bad", "event": ev, "why": "時刻が HH:MM-HH:MM ではない（終わりは始まりより後）"}
    if not title or len(title) > 120:
        return {"status": "bad", "event": ev, "why": "件名が空か長すぎる"}
    out = {"date": day.isoformat(), "time": time, "title": title}
    if ev.get("project"):
        out["project"] = str(ev["project"])
    for k in known:
        if str(k.get("date"))[:10] == out["date"] and str(k.get("time")) == time and similar(k.get("title"), title):
            return {"status": "known", "event": out, "why": f"登録済み: {k.get('title')}"}
    for m in fixed:
        if str(m.get("time")) == time and similar(m.get("title"), title):
            return {"status": "fixed", "event": out, "why": f"固定会議: {m.get('title')}"}
    return {"status": "add", "event": out, "why": ""}


def item_line(ev: dict, indent: str = "  ") -> str:
    parts = [f"date: {ev['date']}", f"time: {json.dumps(ev['time'])}", f"title: {json.dumps(ev['title'], ensure_ascii=False)}"]
    if ev.get("project"):
        parts.append(f"project: {json.dumps(ev['project'], ensure_ascii=False)}")
    parts.append("source: screenshot")
    return f"{indent}- {{{', '.join(parts)}}}"


def insert(text: str, events: list[dict]) -> str:
    """Append events to the top-level `schedule_exceptions:` list (creating it if missing)."""
    if not events:
        return text
    lines = text.split("\n")
    i = next((i for i, l in enumerate(lines) if l.startswith(KEY)), None)
    if i is None:
        body = text.rstrip("\n")
        return body + "\n\n" + KEY + "\n" + "\n".join(item_line(e) for e in events) + "\n"
    rest = lines[i][len(KEY):].strip()
    if rest.startswith("[") and rest.rstrip().endswith("]") and rest.strip("[] ") == "":
        lines[i] = KEY
        lines[i + 1:i + 1] = [item_line(e) for e in events]
        return "\n".join(lines)
    if rest and not rest.startswith("#"):
        raise ValueError("schedule_exceptions が1行の書き方になっているので、自動では足せません")
    j, indent = i + 1, "  "
    last = i
    while j < len(lines):
        l = lines[j]
        if l.strip() == "" or l.lstrip().startswith("#"):
            j += 1
            continue
        if not l.startswith((" ", "-", "\t")):
            break
        if l.lstrip().startswith("- "):
            indent = l[:len(l) - len(l.lstrip())]
        last = j
        j += 1
    lines[last + 1:last + 1] = [item_line(e, indent) for e in events]
    return "\n".join(lines)


def overlaps(blocks: list[dict], time: str) -> list[dict]:
    """Timetable blocks (not meetings) that overlap the event's time."""
    hm = lambda s: int(s[:2]) * 60 + int(s[3:5])
    s, e = hm(time[:5]), hm(time[6:11])
    out = []
    for b in blocks:
        if "🗓" in (b.get("title") or "") or not b.get("start") or not b.get("end"):
            continue
        if hm(b["start"]) < e and s < hm(b["end"]):
            out.append(b)
    return out
