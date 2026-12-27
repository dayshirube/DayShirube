# tasks.py の一部: 計画の通知（Windows・macOS・Linux の OS 通知で知らせる）。
#
# 単独では動かない。tasks.py が番号の順に、tasks.py と同じ名前空間に読み込む（どのファイルの関数・定数も、ほかのファイルからそのまま使える）。
# serve が裏で30秒ごとに plan_notify_tick() を呼ぶ。profile の preferences.notify_os: true（前の名前の notify_windows: true も同じ）のときだけ動く。
from __future__ import annotations

import functools
import json
from types import SimpleNamespace
from urllib.parse import urlencode

NOTIFY_STATE = GEN / "notify_state.json"   # 今日送った通知・「今日は止める」（生成物。Git に入れない）
NOTIFY_LATE_MIN = 10                        # 予定の時刻からこの分数を過ぎたら、もう送らない（serve を後から起こしたときに、まとめて鳴らさない）
NOTIFY_URL = "http://localhost:8765/#/today"


def _notify_state(today: str) -> dict:
    try:
        s = json.loads(NOTIFY_STATE.read_text(encoding="utf-8"))
    except Exception:
        s = {}
    if s.get("date") != today:
        s = {"date": today, "sent": [], "mute": False}
    return s


def _notify_save(s: dict) -> None:
    GEN.mkdir(parents=True, exist_ok=True)
    NOTIFY_STATE.write_text(json.dumps(s, ensure_ascii=False), encoding="utf-8")


def _notifier(pref: dict | None = None):
    """この PC で使える OS 通知を選び、設定した音を渡す。"""
    import osnotify
    name, mod = osnotify.backend()
    if not mod:
        return None, None
    # 音（preferences.notify_sound。書いていなければ鳴らす）を、どの通知にも同じく付ける
    if pref is None:
        pref = load_profile().get("preferences") or {}
    sound = pref.get("notify_sound", True) is not False
    options = {"sound": sound}
    if name == "mac":
        options["sound_name"] = mod.resolve_sound(pref.get("notify_sound_name"))
    elif name == "windows" and "notify_sound_windows" in pref:
        options["sound_name"] = pref["notify_sound_windows"]
    return name, SimpleNamespace(show=functools.partial(mod.show, **options), opens_url=getattr(mod, "opens_url", lambda: True))


def _notify_on(pref: dict) -> bool:
    return bool(pref.get("notify_os") or pref.get("notify_windows"))   # notify_windows は前の名前（そのまま効く）


def notify_status() -> dict:
    """画面用: OS の通知が使えるか（どの OS か）・オンか・今日は止めているか"""
    p = (load_profile().get("preferences") or {})
    s = _notify_state(dt.date.today().isoformat())
    name, mod = _notifier()
    return {"available": bool(mod), "os": name, "opens": name == "windows" or bool(mod and mod.opens_url()),
            "enabled": _notify_on(p), "muted": bool(s.get("mute")), "sent": len(s.get("sent") or [])}


def _overdue_count(today: dt.date) -> int:
    """Open tasks past a promised due date (targets are not counted; tools/overdue.py)."""
    return sum(1 for _, t in iter_tasks(load_projects())
               if t.get("due_type") != "target" and to_date(t.get("due")) and to_date(t.get("due")) < today)


def _task_notifications(today: dt.date) -> list[tuple]:
    import notification_history as history
    profile = load_profile()
    hol = holidays(profile)
    cutoff = today - dt.timedelta(seconds=history.HISTORY_SECONDS)
    one_day = dt.timedelta(days=1)
    next_workday = today + one_day
    while not is_workday(next_workday, hol):
        next_workday += one_day
    items = []
    for _, task in iter_tasks(load_projects()):
        task_id, title = task["id"], task["title"]
        due = to_date(task.get("due"))
        if due and cutoff <= due <= next_workday:
            # 次の営業日までの期限を知らせる。休日に起動しても、期限前なら同じ予告を拾う。
            if due > today:
                kind = "due-soon"
            elif due < today and task.get("due_type") == "target":
                continue   # a self-set aim passed: the triage band shows it, no alert
            else:
                kind = "due" if due == today else "overdue"
            items.append((history.event_id(kind, task_id, due.isoformat()), kind, title, task_id))
        waiting = waiting_info(task, today, hol, profile)
        if not waiting or not waiting["nudge"]:
            continue
        base = waiting["nudged"] or waiting["since"]
        # 履歴から消えた催促候補をもう一度作らないよう、しきい値を超えた時期も見る。
        if base <= cutoff and waiting_info(task, cutoff, hol, profile)["nudge"]:
            continue
        items.append((history.event_id("followup", task_id, base.isoformat()), "followup", title, task_id))
    return items


