"""「自分時間」で登録した予定。勤務の daily と独立して保存する。"""
from __future__ import annotations

import datetime as dt
import re
import tempfile
from pathlib import Path

import yaml
from file_lock import exclusive


def load(data: Path) -> dict:
    path = data / "personal_schedule.yaml"
    try:
        schedule = yaml.safe_load(path.read_text(encoding="utf-8")) or {}
    except FileNotFoundError:
        return {}
    if not isinstance(schedule, dict):
        raise ValueError("日付ごとに予定の一覧を指定してください")
    result = {}
    for date, entries in schedule.items():
        date = str(date)
        _check_date(date)
        if not isinstance(entries, list) or not all(isinstance(entry, dict) for entry in entries):
            raise ValueError(f"{date} の予定を一覧で指定してください")
        normalized = [_entry(entry, _check_id(entry.get("id")), set(), entry) for entry in entries]
        if len({entry["id"] for entry in normalized}) != len(normalized):
            raise ValueError(f"{date} に同じ ID の予定があります")
        result[date] = normalized
    return result


def _check_date(date) -> None:
    if not isinstance(date, str) or not re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", date):
        raise ValueError("日付を YYYY-MM-DD で指定してください")
    dt.date.fromisoformat(date)


def _check_id(key) -> str:
    if not isinstance(key, str) or not re.fullmatch(r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}", key):
        raise ValueError("予定の ID が正しくありません")
    return key


def change(data: Path, req: dict, task_ids: set[str]) -> dict:
    if not isinstance(req, dict):
        raise ValueError("予定の形式が正しくありません")
    date, key, action = (req.get(k) for k in ("date", "id", "action"))
    _check_date(date)
    _check_id(key)

    path = data / "personal_schedule.yaml"
    # 別のタブやサーバープロセスから同時に保存されても、読み込みから更新まで直列にする
    with exclusive(data.parent / ".bridge" / "personal-schedule.lock"):
        schedule = load(data)
        entries = schedule.get(date, [])
        current = next((entry for entry in entries if entry["id"] == key), None)
        rest = [entry for entry in entries if entry["id"] != key]
        if action == "save":
            entry = _entry(req, key, task_ids, current)
            if current == entry:
                return schedule
            if req.get("previous") != current:
                raise ValueError("予定が別の画面で変更されました。ページを更新してください")
            if any(entry["start"] < other["end"] and other["start"] < entry["end"] for other in rest):
                raise ValueError("ほかの自分時間の予定と重なっています")
            rest.append(entry)
        elif action == "delete":
            if current is None:
                return schedule
            if req.get("previous") != current:
                raise ValueError("予定が別の画面で変更されました。ページを更新してください")
        else:
            raise ValueError("予定の操作が正しくありません")

        if rest:
            schedule[date] = sorted(rest, key=lambda entry: entry["start"])
        else:
            schedule.pop(date, None)
        with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=data, delete=False) as file:
            temp = Path(file.name)
        try:
            temp.write_text(yaml.safe_dump(dict(sorted(schedule.items())), allow_unicode=True, sort_keys=False), encoding="utf-8")
            temp.replace(path)
        finally:
            temp.unlink(missing_ok=True)
        return schedule


def _entry(req: dict, key: str, task_ids: set[str], current: dict | None) -> dict:
    start, end, title, task = (req.get(k) for k in ("start", "end", "title", "task"))
    time = re.compile(r"(?:[01]\d|2[0-3]):[0-5]\d")
    if not isinstance(start, str) or not time.fullmatch(start) or not isinstance(end, str) or not (time.fullmatch(end) or end == "24:00"):
        raise ValueError("開始と終了を時刻で指定してください")
    if start >= end:
        raise ValueError("終了は開始より後にしてください")
    if not isinstance(title, str) or not 1 <= len(title.strip()) <= 120 or len(title.splitlines()) != 1:
        raise ValueError("予定名を120文字以内の1行で入力してください")
    if task is not None and (not isinstance(task, str) or task not in task_ids and task != (current or {}).get("task")):
        raise ValueError("紐づけるタスクが見つかりません")
    return {"id": key, "start": start, "end": end, "title": title.strip(), "task": task}
