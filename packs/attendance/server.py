"""勤怠。出勤・退勤・休憩の記録、在席の状態、今いる場所、休暇の申請と有給の残りを、画面とコマンドで同じデータ（data/attendance.json）に保存する。"""
from __future__ import annotations

from contextlib import contextmanager
import json
import re
import tempfile
import uuid

_AT_STATUSES = ("auto", "working", "meeting", "focus", "break", "away", "off")
_AT_STATUS_LABEL = {"working": "勤務中", "meeting": "会議中", "focus": "集中", "break": "休憩中", "away": "離席中",
                    "off": "退勤", "before": "勤務前", "leave": "休暇"}
_AT_PLACES = ("office", "home", "out", "trip")
_AT_PLACE_LABEL = {"office": "出社", "home": "在宅", "out": "外出", "trip": "出張"}
# 休暇の種類。days は1回で使う日数（時間休は hours / 1日の時間）。paid が真のものは有給の残りから引く。
_AT_KINDS = {"paid": ("有給休暇", True), "am": ("午前半休", True), "pm": ("午後半休", True), "hourly": ("時間休", True),
             "special": ("特別休暇", False), "comp": ("代休", False)}
_AT_LEAVE_STATUSES = ("draft", "requested", "approved", "rejected", "cancelled")
_AT_TIME = re.compile(r"^([01]?\d|2[0-3]):[0-5]\d$")
_AT_DATE = re.compile(r"^\d{4}-\d{2}-\d{2}$")


def _at_path():
    return ROOT / "data" / "attendance.json"


def _at_empty():
    return {"revision": 0, "settings": {"dayHours": 8, "approver": ""}, "presence": {"status": "auto", "note": "", "date": ""},
            "days": {}, "grants": [], "leaves": []}


def attendance_get(query=None):
    try:
        raw = _at_path().read_text(encoding="utf-8")
    except FileNotFoundError:
        return _at_empty()
    try:
        state = json.loads(raw)
        if isinstance(state, dict) and isinstance(state.get("days"), dict):
            base = _at_empty()
            for key, value in base.items():
                state.setdefault(key, value)
            for key, value in base["settings"].items():
                state["settings"].setdefault(key, value)
            return state
    except ValueError:
        pass
    raise ValueError("勤怠の記録を読み込めません。data/attendance.json を確認してください")


@contextmanager
def _attendance_lock():
    # 画面とコマンド（AI）が同時に書いても、片方の変更を消さないよう読み込みから置換までロックする。
    path = ROOT / ".bridge" / "attendance.lock"
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("a+b") as guard:
        if os.name == "nt":
            import msvcrt
            if guard.tell() == 0:
                guard.write(b"0")
                guard.flush()
            guard.seek(0)
            msvcrt.locking(guard.fileno(), msvcrt.LK_LOCK, 1)
        else:
            import fcntl
            fcntl.flock(guard, fcntl.LOCK_EX)
        yield


def _at_write(state):
    path = _at_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    stream = tempfile.NamedTemporaryFile(dir=path.parent, prefix=".attendance-", mode="w", encoding="utf-8", delete=False)
    temporary = Path(stream.name)
    try:
        with stream:
            json.dump(state, stream, ensure_ascii=False, indent=2)
            stream.write("\n")
            stream.flush()
            os.fsync(stream.fileno())
        temporary.replace(path)
    finally:
        temporary.unlink(missing_ok=True)


# ---------- 計算 ----------
def _at_min(value):
    h, m = value.split(":")
    return int(h) * 60 + int(m)


def _at_now():
    now = dt.datetime.now()
    return now.date().isoformat(), now.strftime("%H:%M")


def _at_span(start, end):
    """start から end までの分。日付をまたぐ（end が小さい）ときは翌日として数える。"""
    a, b = _at_min(start), _at_min(end)
    return b - a if b >= a else b + 1440 - a


def attendance_worked(day, now=None):
    """その日の実働（分）と休憩（分）。退勤が無ければ now（"HH:MM"）までを数える。"""
    if not day or not day.get("in"):
        return 0, 0
    end = day.get("out") or now
    if not end:
        return 0, 0
    total = _at_span(day["in"], end)
    rest = 0
    for b in day.get("breaks") or []:
        if b.get("start"):
            stop = b.get("end") or (None if day.get("out") else now)
            if stop:
                rest += min(_at_span(b["start"], stop), total)
    return max(0, total - rest), rest