def _chat_approval_notifications() -> list[tuple]:
    import notification_history as history
    with _CHAT_LOCK:
        items = []
        for jid, job in CHAT_JOBS.items():
            if job["done"] or not job.get("session") or not job.get("approvals"):
                continue
            if rid := job["approvals"].latest_waiting():
                items.append((history.event_id("chat-approval", jid, rid), "chat-approval",
                              _chat_notification_title(job), job["session"]))
        return items


def notify_history_status(req: dict | None = None) -> dict:
    import notification_history as history
    today = dt.date.today()
    items = []
    read_ids = []
    read_through = None
    read_sessions = []
    if req is None:
        items = _task_notifications(today)
    elif req.get("action") == "read":
        read_ids = req.get("ids")
        if not isinstance(read_ids, list) or len(read_ids) > history.HISTORY_LIMIT or not all(isinstance(x, str) and len(x) <= 1400 for x in read_ids):
            raise ValueError("通知の指定が不正です")
    elif req.get("action") == "read-chat":
        read_sessions = req.get("sessions")
        if (not isinstance(read_sessions, list) or len(read_sessions) > history.HISTORY_LIMIT
                or not all(isinstance(x, str) and 0 < len(x) <= 200 for x in read_sessions)):
            raise ValueError("通知の指定が不正です")
    elif req.get("action") == "read-all":
        read_through = req.get("through")
        if type(read_through) is not int or not 0 <= read_through < 2**53:
            raise ValueError("通知の指定が不正です")
    elif req.get("action") == "meeting":
        start, title = req.get("start"), req.get("title")
        if req.get("day") != today.isoformat() or not isinstance(start, str) or not re.fullmatch(r"(?:[01]\d|2[0-3]):[0-5]\d", start):
            raise ValueError("会議の時刻が不正です")
        if not isinstance(title, str) or not title.strip() or len(title) > 200:
            raise ValueError("会議の名前が不正です")
        items.append(history.meeting(today.isoformat(), start, title))
    else:
        raise ValueError("通知の操作が不明です")
    return history.status(GEN, items, read_ids, read_through,
                          approvals=_chat_approval_notifications(), read_sessions=read_sessions)


def phone_waiting_status(req: dict | None = None) -> dict:
    """Waiting on you, for the phone's Today (tools/phone_waiting.py). Titles only, never the text of a chat."""
    import notification_history as history
    import phone_waiting
    sessions = []
    if req is not None:
        sessions = req.get("sessions")
        if (req.get("action") != "read" or not isinstance(sessions, list) or len(sessions) > phone_waiting.MAX_ITEMS
                or not all(isinstance(x, str) and 0 < len(x) <= 200 for x in sessions)):
            raise ValueError("通知の指定が不正です")
    rows = history.status(GEN, approvals=_chat_approval_notifications(), read_sessions=sessions)["items"]
    result = {"items": phone_waiting.items(rows, {r["session"] for r in chat_running() if r["session"]})}
    # Only the time of an actual recent reminder, never a meeting title or the PC notification list.
    now = dt.datetime.now()
    for row in rows:
        if (row["kind"] == "meeting" and not row["seen"] and row["link"] == now.date().isoformat()
                and 0 <= now.timestamp() - row["created"] < 60):
            start = row["title"][:5]
            if re.fullmatch(r"(?:[01]\d|2[0-3]):[0-5]\d", start) and start >= now.strftime("%H:%M"):
                result["meeting_start"] = start
                break
    return result


