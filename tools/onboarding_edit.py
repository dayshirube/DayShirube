"""「はじめに」の画面で、AI なしで入力したものを書く（POST /api/start）。

  basics  名前・勤務時間（settings.py と同じ行の書き換え）と、固定の会議の追加（profile.yaml の every_weekday・weekly_meetings）
  project 大枠を1つ足す（new_project。id と ID の頭は自動で決める）
  person  メンバーを1人足す（people.yaml の people の末尾）
  autostart  Start at login using launchd on macOS, systemd in WSL or a Windows Startup shortcut.

ほかの行・コメントには触らない（会議の欄だけは、その欄を1行の書き方で書き直す）。
"""
from __future__ import annotations

import json
import os
import re
import subprocess
import sys
from pathlib import Path

import yaml

import settings

FREQS = {"daily", *settings.WEEKDAYS}
SPAN = re.compile(r"^(?:[01]\d|2[0-3]):[0-5]\d-(?:[01]\d|2[0-3]):[0-5]\d$|^(?:[01]\d|2[0-3]):[0-5]\d-24:00$")


def _flow(v) -> str:
    """dict・list を1行の YAML（JSON は YAML として読める）にする。"""
    return json.dumps(v, ensure_ascii=False)


def _meeting(m: dict) -> tuple[str, dict]:
    freq = str(m.get("freq") or "").strip()
    start, end = str(m.get("start") or "").strip(), str(m.get("end") or "").strip()
    title = str(m.get("title") or "").strip()[:60]
    if freq not in FREQS:
        raise ValueError("会議の頻度は「毎日」か曜日を選んでください")
    if not title:
        raise ValueError("会議の名前を入れてください")
    span = f"{start}-{end}"
    if not SPAN.match(span) or start >= end:
        raise ValueError(f"「{title}」の時間は HH:MM〜HH:MM で入れてください")
    return freq, {"time": span, "title": title}


def save_basics(data: Path, req: dict) -> None:
    name = str(req.get("name") or "").strip()
    ws_, we_ = str(req.get("work_start") or ""), str(req.get("work_end") or "")
    if not name or len(name) > 40:
        raise ValueError("名前を入れてください（40文字まで）")
    if not (settings.HM.match(ws_) and settings.HM.match(we_)) or ws_ >= we_:
        raise ValueError("勤務時間は HH:MM〜HH:MM で入れてください")
    ls_, le_ = str(req.get("lunch_start") or ""), str(req.get("lunch_end") or "")
    if (ls_ or le_) and (not (settings.HM.match(ls_) and settings.HM.match(le_)) or ls_ >= le_):
        raise ValueError("昼休みは HH:MM〜HH:MM で入れてください")
    adds = [_meeting(m) for m in req.get("meetings") or [] if isinstance(m, dict) and any(str(m.get(k) or "").strip() for k in ("start", "end", "title"))]   # 頻度だけの空の行は無視
    reminders = req.get("reminders") or {}
    if not isinstance(reminders, dict):
        raise ValueError("通知の設定を確認してください")
    for key, value in reminders.items():
        if key == "notify_minutes":
            if type(value) is not int or not 1 <= value <= 120:
                raise ValueError("会議の通知は1〜120分前に設定してください")
        elif key not in ("notify_os", "notify_meetings", "notify_review", "notify_sound") or type(value) is not bool:
            raise ValueError("通知の設定を確認してください")
    prof = data / "profile.yaml"
    settings.set_value(prof, ["work_hours", "start"], settings.q(ws_))
    settings.set_value(prof, ["work_hours", "end"], settings.q(we_))
    settings.set_value(data / "people.yaml", ["me", "name"], settings.q(name))
    if ls_ or le_:   # 昼休み（任意）。時間割の空きを正しく出すため
        settings.set_value(prof, ["lunch"], _flow({"start": ls_, "end": le_}))
    elif req.get("no_lunch") is True:
        settings.set_value(prof, ["lunch"], "null")
    if "focus_time" in req:
        settings.set_value(prof, ["preferences", "focus_time"], settings.q(str(req["focus_time"]).strip()[:30]))
    if "office_days" in req:
        days = [day for day in settings.WEEKDAYS if day in (req["office_days"] or [])]
        settings.set_value(prof, ["office_days"], _flow(days))
    for key, value in reminders.items():
        settings.save_pref(data, key, value)
    if reminders.get("notify_os") is False and (yaml.safe_load(prof.read_text(encoding="utf-8")).get("preferences") or {}).get("notify_windows"):
        settings.set_value(prof, ["preferences", "notify_windows"], "false")
    if not adds:
        return
    p = yaml.safe_load(prof.read_text(encoding="utf-8")) or {}
    daily = list(p.get("every_weekday") or [])
    weekly = {k: list(v or []) for k, v in (p.get("weekly_meetings") or {}).items()}
    for freq, m in adds:
        xs = daily if freq == "daily" else weekly.setdefault(freq, [])
        if not any(isinstance(x, dict) and x.get("title") == m["title"] and x.get("time") == m["time"] for x in xs):
            xs.append(m)
    settings.set_value(prof, ["every_weekday"], _flow(daily))
    settings.set_value(prof, ["weekly_meetings"], _flow({k: weekly[k] for k in settings.WEEKDAYS if weekly.get(k)}))