def _at_day_list(start, end):
    a, b = dt.date.fromisoformat(start), dt.date.fromisoformat(end)
    return [(a + dt.timedelta(days=i)).isoformat() for i in range((b - a).days + 1)]


def attendance_leave_days(leave, day_hours=8):
    """休暇1件で使う日数。1日の休暇は期間の営業日（土日・profile の休日を除く）を数える。"""
    kind = leave["kind"]
    if kind in ("am", "pm"):
        return 0.5
    if kind == "hourly":
        return round(float(leave.get("hours") or 0) / max(1, day_hours), 3)
    try:
        hol = holidays(load_profile())
    except Exception:
        hol = set()
    return float(sum(1 for d in _at_day_list(leave["from"], leave.get("to") or leave["from"])
                     if is_workday(dt.date.fromisoformat(d), hol)))


def _at_add_years(day, years):
    d = dt.date.fromisoformat(day)
    try:
        return d.replace(year=d.year + years)
    except ValueError:   # 2/29
        return d.replace(year=d.year + years, day=28)


def attendance_balance(state, today=None):
    """有給の残り。付与は2年で失効し、使った日は古い付与から引く。申請中も予定として引く。"""
    today = today or dt.date.today().isoformat()
    hours = state["settings"].get("dayHours") or 8
    grants = sorted(({"id": g["id"], "date": g["date"], "days": float(g["days"]),
                      "expires": (_at_add_years(g["date"], 2) - dt.timedelta(days=1)).isoformat(), "left": float(g["days"])}
                     for g in state["grants"]), key=lambda g: g["date"])
    used = taken = pending = 0.0
    for leave in sorted(state["leaves"], key=lambda x: x["from"]):
        if not _AT_KINDS[leave["kind"]][1] or leave["status"] not in ("requested", "approved"):
            continue
        need = attendance_leave_days(leave, hours)
        used += need
        if leave["status"] == "approved":
            taken += need
        else:
            pending += need
        for g in grants:
            if need <= 0:
                break
            if g["date"] <= leave["from"] <= g["expires"] and g["left"] > 0:
                take = min(g["left"], need)
                g["left"] -= take
                need -= take
    alive = [g for g in grants if g["date"] <= today <= g["expires"]]
    left = round(sum(g["left"] for g in alive), 3)
    soon = next((g for g in sorted(alive, key=lambda g: g["expires"]) if g["left"] > 0), None)
    # 年5日の取得義務: いちばん新しい付与日から1年のあいだに取った（取る予定の）有給
    latest = max((g for g in grants if g["date"] <= today), key=lambda g: g["date"], default=None)
    year_used = 0.0
    if latest:
        until = (_at_add_years(latest["date"], 1) - dt.timedelta(days=1)).isoformat()
        year_used = sum(attendance_leave_days(x, hours) for x in state["leaves"]
                        if _AT_KINDS[x["kind"]][1] and x["status"] in ("requested", "approved") and latest["date"] <= x["from"] <= until)
    return {"left": left, "pending": round(pending, 3), "taken": round(taken, 3),
            "expiring": {"date": soon["expires"], "days": round(soon["left"], 3)} if soon else None,
            "year": {"from": latest["date"], "used": round(year_used, 3)} if latest else None}


def attendance_status(state, today=None, now=None):
    """在席の状態（予定を見ない簡易版。画面は予定の会議も見て決める）。"""
    if not today or not now:
        today, now = _at_now()
    day = state["days"].get(today) or {}
    presence = state["presence"]
    leave = next((x for x in state["leaves"] if x["status"] == "approved" and x["kind"] in ("paid", "special", "comp")
                  and x["from"] <= today <= (x.get("to") or x["from"])), None)
    if presence.get("status") not in (None, "auto") and presence.get("date") == today:
        return presence["status"]
    if leave and not day.get("in"):
        return "leave"
    if not day.get("in"):
        return "before"
    if day.get("out"):
        return "off"
    if any(b.get("start") and not b.get("end") for b in day.get("breaks") or []):
        return "break"
    return "working"


