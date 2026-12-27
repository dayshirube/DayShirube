"""Midday re-plan: lay out the rest of today after the morning went differently from the plan.

Pure functions, no AI. tools/parts/46_midday.py reads the plan and tasks and writes the result.
- What already happened stays in the timetable; meetings and other fixed rows stay where they are.
- Unfinished 🎯 tasks are placed again: due today first, then due by the next workday, then the plan's order.
- Part of the free time stays empty (preferences.fill_ratio). Only work due today may use that margin.
- What does not fit is moved to the next workday on purpose and named in 変更履歴. Plan health still counts it as
  planned (sent_ids), so moving work away never makes the "followed" rate look better.
"""
from __future__ import annotations

import datetime as dt
import re

KINDS = {"trouble": "障害・不具合", "request": "急な依頼", "question": "質問・相談", "meeting": "急な会議",
         "meeting-change": "会議の変更", "hours-change": "勤務時間の変更", "review": "確認・承認", "other": "その他"}
MARK = "昼に組み直し"
SENT = "明日へ"
MOVABLE = ("🎯", "💬")      # rows that are laid out again; every other row is fixed
MAX_INTERRUPT = 480
SCRAP = 15                 # a remainder this short is finished today from the margin instead of moving
ID_RE = re.compile(r"[A-Z][A-Z0-9]*-\d+")
LINE_RE = re.compile(rf"^(?:- )?\d{{1,2}}:\d{{2}} {MARK}（.*?{SENT}: ([^）/]*)", re.M)


def hm(s: str) -> int:
    h, m = str(s).strip().split(":")
    return int(h) * 60 + int(m)


def fmt(m: int) -> str:
    return f"{m // 60:02d}:{m % 60:02d}"


def movable(block: dict) -> bool:
    return str(block.get("title") or "").lstrip().startswith(MOVABLE)


def parse_interrupts(values: list[str]) -> list[dict]:
    """["60:trouble"] -> [{"min": 60, "kind": "trouble"}]"""
    out = []
    for v in values:
        m, _, kind = str(v).partition(":")
        kind = kind or "other"
        if not (m.isascii() and m.isdigit()) or not 0 < int(m) <= MAX_INTERRUPT or kind not in KINDS:
            raise ValueError(f"割り込みは「分:種類」で指定してください（種類: {'・'.join(KINDS)}）: {v}")
        out.append({"min": int(m), "kind": kind})
    return out


def split(blocks: list[dict], now: int) -> tuple[list[dict], list[dict]]:
    """(rows that stay, 🎯 rows whose tasks are planned again). A movable row running right now ends at `now`."""
    stay, again = [], []
    for b in blocks:
        s, e = hm(b["start"]), hm(b["end"])
        if not movable(b):
            stay.append(b)
            continue
        if s < now:
            stay.append(b if e <= now else {**b, "end": fmt(now)})
        if "🎯" in b["title"]:
            again.append(b)
    return stay, again