def _next_id(projects: list[dict]) -> tuple[str, str]:
    """画面から足す大枠の id（p1, p2…）と ID の頭（P1, P2…）。使われていない最小の番号。"""
    ids = {p.get("id") for p in projects}
    prefixes = {p.get("prefix") for p in projects}
    n = 1
    while f"p{n}" in ids or f"P{n}" in prefixes:
        n += 1
    return f"p{n}", f"P{n}"


def add_project(req: dict, *, load_projects, new_project) -> str:
    name = str(req.get("name") or "").strip()[:40]
    goal = str(req.get("goal") or "").strip()[:200]
    if not name:
        raise ValueError("大枠の名前を入れてください")
    projects = load_projects()
    if any(p.get("name") == name for p in projects):
        raise ValueError(f"「{name}」はもうあります")
    pid, prefix = _next_id(projects)
    try:
        new_project(pid, prefix, name, goal)
    except SystemExit as ex:   # new_project は CLI 用に SystemExit で止める
        raise ValueError(str(ex)) from None
    return pid


def add_person(data: Path, req: dict) -> None:
    name = str(req.get("name") or "").strip()[:40]
    relation = str(req.get("relation") or "").strip()[:40]
    if not name:
        raise ValueError("名前を入れてください（例: 田中さん）")
    f = data / "people.yaml"
    t = f.read_text(encoding="utf-8") if f.exists() else ""
    people = (yaml.safe_load(t) or {}).get("people") or []
    if any(isinstance(x, dict) and x.get("name") == name for x in people):
        raise ValueError(f"「{name}」はもういます")
    item = {"name": name, **({"relation": relation} if relation else {})}
    line = f"  - {_flow(item)}"
    if re.search(r"^people:\s*\[\]\s*(#.*)?$", t, re.M):
        t = re.sub(r"^people:\s*\[\]\s*(#.*)?$", "people:\n" + line.replace("\\", "\\\\"), t, count=1, flags=re.M)
    elif re.search(r"^people:\s*$", t, re.M):
        lines = t.split("\n")
        i = next(i for i, l in enumerate(lines) if re.match(r"^people:\s*$", l)) + 1
        while i < len(lines) and (lines[i].startswith((" ", "\t", "-")) or not lines[i].strip()):
            i += 1
        while i > 0 and not lines[i - 1].strip():   # 末尾の空行の前に入れる
            i -= 1
        lines.insert(i, line)
        t = "\n".join(lines)
    else:
        raise ValueError("people.yaml の people の欄が読めません（AI に頼むか、手で直してください）")
    t = t if t.endswith("\n") else t + "\n"
    yaml.safe_load(t)   # 壊していないか
    tmp = f.with_suffix(".tmp")
    tmp.write_text(t, encoding="utf-8")
    tmp.replace(f)


APP_DIRS = (Path("/Applications"), Path.home() / "Applications")


def app_outside_applications(executable: str | None = None) -> bool:
    """Mac のアプリ（DayShirube.app）を「アプリケーション」の外（DMG・ダウンロード・macOS が一時的に移した場所）から開いているか。
    自動起動にはアプリの中の Python の場所を登録するので、外の場所だと再ログインで見つからなくなる。アプリでない Python なら False。"""
    exe = executable or sys.executable
    if sys.platform != "darwin" or ".app/Contents/" not in exe:
        return False
    app = Path(exe[:exe.index(".app/Contents/") + 4])
    return not any(app.parent == d for d in APP_DIRS) or "AppTranslocation" in exe


def enable_autostart(ws: Path, core: Path) -> str:
    """Register DayShirube to start at sign-in for the current platform."""
    if sys.platform == "win32":
        import autostart_windows
        autostart_windows.configure(core, ws, enable=True)
        return ""
    if app_outside_applications():
        raise ValueError("DayShirube を「アプリケーション」フォルダへ移し、そこから開き直してから登録してください")
    env = {**os.environ, "BRIDGE_HOME": str(ws), "BRIDGE_PYTHON": sys.executable}
    r = subprocess.run(["bash", str(core / "tools" / "autostart.sh"), "install"], env=env, capture_output=True, text=True, timeout=60)
    if r.returncode:
        raise ValueError(f"自動起動を登録できませんでした: {(r.stderr or r.stdout).strip()[-300:]}")
    return (r.stdout or "").strip()


def disable_autostart(ws: Path, core: Path) -> None:
    """The running server is the one that answers this request, so it is not stopped."""
    if sys.platform == "darwin":
        raise ValueError("This action is not available on macOS")
    if sys.platform != "win32":
        r = subprocess.run(["bash", str(core / "tools" / "autostart.sh"), "disable"], capture_output=True, text=True, timeout=60)
        if r.returncode:
            raise ValueError(f"自動起動を解除できませんでした: {(r.stderr or r.stdout).strip()[-300:]}")
        return
    import autostart_windows
    autostart_windows.configure(core, ws, enable=False)