# ---------- 変更 ----------
def _at_need_time(value, label):
    if not isinstance(value, str) or not _AT_TIME.match(value):
        raise ValueError(f"{label}は HH:MM で入れてください")
    return value if len(value) == 5 else "0" + value


def _at_need_date(value, label="日付"):
    if not isinstance(value, str) or not _AT_DATE.match(value):
        raise ValueError(f"{label}は YYYY-MM-DD で入れてください")
    dt.date.fromisoformat(value)
    return value


def _at_note(value, limit=200):
    value = (value or "").strip() if isinstance(value, str) else ""
    if len(value) > limit:
        raise ValueError(f"メモは{limit}文字までにしてください")
    return value


def _at_default_place(date):
    """出社日（profile の office_days）なら出社、それ以外は在宅。"""
    try:
        days = [str(x).lower()[:3] for x in (load_profile().get("office_days") or [])]
    except Exception:
        days = []
    return "office" if ("mon", "tue", "wed", "thu", "fri", "sat", "sun")[dt.date.fromisoformat(date).weekday()] in days else "home"


def _at_clear_presence(state):
    state["presence"] = {"status": "auto", "note": state["presence"].get("note", ""), "date": ""}


def _attendance_change(state, req):
    action = req.get("action")
    today, now = _at_now()
    date = _at_need_date(req.get("date") or today)
    at = _at_need_time(req["time"], "時刻") if req.get("time") else now
    days = state["days"]
    if action == "in":
        day = days.setdefault(date, {})
        if day.get("in") and not day.get("out"):
            raise ValueError("もう出勤しています")
        if day.get("out"):
            # 退勤のあとにもう一度出勤したら、退勤から今までを休憩にして続ける。
            day.setdefault("breaks", []).append({"start": day.pop("out"), "end": at})
        else:
            day["in"] = at
        day.setdefault("place", req.get("place") if req.get("place") in _AT_PLACES else _at_default_place(date))
        _at_clear_presence(state)
    elif action == "out":
        day = days.get(date) or {}
        if not day.get("in"):
            raise ValueError("出勤の記録がありません")
        if day.get("out"):
            raise ValueError("もう退勤しています")
        for b in day.get("breaks") or []:
            if not b.get("end"):
                b["end"] = at
        day["out"] = at
        _at_clear_presence(state)
    elif action in ("break", "back"):
        day = days.get(date) or {}
        if not day.get("in") or day.get("out"):
            raise ValueError("勤務中ではありません")
        breaks = day.setdefault("breaks", [])
        open_break = next((b for b in breaks if not b.get("end")), None)
        if action == "break":
            if open_break:
                raise ValueError("もう休憩中です")
            breaks.append({"start": at})
        else:
            if not open_break:
                raise ValueError("休憩中ではありません")
            open_break["end"] = at
        _at_clear_presence(state)
    elif action == "status":
        status = req.get("status")
        if status not in _AT_STATUSES:
            raise ValueError("状態は " + "・".join(_AT_STATUSES) + " のどれかです")
        state["presence"] = {"status": status, "date": today if status != "auto" else "",
                             "note": _at_note(req["note"], 80) if "note" in req else state["presence"].get("note", "")}
    elif action == "note":
        state["presence"]["note"] = _at_note(req.get("note"), 80)
    elif action == "place":
        place = req.get("place")
        if place not in _AT_PLACES:
            raise ValueError("場所は " + "・".join(_AT_PLACES) + " のどれかです")
        day = days.setdefault(date, {})
        day["place"] = place
        day["placeNote"] = _at_note(req.get("placeNote"), 80)
    elif action == "day":
        # 1日分を直す（打刻の忘れ・間違い）。in が空なら、その日の記録を消す（場所とメモは残す）。
        day = days.setdefault(date, {})
        start, end = req.get("in") or "", req.get("out") or ""
        if start:
            day["in"] = _at_need_time(start, "出勤")
        else:
            day.pop("in", None)
        if end:
            if not start:
                raise ValueError("退勤だけは記録できません")
            day["out"] = _at_need_time(end, "退勤")
        else:
            day.pop("out", None)
        breaks = []
        for b in req.get("breaks") or []:
            if not b.get("start"):
                continue
            item = {"start": _at_need_time(b["start"], "休憩の始まり")}
            if b.get("end"):
                item["end"] = _at_need_time(b["end"], "休憩の終わり")
            breaks.append(item)
        if breaks:
            day["breaks"] = breaks
        else:
            day.pop("breaks", None)
        if req.get("place") in _AT_PLACES:
            day["place"] = req["place"]
        elif req.get("place") == "":
            day.pop("place", None)
        if "note" in req:
            day["note"] = _at_note(req.get("note"))
        for key in ("note", "placeNote"):
            if not day.get(key):
                day.pop(key, None)
        if not day:
            days.pop(date, None)
    elif action == "leave-add":
        kind = req.get("kind")
        if kind not in _AT_KINDS:
            raise ValueError("休暇の種類は " + "・".join(_AT_KINDS) + " のどれかです")
        start = _at_need_date(req.get("from"), "開始日")
        end = _at_need_date(req.get("to") or start, "終了日") if kind in ("paid", "special", "comp") else start
        if end < start:
            raise ValueError("終了日は開始日より後にしてください")
        if (dt.date.fromisoformat(end) - dt.date.fromisoformat(start)).days > 60:
            raise ValueError("1回の休暇は60日までにしてください")
        leave = {"id": uuid.uuid4().hex[:10], "kind": kind, "from": start, "to": end,
                 "reason": _at_note(req.get("reason")), "status": req.get("status") or "draft",
                 "createdAt": today, "updatedAt": today}
        if leave["status"] not in _AT_LEAVE_STATUSES:
            raise ValueError("申請の状態は " + "・".join(_AT_LEAVE_STATUSES) + " のどれかです")
        if kind == "hourly":
            hours = req.get("hours")
            if not isinstance(hours, (int, float)) or not 0 < hours < (state["settings"].get("dayHours") or 8):
                raise ValueError("時間休の時間は1日の勤務時間より短くしてください")
            leave["hours"] = hours
        if kind != "special" and attendance_leave_days({**leave, "kind": "paid"}) <= 0:
            raise ValueError("期間に営業日がありません" if start != end else "その日は営業日ではありません")
        state["leaves"].append(leave)
        return leave
    elif action in ("leave-set", "leave-delete"):
        leave = next((x for x in state["leaves"] if x["id"] == req.get("id")), None)
        if not leave:
            raise ValueError("その休暇の申請が見つかりません")
        if action == "leave-delete":
            state["leaves"].remove(leave)
        else:
            if req.get("status") not in _AT_LEAVE_STATUSES:
                raise ValueError("申請の状態は " + "・".join(_AT_LEAVE_STATUSES) + " のどれかです")
            leave["status"] = req["status"]
            leave["updatedAt"] = today
            if "reason" in req:
                leave["reason"] = _at_note(req.get("reason"))
    elif action == "grant-add":
        days_value = req.get("days")
        if not isinstance(days_value, (int, float)) or not 0 < days_value <= 40:
            raise ValueError("付与日数は 0 より大きく 40 以下にしてください")
        state["grants"].append({"id": uuid.uuid4().hex[:10], "date": _at_need_date(req.get("grantDate"), "付与日"), "days": days_value})
    elif action == "grant-delete":
        state["grants"] = [g for g in state["grants"] if g["id"] != req.get("id")]
    elif action == "settings":
        hours = req.get("dayHours", state["settings"]["dayHours"])
        if not isinstance(hours, (int, float)) or not 1 <= hours <= 12:
            raise ValueError("1日の勤務時間は1〜12時間にしてください")
        state["settings"]["dayHours"] = hours
        if "approver" in req:
            state["settings"]["approver"] = _at_note(req.get("approver"), 40)
    else:
        raise ValueError("できない操作です: " + str(action))
    return None


