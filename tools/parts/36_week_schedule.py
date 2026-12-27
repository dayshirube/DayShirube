# Part of tasks.py. Add or move one work block from the weekly calendar.
from __future__ import annotations

_WEEK_TIME = re.compile(r"(?:[01][0-9]|2[0-3]):[0-5][0-9]|24:00")
_WEEK_BLOCK_FIELDS = ("start", "end", "title", "task", "action")


def _week_schedule_date(value, today: dt.date) -> dt.date:
    if not isinstance(value, str) or not re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", value):
        raise ValueError("Invalid schedule date")
    day = dt.date.fromisoformat(value)
    if day < today:
        raise ValueError("過去の時間割は今週の画面から変更できません")
    return day


def _week_schedule_base(day: dt.date) -> list[dict]:
    """Preserve the meetings and lunch shown before a day has a timetable."""
    profile = load_profile()
    workday = is_workday(day, holidays(profile))
    meetings = meetings_for(profile, day) if workday else [
        event for event in profile.get("schedule_exceptions") or []
        if str(event.get("date"))[:10] == day.isoformat() and event.get("time")
    ]
    blocks = []
    for meeting in meetings:
        start, end = meeting["time"].split("-")
        blocks.append({"start": start, "end": end, "title": f"🗓 {meeting['title']}", "task": None, "action": None})
    lunch = (profile.get("lunch_by_weekday") or {}).get(WEEKDAYS[day.weekday()], profile.get("lunch"))
    if workday and lunch:
        blocks.append({**lunch, "title": "昼休み", "task": None, "action": None})
    return blocks


def _week_schedule_block(task_id: str) -> dict:
    for project in load_projects():
        if project.get("status") in ("done", "dropped", "paused"):
            continue
        for task in project["tasks"]:
            if task["id"] == task_id and task.get("status") in ("todo", "doing", "waiting"):
                return {"title": f"🎯 {task['title']}", "task": task_id, "action": task.get("next_action")}
    raise ValueError("追加できるタスクが見つかりません")


def week_schedule_apply(req: dict, today: dt.date | None = None) -> dict:
    """Edit only the affected rows, using an exact source block and a shared undo."""
    today = today or dt.date.today()
    destination = _week_schedule_date(req.get("date"), today)
    start, end = req.get("start"), req.get("end")
    if not all(isinstance(v, str) and _WEEK_TIME.fullmatch(v) for v in (start, end)) or start >= end:
        raise ValueError("時刻は HH:MM 形式で指定し、終了は開始より後にしてください")
    source = req.get("source")
    origin = _week_schedule_date(source.get("date"), today) if isinstance(source, dict) else None
    if source is not None and origin is None:
        raise ValueError("Invalid source block")
    days = dict.fromkeys((origin, destination)) if origin else {destination: None}
    with worklog_lock():
        if "goal" in req:
            current = capacity(today, now=True)["goals"]
            slot = {"date": str(destination), "start": start, "end": end}
            if origin or not any(g["goal"] == req["goal"] and g["id"] == req.get("id") and g["slot"] == slot for g in current):
                raise ValueError("予定が変わりました。新しい案を確認してください")
        before = {day: _daily_text(day) for day in days}
        blocks = {day: parse_daily_text(before[day] or "")["blocks"] for day in days}
        if origin:
            source_block = {field: source.get(field) for field in _WEEK_BLOCK_FIELDS}
            if source_block not in blocks[origin]:
                raise ValueError("元の作業枠が変更されました。画面を読み直してください")
            if not source_block["title"].startswith(("🎯", "💬")):
                raise ValueError("移動できるのは作業枠です")
            if origin == destination and (source_block["start"], source_block["end"]) == (start, end):
                return {"date": destination.isoformat(), "undo": None}
            blocks[origin].remove(source_block)
            block = source_block
        else:
            block = _week_schedule_block(req.get("id"))
        block = {**block, "start": start, "end": end}
        if block in blocks[destination]:
            raise ValueError("同じ作業枠がすでにあります")
        if not blocks[destination] and (not before[destination] or origin != destination):
            blocks[destination] = _week_schedule_base(destination)
        blocks[destination].append(block)
        label = _cell(block["title"])
        change = f"「今週」で {label} を追加（{start}–{end}）"
        if origin:
            change = f"「今週」で {label} を移動（{origin} {source_block['start']} → {destination} {start}）"
        updates = [(DATA / "daily" / f"{day.isoformat()}.md", before[day],
                    _daily_edit_text(day, before[day], blocks[day], change)) for day in days]
        if any(_daily_text(day) != before[day] for day in days):
            raise ValueError("時間割が変更されました。画面を読み直してください")
        _write_file_updates(updates)
        token = f"week-schedule:{dt.datetime.now().timestamp()}"
        _UNDO[token] = updates
        return {"date": destination.isoformat(), "undo": token}
