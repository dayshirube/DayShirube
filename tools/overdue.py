"""Overdue triage: suggest a new date (or no date, done, ...) for each task whose due date has passed.

Pure rules, no AI. tools/parts/32_overdue.py reads the tasks and applies the chosen actions.

Due dates come in two kinds (task field `due_type`):
- promise (field absent): someone else is waiting for it. Passing it is "overdue".
- target (`due_type: target`): a self-set aim. Passing it is softer ("past target").

Suggestion rules, first match wins (docs/data.md "期限超過の振り分け"):
1. waiting                                   -> nudge and move the date 3 business days out
2. in progress, touched within 3 business days -> today
3. postponed 2+ times                        -> no date (split it or drop it)
4. not touched for 7+ business days          -> no date
5. has someone to hand it to (deliver_to)    -> today (or contact them)
6. high priority                             -> next business day (2 at most; the rest go to Friday)
7. otherwise                                 -> this week's Friday
"""
from __future__ import annotations

import datetime as dt
import re

TARGET = "target"
POSTPONE_RE = re.compile(r"期限 (\d{4}-\d{2}-\d{2}|なし) → (\d{4}-\d{2}-\d{2}|なし)")
NUDGE_DAYS = 3
FRESH_DAYS = 3
STALE_DAYS = 7
POSTPONE_WARN = 2
HIGH_SLOTS = 2
ACTIONS = ("date", "none", "done", "dropped", "nudge")


def is_target(t: dict) -> bool:
    return str(t.get("due_type") or "") == TARGET


def postponed(t: dict) -> int:
    """How many times the due date was moved later (log lines "期限 A → B" with B after A)."""
    n = 0
    for item in t.get("log") or []:
        note = str(item.get("note") if isinstance(item, dict) else item)
        for a, b in POSTPONE_RE.findall(note):
            if a != "なし" and b != "なし" and b > a:
                n += 1
    return n


def _workday(d: dt.date, hol: set) -> bool:
    return d.weekday() < 5 and d not in hol


def add_workdays(d: dt.date, n: int, hol: set) -> dt.date:
    while n > 0:
        d += dt.timedelta(days=1)
        if _workday(d, hol):
            n -= 1
    return d


def dates(today: dt.date, hol: set) -> dict:
    """The fixed choices of the triage dialog, as ISO dates."""
    tomorrow = add_workdays(today, 1, hol)
    fri = today + dt.timedelta(days=(4 - today.weekday()) % 7 or 7)
    while not _workday(fri, hol) and fri > tomorrow:
        fri -= dt.timedelta(days=1)
    if fri < tomorrow:
        fri = tomorrow
    mon = today + dt.timedelta(days=(7 - today.weekday()) % 7 or 7)
    while not _workday(mon, hol):
        mon += dt.timedelta(days=1)
    return {"today": today.isoformat(), "tomorrow": tomorrow.isoformat(), "friday": fri.isoformat(),
            "monday": mon.isoformat(), "nudge": add_workdays(today, NUDGE_DAYS, hol).isoformat()}


def suggest(t: dict, *, today: dt.date, touched_bd: int | None, n_postponed: int, high_left: list[int],
            when: dict) -> dict:
    """One suggestion {action, due, choice, reason} by the rules in the module docstring.
    high_left is a one-item counter shared across tasks (rule 6)."""
    st = str(t.get("status") or "")
    if st == "waiting":
        return {"action": "nudge", "due": when["nudge"], "choice": "nudge", "reason": "待ち"}
    if st == "doing" and touched_bd is not None and touched_bd <= FRESH_DAYS:
        return {"action": "date", "due": when["today"], "choice": "today", "reason": "進行中"}
    if n_postponed >= POSTPONE_WARN:
        return {"action": "none", "due": None, "choice": "none", "reason": "延期が続く。分けるか中止を"}
    if touched_bd is None or touched_bd >= STALE_DAYS:
        return {"action": "none", "due": None, "choice": "none", "reason": "しばらく触っていない"}
    if t.get("deliver_to"):
        return {"action": "date", "due": when["today"], "choice": "today", "reason": "渡す相手がいる"}
    if str(t.get("priority") or "") == "high" and high_left[0] > 0:
        high_left[0] -= 1
        return {"action": "date", "due": when["tomorrow"], "choice": "tomorrow", "reason": "優先度が高い"}
    return {"action": "date", "due": when["friday"], "choice": "friday", "reason": "今週中に"}


def items(tasks: list[tuple[dict, dict, dt.date | None]], *, today: dt.date, hol: set) -> dict:
    """tasks: [(project, task, last_touched)] of open tasks. Returns {items, dates, promise, target}.
    Promise tasks come first, then targets; each group oldest due first."""
    when = dates(today, hol)

    def bd(a: dt.date, b: dt.date) -> int:
        n, d = 0, a
        while d < b:
            d += dt.timedelta(days=1)
            if _workday(d, hol):
                n += 1
        return n

    rows = []
    for p, t, touched in tasks:
        due = t.get("due")
        try:
            due = dt.date.fromisoformat(str(due)[:10]) if due else None
        except ValueError:
            due = None
        if not due or due >= today or str(t.get("status") or "") in ("done", "dropped"):
            continue
        rows.append((is_target(t), due, {"high": 0, "mid": 1, "low": 2}.get(str(t.get("priority") or "mid"), 1), p, t, touched))
    rows.sort(key=lambda r: (r[0], r[2], r[1]))
    high_left, out = [HIGH_SLOTS], []
    for target, due, _pri, p, t, touched in rows:
        touched_bd = bd(touched, today) if touched else None
        n = postponed(t)
        out.append({"id": str(t["id"]), "title": t.get("title") or "", "project": str(p.get("short") or p.get("name") or ""),
                    "due": due.isoformat(), "target": target, "status": t.get("status") or "todo",
                    "priority": t.get("priority") or "mid", "over_bd": bd(due, today), "touched_bd": touched_bd,
                    "postponed": n, "deliver_to": bool(t.get("deliver_to")),
                    "suggest": suggest(t, today=today, touched_bd=touched_bd, n_postponed=n, high_left=high_left, when=when)})
    out.sort(key=lambda x: (x["target"], x["due"]))
    return {"items": out, "dates": when, "promise": sum(1 for x in out if not x["target"]),
            "target": sum(1 for x in out if x["target"])}


def validate(ops: list) -> list[dict]:
    """Check a triage request [{id, action, due?, target?}] and return it normalized."""
    if not isinstance(ops, list) or not ops or len(ops) > 200:
        raise ValueError("振り分けの内容が空か多すぎる")
    out, seen = [], set()
    for op in ops:
        if not isinstance(op, dict) or not isinstance(op.get("id"), str) or op["id"] in seen:
            raise ValueError(f"振り分けの指定が不正: {op}")
        act = op.get("action")
        if act not in ACTIONS:
            raise ValueError(f"不明な振り分け: {act}")
        due = op.get("due")
        if act in ("date", "nudge"):
            if not isinstance(due, str):
                raise ValueError(f"{op['id']} の日付が無い")
            dt.date.fromisoformat(due)
        target = op.get("target")
        if target not in (None, True, False):
            raise ValueError(f"{op['id']} の target は true / false")
        seen.add(op["id"])
        out.append({"id": op["id"], "action": act, "due": due if act in ("date", "nudge") else None, "target": target})
    return out