def attendance_save(req):
    if not isinstance(req, dict):
        raise ValueError("JSON のオブジェクトで渡してください")
    with _attendance_lock():
        state = attendance_get()
        made = _attendance_change(state, req)
        state["revision"] += 1
        _at_write(state)
    labels = {"in": "出勤", "out": "退勤", "break": "休憩", "back": "休憩から戻る", "leave-add": "休暇を申請",
              "leave-set": "休暇の申請を更新", "day": "勤怠を修正"}
    if req.get("action") in labels:
        backup("勤怠: " + labels[req["action"]])
    return {**state, "made": made} if made else state


# ---------- AI 向け（summary・コマンド） ----------
def _at_hm(minutes):
    return f"{minutes // 60}:{minutes % 60:02d}"


def attendance_summary_lines(day_iso=None):
    path = _at_path()
    if not path.exists():
        return []
    try:
        state = attendance_get()
    except ValueError as ex:
        return [f"勤怠: {ex}"]
    today, now = _at_now()
    day = state["days"].get(today) or {}
    status = attendance_status(state, today, now)
    parts = [_AT_STATUS_LABEL.get(status, status)]
    if day.get("place"):
        parts.insert(0, _AT_PLACE_LABEL[day["place"]] + (f"（{day['placeNote']}）" if day.get("placeNote") else ""))
    if day.get("in"):
        worked, _ = attendance_worked(day, now)
        parts.append(f"{day['in']}〜{day.get('out') or ''} 実働 {_at_hm(worked)}")
    lines = ["勤怠: 今日 " + "・".join(parts)]
    bal = attendance_balance(state, today)
    if state["grants"]:
        text = f"有給の残り {bal['left']:g}日"
        if bal["expiring"] and bal["expiring"]["date"] <= (dt.date.today() + dt.timedelta(days=90)).isoformat():
            text += f"（{bal['expiring']['date']} に {bal['expiring']['days']:g}日失効）"
        if bal["year"] and bal["year"]["used"] < 5:
            text += f"・年5日の取得まで あと{5 - bal['year']['used']:g}日"
        lines.append("勤怠: " + text)
    horizon = (dt.date.today() + dt.timedelta(days=21)).isoformat()
    for leave in sorted(state["leaves"], key=lambda x: x["from"]):
        if leave["status"] in ("draft", "requested", "approved") and today <= (leave.get("to") or leave["from"]) and leave["from"] <= horizon:
            when = leave["from"] + (f"〜{leave['to']}" if leave.get("to") and leave["to"] != leave["from"] else "")
            mark = {"draft": "下書き", "requested": "申請中", "approved": "承認済み"}[leave["status"]]
            lines.append(f"勤怠: 休暇 {when} {_AT_KINDS[leave['kind']][0]}（{mark}）")
    return lines