def notify_chat_url(session: str | None) -> str:
    url = "http://localhost:8765/#/chat"
    return url + "?" + urlencode({"session": session}) if session else url


def _chat_notification_title(job: dict) -> str:
    return str(job.get("title") or "").strip().partition("\n")[0][:120]


def notify_chat_completed(jid: str, job: dict) -> None:
    import notification_history as history
    import phone_waiting
    session = job.get("session")
    done = next((e for e in reversed(job["events"]) if e.get("k") == "done"), {})
    if done.get("ok") is False:
        if not job.get("stopped"):
            history.record(GEN, [(history.event_id("chat-failed", jid), "chat-failed",
                                  _chat_notification_title(job), session or "")])
            phone_waiting.finished(ROOT, job, False)
        return
    if not session or not done.get("ok"):
        return
    title = (job.get("title") or "")[:120]
    history.record(GEN, [(history.event_id("chat", jid), "chat", title, session)])
    if not job.get("stopped"):
        phone_waiting.finished(ROOT, job, True)
    pref = load_profile().get("preferences") or {}
    import notify_presence
    import server_text
    if pref.get("notify_chat") is True and not job.get("stopped") and not notify_presence.screen_active():   # in front: the in-app toast is enough
        _, notifier = _notifier(pref)
        if notifier:
            notifier.show(server_text.say(load_ui()["language"], "チャットの返答が届きました"), title, url=notify_chat_url(session), tag=f"bridge-chat-{jid}")


def notify_test() -> dict:
    """試しに1つ出す（`tasks.py notify test`）。設定がオフでも出す"""
    import server_text
    language = load_ui()["language"]
    name, mod = _notifier()
    test_options = {"wait": True} if name == "mac" else {}
    ok = bool(mod and mod.show(server_text.say(language, "DayShirube のテスト通知"), server_text.say(language, "表示と通知音を確認できます"),
                               url=NOTIFY_URL, tag="bridge-test", **test_options))
    return {**notify_status(), "shown": ok}


def notify_mute(mute: bool) -> dict:
    s = _notify_state(dt.date.today().isoformat())
    s["mute"] = bool(mute)
    _notify_save(s)
    return notify_status()


def _short(t: str | None, n: int = 60) -> str:
    t = re.sub(r"`|\*\*", "", t or "").strip()
    return t if len(t) <= n else t[: n - 1] + "…"