def planned_minutes(blocks: list[dict]) -> dict[str, int]:
    """{task id: minutes the plan gave it today}, in plan order. A row with several tasks shares its time."""
    out: dict[str, int] = {}
    for b in blocks:
        ids = list(dict.fromkeys(ID_RE.findall(str(b.get("task") or ""))))
        for i in ids:
            out[i] = out.get(i, 0) + max(5, (hm(b["end"]) - hm(b["start"])) // len(ids))
    return out


def urgency(due: dt.date | None, day: dt.date, nxt: dt.date) -> int:
    """0: due today or earlier, 1: due by the next workday, 2: can wait."""
    return 2 if due is None or due > nxt else (0 if due <= day else 1)


def layout(items: list[dict], spans: list[tuple[int, int, str]], *, day: dt.date, nxt: dt.date,
           fill: float, min_block: int) -> dict:
    """Place items [{id, title, action, need, due, personal}] in free spans [(start, end, "work"|"window")].
    Returns {blocks, placed: {id: min}, sent: [{id, title, left, due, risk}], margin}."""
    from plan_draft import MAX_BLOCK
    free = [list(s) for s in sorted(spans) if s[1] > s[0]]
    total = sum(e - s for s, e, _ in free)
    budget, used, blocks, placed, sent = int(total * fill) // 5 * 5, 0, [], {}, []
    queue = sorted(enumerate(items), key=lambda x: (urgency(x[1].get("due"), day, nxt), x[0]))
    for _, it in queue:
        level, left = urgency(it.get("due"), day, nxt), it["need"]
        limit = total if level == 0 else budget
        for sp in free:
            if left <= 0:
                break
            if it.get("personal") and sp[2] != "window":
                continue
            take = min(sp[1] - sp[0], left, limit - used)
            if 0 < take < left <= min(take + SCRAP, sp[1] - sp[0], total - used):
                take = left
            if take <= 0 or take < min(min_block, left):
                continue
            placed[it["id"]] = placed.get(it["id"], 0) + take
            count = (take + MAX_BLOCK - 1) // MAX_BLOCK
            for part in range(count):
                length = take // count + int(part < take % count)
                blocks.append({"start": fmt(sp[0]), "end": fmt(sp[0] + length), "title": f"🎯 {it['title']}",
                               "task": it["id"], "action": it.get("action")})
                sp[0] += length
            used += take
            left -= take
        if left > 0:
            sent.append({"id": it["id"], "title": it["title"], "left": left, "due": it.get("due"), "risk": ("today", "next", "")[level]})
    return {"blocks": blocks, "placed": placed, "sent": sent, "margin": total - used}


def change_line(now: dt.datetime, interrupts: list[dict], done: list[str], sent: list[str]) -> str:
    parts = [f"割り込み {x['min']}分・{KINDS[x['kind']]}" for x in interrupts]
    if done:
        parts.append("済み: " + "、".join(done))
    parts.append(f"{SENT}: " + ("、".join(sent) or "なし"))
    return f"- {now:%H:%M} {MARK}（{' / '.join(parts)}）"


def sent_ids(changes: list[str]) -> list[str]:
    """Tasks moved to the next workday by a midday re-plan of that day (parse_daily()["changes"])."""
    return list(dict.fromkeys(i for c in changes for m in LINE_RE.finditer(c) for i in ID_RE.findall(m.group(1))))


def _section(lines: list[str], name: str) -> tuple[int, int] | None:
    start = next((i for i, l in enumerate(lines) if l.strip() == f"## {name}"), None)
    if start is None:
        return None
    return start, next((i for i in range(start + 1, len(lines)) if lines[i].startswith("## ")), len(lines))


def rewrite(text: str, blocks: list[dict], change: str) -> str:
    """Replace the timetable rows and add the change line. Everything else in the daily file is kept as it is."""
    lines = text.split("\n")
    table = _section(lines, "時間割")
    if table is None:
        raise ValueError("今日の計画に時間割がありません")
    rows = [i for i in range(table[0] + 1, table[1]) if re.match(r"^\|\s*\d{1,2}:\d{2}\s*-", lines[i])]
    if not rows:
        raise ValueError("今日の計画に時間割がありません")
    cell = lambda v: (str(v or "").replace("|", "／").replace("\n", " ").strip() or "-")
    new = [f"| {b['start']}-{b['end']} | {cell(b['title'])} | {cell(b.get('task'))} | {cell(b.get('action'))} |"
           for b in sorted(blocks, key=lambda b: (hm(b["start"]), hm(b["end"])))]
    gone = set(rows)
    lines = [x for i, l in enumerate(lines) for x in (new if i == rows[0] else [] if i in gone else [l])]
    log = _section(lines, "変更履歴")
    if log is None:
        at = _section(lines, "時間割")[1]
        lines[at:at] = ["## 変更履歴", "", change, ""]
    else:
        items = [i for i in range(log[0] + 1, log[1]) if lines[i].startswith("- ")]
        lines.insert(items[-1] + 1 if items else log[0] + 1, change)
    return "\n".join(lines)


def planning_tasks(projects, completed=()):
    """Copy scheduling fields. The closest explicit date wins, including its type."""
    idx = {t["id"]: t for p in projects for t in p["tasks"] if t.get("id")}
    closed = set(completed) | {i for i, t in idx.items() if t.get("status") in ("done", "dropped")}
    for p in projects:
        if p.get("status") in ("paused", "done", "dropped"):
            continue
        rows = []
        for original in p["tasks"]:
            if not original.get("id"):
                continue
            t = dict(original)
            seen = set()
            current = original
            while current and current["id"] not in seen:
                seen.add(current["id"])
                if current.get("due"):
                    t["due"], t["due_type"] = current["due"], current.get("due_type")
                    break
                current = idx.get(current.get("parent"))
            t["_blocked"] = [i for i in t.get("depends_on") or [] if i not in closed]
            rows.append(t)
        yield {**p, "tasks": rows}


def estimate(task):
    """Full remaining minutes, independent of a single work block's size."""
    import math
    return max(0, math.ceil(float(task.get("estimate_h") or 0) * 60 - 1e-8))


def baseline(changes):
    for line in changes:
        if LINE_RE.match(line) and (m := re.search(r" / 朝の対象: ([^/）]*)", line)):
            return ID_RE.findall(m[1])
    return None


def balances(changes, idx, *, same_day=False):
    """Only the newest replan applies. An edited estimate supersedes the transfer."""
    for line in reversed(changes):
        if LINE_RE.match(line):
            # Today's confirmed remainder and the part sent to tomorrow are different quantities.
            field = "再計画時" if same_day else "残り"
            section = line.partition(" / " + field + ": ")[2].split(" / ")[0]
            return {i: int(n) for i, n, old in re.findall(r"([A-Z][A-Z0-9]*-\d+)=(\d+)分\(元(\d+)分\)", section)
                    if i in idx and estimate(idx[i]) == int(old)}
    return {}


def balance_note(label, quantities, idx):
    return label + ": " + "、".join(f"{i}={n}分(元{estimate(idx[i])}分)" for i, n in quantities.items())


def revision(result, done, left, waits):
    """Include the original file and the displayed schedule. Ignore only the clock label."""
    import hashlib
    import json
    state = {k: v for k, v in result.items() if k != "change"}
    payload = [state, result["change"].split(MARK, 1)[1], done, left, waits]
    return hashlib.sha256(json.dumps(payload, sort_keys=True, default=str).encode()).hexdigest()


def options(req):
    def clock(value):
        if not isinstance(value, str) or not re.fullmatch(r"(?:[01]\d|2[0-3]):[0-5]\d", value):
            raise ValueError("時刻を確認してください")
        return hm(value)

    done, left, waits = [], {}, {}
    for item in req.get("items", []):
        i, mode = item["id"], item["mode"]
        if not ID_RE.fullmatch(i) or i in done or i in waits or i in left:
            raise ValueError("タスクを確認してください")
        if mode == "done":
            done.append(i)
        elif mode == "wait":
            waits[i] = " ".join(str(item.get("who") or "").split())[:100]
        elif mode == "left" and type(item.get("minutes")) is int:
            left[i] = item["minutes"]
        else:
            raise ValueError("残り時間を確認してください")
    reserve = (clock(req.get("start")), clock(req.get("end"))) if req.get("start") or req.get("end") else None
    return done, left, waits, parse_interrupts(req.get("interrupts", [])), clock(req["until"]) if req.get("until") else None, reserve