def _attendance_month(state, month):
    _, now = _at_now()
    today = dt.date.today().isoformat()
    hours = state["settings"].get("dayHours") or 8
    rows, total, over = [], 0, 0
    for date in sorted(d for d in state["days"] if d.startswith(month)):
        day = state["days"][date]
        worked, rest = attendance_worked(day, now if date == today else None)
        total += worked
        over += max(0, worked - hours * 60)
        rows.append({"date": date, **day, "worked": _at_hm(worked), "break": _at_hm(rest)})
    return {"month": month, "days": rows, "workDays": sum(1 for r in rows if r.get("in")),
            "worked": _at_hm(total), "overtime": _at_hm(over)}


def attendance_cli(argv):
    import argparse
    parser = argparse.ArgumentParser(prog="tasks.py attendance", description="勤怠（出勤・退勤・在席・場所・休暇）")
    sub = parser.add_subparsers(dest="op")
    sub.add_parser("show", help="今日の状態・有給の残り・これからの休暇（JSON）")
    for name, text in (("in", "出勤"), ("out", "退勤"), ("break", "休憩に入る"), ("back", "休憩から戻る")):
        p = sub.add_parser(name, help=text)
        p.add_argument("time", nargs="?", help="HH:MM（省くと今）")
        p.add_argument("--date")
        if name == "in":
            p.add_argument("--place", choices=_AT_PLACES)
    p = sub.add_parser("status", help="在席の状態（auto で自動に戻す）")
    p.add_argument("status", choices=_AT_STATUSES)
    p.add_argument("--note")
    p = sub.add_parser("place", help="今いる場所")
    p.add_argument("place", choices=_AT_PLACES)
    p.add_argument("--note", default="")
    p.add_argument("--date")
    p = sub.add_parser("month", help="月の勤怠（JSON）")
    p.add_argument("month", nargs="?", default=dt.date.today().strftime("%Y-%m"))
    p = sub.add_parser("leave", help="休暇の申請（add・set・list）")
    p.add_argument("leave_op", choices=("add", "set", "list"))
    p.add_argument("args", nargs="*", help="add: 種類 開始日 [終了日] / set: ID 状態")
    p.add_argument("--hours", type=float)
    p.add_argument("--reason", default="")
    p = sub.add_parser("grant", help="有給の付与を記録する")
    p.add_argument("grant_date")
    p.add_argument("days", type=float)
    p = sub.add_parser("apply", help="標準入力の JSON（画面と同じ {action, …}）で更新する")
    args = parser.parse_args(argv[2:])
    op = args.op or "show"
    try:
        if op == "show":
            state = attendance_get()
            today, now = _at_now()
            day = state["days"].get(today) or {}
            worked, rest = attendance_worked(day, now)
            result = {"today": {"date": today, **day, "worked": _at_hm(worked), "break": _at_hm(rest),
                                "status": attendance_status(state, today, now), "note": state["presence"].get("note", "")},
                      "balance": attendance_balance(state, today),
                      "leaves": [x for x in state["leaves"] if (x.get("to") or x["from"]) >= today],
                      "settings": state["settings"]}
        elif op == "month":
            result = _attendance_month(attendance_get(), args.month)
        elif op == "apply":
            result = attendance_save(json.load(sys.stdin))
        elif op == "leave" and args.leave_op == "list":
            result = attendance_get()["leaves"]
        elif op == "leave":
            if args.leave_op == "add":
                if len(args.args) < 2:
                    raise ValueError("leave add <種類> <開始日> [終了日]")
                req = {"action": "leave-add", "kind": args.args[0], "from": args.args[1],
                       "to": args.args[2] if len(args.args) > 2 else None, "reason": args.reason}
                if args.hours is not None:
                    req["hours"] = args.hours
            else:
                if len(args.args) != 2:
                    raise ValueError("leave set <ID> <状態>")
                req = {"action": "leave-set", "id": args.args[0], "status": args.args[1]}
            result = attendance_save(req).get("made") or "OK"
        elif op == "grant":
            result = attendance_save({"action": "grant-add", "grantDate": args.grant_date, "days": args.days})["grants"]
        else:
            req = {"action": op}
            for key in ("time", "date", "status", "place"):
                if getattr(args, key, None):
                    req[key] = getattr(args, key)
            if op == "status" and args.note is not None:
                req["note"] = args.note
            if op == "place":
                req["placeNote"] = args.note
            state = attendance_save(req)
            result = attendance_summary_lines()
        print(json.dumps(result, ensure_ascii=False, indent=2))
    except (OSError, ValueError) as error:
        print(str(error), file=sys.stderr)
        return 1
    return 0


