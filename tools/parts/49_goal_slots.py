"""Find a place for an unscheduled long-term goal without moving any work."""
from __future__ import annotations


def goal_slots(day, now_min, projects, profile, hol, calendar, personal, checkpoints):
    idx = task_index(projects)
    roots = [t for p, t in iter_tasks(projects) if t.get("kind") == "long-term"
             and p.get("status") not in ("paused", "dropped")]
    if not roots or availability.pending(calendar, day):
        return []
    children = {}
    inactive = {t["id"] for p in projects if p.get("status") in ("paused", "done", "dropped") for t in p["tasks"]}
    for t in idx.values():
        if t.get("parent"):
            children.setdefault(t["parent"], []).append(t)

    def ready(t):
        return (t["id"] not in inactive and t.get("status") in ("todo", "doing") and not t.get("inbox")
                and all(idx.get(i, {}).get("status") in ("done", "dropped") for i in t.get("depends_on") or []))

    def leaves(t, seen):
        if t["id"] in seen or not ready(t):
            return
        seen.add(t["id"])
        kids = [k for k in children.get(t["id"], []) if k.get("status") not in ("done", "dropped")]
        if not kids:
            yield t
        for k in kids:
            yield from leaves(k, seen)

    # The desktop week starts on Sunday. Count a goal and all descendants together.
    sunday = day - dt.timedelta(days=(day.weekday() + 1) % 7)
    booked, slots = set(), []
    for offset in range(7):
        date = sunday + dt.timedelta(days=offset)
        blocks = _daily_blocks(date)
        for b in blocks:
            if "不参加" in b["title"]:
                continue
            for tid in ID_RE.findall(b.get("task") or ""):
                while tid in idx and tid not in booked:
                    booked.add(tid)
                    tid = idx[tid].get("parent")
        if date < day or availability.pending(calendar, date) or not is_workday(date, hol):
            continue
        busy = plan_busy(profile, date, calendar=calendar, personal=personal,
                         skipped=[b for b in blocks if "不参加" in b["title"]])[1]
        busy += planned_fixed(profile, blocks)
        work, windows, _ = plan_spans(profile, date, hol, busy)
        for a, b in sorted(work + windows):
            start = max(a, (now_min or 0) if date == day else 0)
            start = ((start + 14) // 15) * 15
            if start < b:
                slots.append((date, start, b))
    priority = {"high": 0, "mid": 1, "low": 2}
    def rank(t):
        return priority.get(t.get("priority"), 1), to_date(t.get("due")) or dt.date.max, t["id"]

    suggestions = []
    for root in roots:
        if root["id"] in booked:
            continue
        job = min(leaves(root, set()), key=lambda t: (not t.get("next_up"), t.get("status") != "doing", rank(t)), default=None)
        if not job:
            continue
        milestone = min((m for m in root.get("milestones") or [] if not m.get("done") and to_date(m.get("date"))),
                        key=lambda m: to_date(m["date"]), default={})
        due = min((d for d in map(to_date, [root.get("due"), job.get("due"), milestone.get("date")]) if d), default=dt.date.max)
        duration = min(90, max(15, round((_num(job.get("estimate_h")) or 1.5) * 4) * 15))
        label = milestone.get("title") if to_date(milestone.get("date")) == due else None
        item = {"goal": root["id"], "id": job["id"], "milestone": label or "",
                "by": str(due) if due < dt.date.max else "", "slot": None}
        for date, start, end in slots:
            if date > due:
                break
            # Do not reserve a second copy of a task already included in workload.
            cap = min((c["plan_min"] - c["need_min"] for c in checkpoints
                       if c["due"] >= date and job["id"] not in c["included"]), default=duration)
            length = min(duration, (end - start) // 15 * 15, int(cap // 15) * 15)
            if length >= min(duration, 30):
                item["slot"] = {"date": str(date), "start": fmt(start), "end": fmt(start + length)}
                break
        suggestions.append((rank(root)[0], due, root["id"], item))
    return [entry[-1] for entry in sorted(suggestions)]