def plan_events(day: dt.date) -> list[dict]:
    """その日の通知の候補: {at（分）, key, title, body}。時刻が同じものは、あとで1つにまとめる"""
    import server_text
    language = load_ui()["language"]
    say = functools.partial(server_text.say, language)
    profile = load_profile()
    pref = profile.get("preferences") or {}
    lead = int(pref.get("notify_minutes", 5))
    f = DATA / "daily" / f"{day.isoformat()}.md"
    if not f.exists() and not is_workday(day, holidays(profile)):   # 休みの日は、時間割を作った日だけ知らせる
        return []
    plan = parse_daily(f) if f.exists() else None
    head = "\n".join(f.read_text(encoding="utf-8").splitlines()[:4]) if f.exists() else ""
    blocks = [b for b in (plan or {}).get("blocks", []) if not re.search(r"不参加", b["title"])]
    wh = profile.get("work_hours") or {"start": "09:00"}
    meetings = bool(pref.get("notify_meetings"))   # 会議は Outlook・Teams も知らせるので、既定では知らせない
    first = [hm(b["start"]) for b in blocks if "🗓" not in b["title"] and "昼休み" not in b["title"]]
    first = [x for x in first if x >= hm(wh["start"])]   # 勤務の始まりより前の枠（睡眠など）では、朝の通知を出さない
    work_start = min(first) if first else hm(wh["start"]) + 10   # 朝の通知は、最初の作業の枠の始まりと一緒に
    ev = []
    # 朝: 朝の確認が済んでいなければ、今日のゴール（計画が無ければ、作るように）
    if "朝の確認: 済" not in head:
        goals = (plan or {}).get("goals") or []
        draft = "自動下書き・仮" in (plan or {}).get("meta", "")   # rule draft (parts/31_plan_draft.py)
        title = say("今日の計画がまだありません") if not plan else say("ルールで作った今日の下書きがあります") if draft else say("今日の計画")
        if plan and work_start < 12 * 60:
            title = say("おはようございます。{title}", title=title)
        body = " ／ ".join(_short(g, 40) for g in goals[:3]) if goals else say("DayShirube の今日の画面から「朝の確認」（/morning）を頼めます")
        if draft:
            body += "\n" + say("今日の画面で「このままでよい」か「AI と直す」を選べます")
        over = _overdue_count(day)
        if over:
            body += "\n" + say("期限超過 {n}件。今日の画面の「振り分ける」で日付を決め直せます", n=over)
        ev.append({"at": work_start, "key": "morning", "prio": -1, "title": title, "body": body})
    lunch_end = None
    for b in blocks:
        s_, e_ = hm(b["start"]), hm(b["end"])
        if "昼休み" in b["title"]:
            lunch_end = e_
            continue
        mtg = "🗓" in b["title"]
        if mtg and not meetings:
            continue
        sub = " · ".join(x for x in [b.get("task"), _short(b.get("action"), 70)] if x)
        title = f"{b['start']} {server_text.plan_title(language, _short(b['title'], 40))}"
        ev.append({"at": s_ - (lead if mtg else 0), "key": f"start|{b['start']}|{b['title']}",
                   "title": say("{n}分後 {title}", n=lead, title=title) if mtg and lead else title, "body": sub, "prio": 0,
                   "meeting": (f"{s_ // 60:02}:{s_ % 60:02}", b["title"][:200]) if mtg else None})
        if "🎯" in b["title"] and b.get("task"):   # 集中作業の終わり: 予定どおりか
            ev.append({"at": e_, "key": f"end|{b['end']}|{b['task']}", "title": say("{task} は予定どおり？", task=b["task"]),
                       "body": say("ずれたら今日の画面で「進んだ／ずれた」を。組み直しは Claude に頼めます"), "prio": 1})
    # 昼の見直し: 午後に残っている作業と、負荷
    at = lunch_end or 13 * 60
    if blocks and hm(wh["start"]) < at:   # 午後から始める人（夜に作業するワークスペースなど）には出さない
        rest = [b for b in blocks if "🎯" in b["title"] and hm(b["start"]) >= at and b.get("task")]
        c = capacity(day, now=True)
        bad = [r for r in c["rows"] if r["level"] != "ok"][:1]
        load = (say("{mark} {date}まで 見積 {need}h ／ 空き {free}h", mark=say(CAP_MARK[bad[0]["level"]]), date=server_text.short_date(language, bad[0]["due"]),
                    need=bad[0]["need_h"], free=bad[0]["free_h"]) if bad else say("負荷は収まっています"))
        if c.get("external", {}).get("pending"):
            load = say("外部予定は未確認です")
        ids = server_text.joined(language, dict.fromkeys(x for b in rest for x in re.split(r"\s*/\s*", b["task"])))
        ev.append({"at": at, "key": "midday", "title": say("午後の見直し"), "prio": 2,
                   "body": (say("午後の作業: {ids}", ids=ids) + "\n" if rest else "") + load})
    # 終業前: 棚卸がまだなら、棚卸と翌営業日の計画づくりを促す（勤務日だけ。済んだら出さない）
    hol = holidays(profile)
    at = review_notify_at(pref)
    if at is None and wh.get("end"):
        at = hm(wh["end"]) - review_notify_minutes(pref)
    if pref.get("notify_review", True) is not False and at is not None and is_workday(day, hol) and not (plan or {}).get("review"):
        nxt = day + dt.timedelta(days=1)
        while not is_workday(nxt, hol):
            nxt += dt.timedelta(days=1)
        ev.append({"at": at, "key": "review", "prio": -1,
                   "title": say("棚卸しますか？") if review_notify_at(pref) is not None else say("まもなく終業です。棚卸しますか？"),
                   "body": say("今日をふりかえって、{date}の計画を作ります。「今日」から棚卸を始めましょう。", date=server_text.date_with_weekday(language, nxt))})
    return ev