def _attendance_check(errors, warnings):
    path = _at_path()
    if not path.exists():
        return
    try:
        state = attendance_get()
    except ValueError as ex:
        errors.append(str(ex))
        return
    today = dt.date.today().isoformat()
    for date, day in state["days"].items():
        if date < today and day.get("in") and not day.get("out"):
            warnings.append(f"勤怠: {date} の退勤が記録されていません（画面の「月の勤怠」で直せます）")
    for leave in state["leaves"]:
        if leave["status"] == "draft" and leave["from"] < today:
            warnings.append(f"勤怠: {leave['from']} の休暇が下書きのまま過ぎています")


def _attendance_view(state):
    """画面向け: 記録に、有給の残りと休暇ごとの日数を添える（計算は画面とコマンドで同じものを使う）。"""
    hours = state["settings"].get("dayHours") or 8
    return {**state, "balance": attendance_balance(state),
            "leaveDays": {x["id"]: attendance_leave_days(x, hours) for x in state["leaves"]}}


def attendance_api_get(query=None):
    return _attendance_view(attendance_get())


def attendance_api_save(req):
    return _attendance_view(attendance_save(req))


pack_register("attendance", get={"/api/attendance": attendance_api_get},
              post={"/api/attendance": attendance_api_save}, cli={"attendance": attendance_cli},
              summary=[attendance_summary_lines], check=[_attendance_check])
