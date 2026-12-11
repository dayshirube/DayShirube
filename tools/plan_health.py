"""Plan health: is the planning loop actually running? (docs/data.md "計画の健康状態")

Four numbers over the last workdays (today is left out because it is still running):
- plan days:    workdays that had a timetable.
- night before: of those, plans made before the day (the review, or a rule draft made the evening before).
- overdue:      open tasks past a promised due date, out of open tasks with a due date (now; targets do not count).
- followed:     of the tasks placed in 🎯 slots, the share that got a log entry (or were finished) that day.

Pure functions. tools/parts/33_plan_health.py reads the data.
"""
from __future__ import annotations

import datetime as dt
import re

ID_RE = re.compile(r"[A-Z][A-Z0-9]*-\d+")
MD_RE = re.compile(r"(\d{1,2})/(\d{1,2})")
WINDOW = 14
# Targets for the developer's own two-week run (bridge-business docs 16, section 13).
TARGETS = {"plan_rate": 1.0, "night_rate": 0.7, "overdue_rate": 0.2, "follow_rate": None}


def made_when(meta: str, day: dt.date) -> str:
    """"night" if the plan header says it was made before the day, "day" if made on the day, "" if unknown."""
    meta = meta or ""
    if "当日" in meta or "朝に作成" in meta:
        return "day"
    for m, d in MD_RE.findall(meta):   # "12/09 の棚卸で作成", "自動下書き・仮（12/09 22:00 にルールで作成…）"
        try:
            made = dt.date(day.year - (1 if int(m) > day.month + 6 else 0), int(m), int(d))
        except ValueError:
            continue
        if "画面で確定" in meta and "に作成" not in meta:   # only the date it was accepted, not when it was made
            break
        return "night" if made < day else "day"
    if "棚卸で作成" in meta:
        return "night"
    return ""


def planned_tasks(blocks: list[dict]) -> list[str]:
    """Task ids placed in 🎯 slots (in order, once each)."""
    ids = []
    for b in blocks:
        if "🎯" in (b.get("title") or ""):
            ids += [i for i in ID_RE.findall(b.get("task") or "") if i not in ids]
    return ids


def worked_on(t: dict, day: dt.date, children: list[dict]) -> bool:
    """The task (or one of its children) has a log entry dated that day."""
    iso = day.isoformat()
    for x in [t, *children]:
        for item in x.get("log") or []:
            if isinstance(item, dict) and str(item.get("date") or "")[:10] == iso:
                return True
    return False


def summarize(rows: list[dict], overdue: int, with_due: int) -> dict:
    """rows: [{date, has_plan, made, planned, followed}] for past workdays. Rates are 0..1 or None."""
    n = len(rows)
    planned = [r for r in rows if r["has_plan"]]
    known = [r for r in planned if r["made"]]
    slots = sum(len(r["planned"]) for r in rows)
    rate = lambda a, b: round(a / b, 2) if b else None
    return {
        "days": n,
        "plan_rate": rate(len(planned), n), "plan_days": len(planned),
        "night_rate": rate(sum(1 for r in planned if r["made"] == "night"), len(planned)),
        "night_days": sum(1 for r in planned if r["made"] == "night"), "unknown_days": len(planned) - len(known),
        "overdue_rate": rate(overdue, with_due), "overdue": overdue, "with_due": with_due,
        "follow_rate": rate(sum(len(r["followed"]) for r in rows), slots), "followed": sum(len(r["followed"]) for r in rows),
        "planned": slots, "targets": TARGETS,
    }