REVIEW_AT = re.compile(r"(?:1[2-9]|2[0-3]):[0-5]\d")   # 時刻で指定するときは、その日のうち（12:00〜23:59）


def review_notify_at(pref: dict) -> int | None:
    """棚卸を時刻で知らせるとき（preferences.review_notify_at: "22:00" など）の分。空なら None（終業の何分前で知らせる）"""
    v = str(pref.get("review_notify_at") or "").strip()
    return hm(v) if REVIEW_AT.fullmatch(v) else None


def review_notify_minutes(pref: dict) -> int:
    """終業の何分前に棚卸を知らせるか（preferences.review_notify_minutes。既定は10分前）"""
    try:
        n = int(pref.get("review_notify_minutes", 10))
    except (TypeError, ValueError):
        return 10
    return n if 1 <= n <= 120 else 10


def plan_notify_tick(now: dt.datetime | None = None, send=None) -> list[dict]:
    """今送るべき通知を送る（同じ時刻のものは1つにまとめる）。送ったものを返す。send は試験用の差し替え"""
    now = now or dt.datetime.now()
    pref = load_profile().get("preferences") or {}
    if not _notify_on(pref):
        return []
    today = now.date().isoformat()
    s = _notify_state(today)
    if s.get("mute"):
        return []
    cur = now.hour * 60 + now.minute
    due = [e for e in plan_events(now.date()) if e["at"] <= cur <= e["at"] + NOTIFY_LATE_MIN and e["key"] not in s["sent"]]
    if not due:
        return []
    out = []
    for at in sorted({e["at"] for e in due}):
        grp = sorted([e for e in due if e["at"] == at], key=lambda e: e.get("prio", 0))
        main = grp[0]
        body = "\n".join(x for x in [main["body"], *[f"{e['title']} {e['body']}".strip() for e in grp[1:]]] if x)
        if send is None:
            mod = _notifier()[1]
            if not mod:   # 出せない PC では、送った記録も付けない
                return out
            mod.show(main["title"], body, url=NOTIFY_URL, tag=f"bridge-{at}")
        else:
            send(main["title"], body)
        s["sent"] += [e["key"] for e in grp]
        out.append({"title": main["title"], "body": body})
    _notify_save(s)
    if meetings := [e["meeting"] for e in due if e.get("meeting")]:
        import notification_history as history
        history.record(GEN, [history.meeting(today, start, title) for start, title in meetings])
    return out


def plan_notify_loop() -> None:
    """serve の裏で動かす。止まらないように、失敗は stderr に出して続ける"""
    import time
    import threading
    import ai_allowance_watch
    import claude_billing
    import notification_history as history
    from secrets_vault import agent_env

    watch = ai_allowance_watch.Watch(ROOT, GEN, load_profile, lambda: _json_load(CLAUDE_LIMITS, {}) or {},
                                     limits_refresh)
    threading.Thread(target=watch.run, name="ai-allowance", daemon=True).start()
    login_check = 0
    while True:
        # The first round runs at startup: tell about a lost sign-in before the first message. The wall clock also
        # makes it run right after the PC wakes up.
        if not 0 <= time.time() - login_check < 300:
            login_check = time.time()
            try:
                claude_billing.check_login(CLAUDE_LIMITS, GEN, _claude_bin(), agent_env())
            except Exception as ex:
                sys.stderr.write(f"Claude sign-in check failed: {type(ex).__name__}\n")
        try:
            plan_notify_tick()
        except Exception as ex:
            sys.stderr.write(f"通知 失敗: {ex}\n")
        try:
            if items := _task_notifications(dt.date.today()):
                history.record(GEN, items)
        except Exception as ex:
            sys.stderr.write(f"タスク通知の記録に失敗しました: {ex}\n")
        time.sleep(30)
