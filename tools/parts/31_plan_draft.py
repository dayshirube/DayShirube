# tasks.py part: rule-based draft of the timetable (tools/plan_draft.py does the layout).
#
# Not runnable alone. tasks.py loads the parts in number order into one namespace (docs/code-structure.md).
# `tasks.py plan draft [date] [--dry]` makes a draft by hand. While serve runs, plan_draft_loop checks every minute:
#   - evening: on a workday, preferences.plan_draft_after_review_min after the review reminder,
#     the next workday gets a draft if it has no plan yet;
#   - morning: from an hour before work starts, a workday without a plan gets a draft for the rest of the day.
# Confirmed plans, AI tentative plans (仮) and drafts edited on the screen are never overwritten.
from __future__ import annotations

import json
import availability

PLAN_DRAFT_STATE = GEN / "plan_draft_state.json"   # days already drafted automatically (generated, not in Git)
PLAN_DRAFT_MORNING_LEAD = 60                         # minutes before work starts
PLAN_DRAFT_LATEST = 23 * 60 + 50                     # the evening draft is made no later than this


def _plan_draft_pref(profile: dict) -> dict:
    return profile.get("preferences") or {}


def plan_draft_enabled(profile: dict | None = None) -> bool:
    return _plan_draft_pref(profile or load_profile()).get("plan_draft", True) is not False


def _next_workday(day: dt.date, hol: set) -> dt.date:
    nxt = day + dt.timedelta(days=1)
    while not is_workday(nxt, hol):
        nxt += dt.timedelta(days=1)
    return nxt


def _daily_text(day: dt.date) -> str | None:
    f = DATA / "daily" / f"{day.isoformat()}.md"
    return f.read_text(encoding="utf-8") if f.exists() else None


def _carry_ids(day: dt.date, done: set[str], *, idx=None, balances=None) -> list[str]:
    """Tasks in 🎯 blocks of the latest earlier plan (within a week) that are still open."""
    import midday
    import plan_draft
    for back in range(1, 8):
        f = DATA / "daily" / f"{(day - dt.timedelta(days=back)).isoformat()}.md"
        if not f.exists():
            continue
        daily = parse_daily(f)
        sent = midday.sent_ids(daily["changes"])   # moved here by a midday re-plan
        ids = sent + [i for b in daily["blocks"] if "🎯" in b["title"] for i in plan_draft.task_ids(b.get("task"))]
        if balances is not None and idx is not None:
            # A planned slot is not evidence of completion. Prefer the unscheduled
            # remainder, or the last confirmed minutes if the task is still open.
            balances.update(midday.balances(daily["changes"], idx, same_day=True))
            balances.update(midday.balances(daily["changes"], idx))
        if sent:   # the order no longer follows the plan, so the nearest due date leads
            idx = idx if idx is not None else task_index(load_projects())
            ids.sort(key=lambda i: to_date(idx.get(i, {}).get("due")) or dt.date.max)
        return [i for i in dict.fromkeys(ids) if i not in done]
    return []


def plan_busy(profile: dict, day: dt.date, *, calendar=None, skipped=(), personal=None) -> tuple[list, list]:
    """(meetings [(start, end, title)], busy ranges) from fixed meetings (with the buffer) and personal events."""
    import personal_schedule
    buffer = int(_plan_draft_pref(profile).get("buffer_minutes", 0) or 0)
    meetings, busy = [], []
    for m in meetings_for(profile, day):
        s_, e_ = (hm(x) for x in m["time"].split("-"))
        if any(hm(b["start"]) == s_ and re.split(r"[（(]", m["title"])[0] in b["title"] for b in skipped):
            continue
        meetings.append((s_, e_, str(m.get("title") or "会議")))
        busy.append((max(0, s_ - buffer), min(24 * 60, e_ + buffer)))
    try:
        mine = (personal_schedule.load(DATA) if personal is None else personal).get(day.isoformat()) or []
    except Exception:
        mine = []
    busy += [(hm(x["start"]), hm(x["end"]) if x["end"] != "24:00" else 24 * 60) for x in mine if x.get("start") and x.get("end")]
    if calendar is None:
        calendar = availability.snapshot(GEN)
    busy.extend(tuple(span) for span in calendar.get("days", {}).get(str(day), []))
    return meetings, busy


def plan_spans(profile: dict, day: dt.date, hol: set, busy: list) -> tuple[list, list, tuple | None]:
    """(free time in work hours, free time in preferences.plan_windows, lunch)."""
    import plan_draft
    pref = _plan_draft_pref(profile)
    lunch = (profile.get("lunch_by_weekday") or {}).get(WEEKDAYS[day.weekday()], profile.get("lunch"))
    lunch_span = (hm(lunch["start"]), hm(lunch["end"])) if lunch else None
    in_work, workday = pref.get("plan_draft_in_work_hours", True) is not False, is_workday(day, hol)
    work = free_blocks(profile, busy, day) if in_work and workday else []
    windows = plan_draft.subtract(plan_draft.parse_windows(pref.get("plan_windows")), busy + ([lunch_span] if lunch_span and workday else []))
    wh = profile.get("work_hours") or {"start": "09:00", "end": "17:30"}
    if in_work and workday:   # work hours are already planned as work spans
        windows = plan_draft.subtract(windows, [(hm(wh["start"]), hm(wh["end"]))])
    return work, windows, lunch_span


def plan_draft_build(day: dt.date, now: dt.datetime | None = None, *, reserved=None, preferred=()) -> dict:
    """Compute the draft for a day without writing it."""
    import decide
    import midday
    import plan_draft
    import server_text
    language = load_ui()["language"]
    now = now or dt.datetime.now()
    profile, projects = load_profile(), load_projects()
    pref = _plan_draft_pref(profile)
    hol = holidays(profile)
    live = list(midday.planning_tasks(projects))
    ranked = decide.rank_tasks(live, day, lambda t: is_background(t, day, hol))
    every = [t for p in projects for t in p["tasks"] if t.get("id")]
    done = {str(t["id"]) for t in every if t.get("status") in ("done", "dropped", "waiting")}
    open_parents = {str(t["parent"]) for t in every if t.get("parent") and t.get("status") not in ("done", "dropped")}
    personal_ids = {str(t["id"]) for p in projects if p.get("area") == "personal" for t in p["tasks"] if t.get("id")}

    # Setup supplies freshly checked intervals directly.
    calendar = availability.snapshot(GEN) if reserved is None else {}
    if availability.pending(calendar, day):
        raise availability.Unchecked(availability.NOTICE)
    meetings, busy = plan_busy(profile, day, calendar=calendar)
    busy += list(reserved or ())
    if preferred:
        priority = {tid: i for i, tid in enumerate(preferred)}
        ranked.sort(key=lambda row: priority.get(row[2]["id"], len(priority)))
    in_work, workday = pref.get("plan_draft_in_work_hours", True) is not False, is_workday(day, hol)
    work, windows, lunch_span = plan_spans(profile, day, hol, busy)

    cap = capacity(day)
    cap_notes = [server_text.say(language, "{mark} {date}まで: 見積 {need}h ／ 空き {free}h", mark=server_text.say(language, CAP_MARK[r["level"]]),
                                 date=server_text.short_date(language, r["due"]), need=r["need_h"], free=r["free_h"])
                 for r in cap["rows"] if r["level"] != "ok"][:3]
    overdue = sum(1 for t in every if t.get("status") in ("todo", "doing") and t.get("due_type") != "target"
                  and to_date(t.get("due")) and to_date(t.get("due")) < day)
    from_min = now.hour * 60 + now.minute if day == now.date() else None
    balances = {}
    carry = [] if preferred else _carry_ids(day, done, idx=task_index(live), balances=balances)
    ranked = [row for row in ranked if not row[2]["_blocked"]]
    plan = plan_draft.build(day, ranked=ranked, carry_ids=carry, balances=balances, work_spans=work, window_spans=windows,
                            meetings=meetings, lunch=lunch_span if in_work and workday else None,
                            pref=pref, personal_ids=personal_ids, open_parent_ids=open_parents,
                            week_start=day - dt.timedelta(days=day.weekday()), from_min=from_min,
                            overdue=overdue, capacity_notes=cap_notes, language=language)
    return plan


def plan_draft_make(day: dt.date, now: dt.datetime | None = None, dry: bool = False) -> dict:
    """Write a draft for the day if it has no plan or only an untouched draft.
    Returns {day, made, status, text?, blocks}."""
    import plan_draft
    now = now or dt.datetime.now()
    old = _daily_text(day)
    st = plan_draft.status(old)
    if st not in ("none", "draft"):
        return {"day": day.isoformat(), "made": False, "status": st, "blocks": 0}
    try:
        plan = plan_draft_build(day, now)
    except availability.Unchecked:
        # Saving a review is independent of drafting tomorrow.
        return {"day": day.isoformat(), "made": False, "status": "unchecked", "blocks": 0}
    text = plan_draft.render(day, plan, now, memo=plan_draft.memo_section(old), language=load_ui()["language"])
    out = {"day": day.isoformat(), "made": not dry, "status": st, "blocks": len(plan["blocks"]), "text": text}
    if dry:
        return out
    f = DATA / "daily" / f"{day.isoformat()}.md"
    f.parent.mkdir(parents=True, exist_ok=True)
    f.write_text(text, encoding="utf-8")
    try:
        parse_daily(f)
    except Exception:
        if old is None:
            f.unlink()
        else:
            f.write_text(old, encoding="utf-8")
        raise
    return out


def _plan_draft_state() -> dict:
    try:
        return json.loads(PLAN_DRAFT_STATE.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}


def _plan_draft_mark(day: dt.date, now: dt.datetime) -> None:
    s = _plan_draft_state()
    s[day.isoformat()] = now.isoformat(timespec="minutes")
    keep = (now.date() - dt.timedelta(days=14)).isoformat()
    s = {k: v for k, v in s.items() if k >= keep}
    PLAN_DRAFT_STATE.parent.mkdir(parents=True, exist_ok=True)
    PLAN_DRAFT_STATE.write_text(json.dumps(s, ensure_ascii=False), encoding="utf-8")


def plan_draft_targets(now: dt.datetime) -> list[tuple[dt.date, str]]:
    """Days that should get an automatic draft right now: [(day, "evening"|"morning")]."""
    import plan_draft
    profile = load_profile()
    if not plan_draft_enabled(profile):
        return []
    pref = _plan_draft_pref(profile)
    hol = holidays(profile)
    today, cur = now.date(), now.hour * 60 + now.minute
    done = _plan_draft_state()
    out = []
    wh = profile.get("work_hours") or {"start": "09:00", "end": "17:30"}
    windows = plan_draft.parse_windows(pref.get("plan_windows"))
    day_end = max([hm(wh["end"])] + [e for _, e in windows]) if wh.get("end") else 24 * 60
    if is_workday(today, hol):
        if hm(wh["start"]) - PLAN_DRAFT_MORNING_LEAD <= cur < day_end - 60 and today.isoformat() not in done \
                and plan_draft.status(_daily_text(today)) == "none":
            out.append((today, "morning"))
        review = review_notify_at(pref)
        if review is None and wh.get("end"):
            review = hm(wh["end"]) - review_notify_minutes(pref)
        try:
            after = int(pref.get("plan_draft_after_review_min", 120))
        except (TypeError, ValueError):
            after = 120
        if review is not None and cur >= min(review + after, PLAN_DRAFT_LATEST):
            nxt = _next_workday(today, hol)
            if nxt.isoformat() not in done and plan_draft.status(_daily_text(nxt)) == "none":
                out.append((nxt, "evening"))
    return out


def plan_draft_tick(now: dt.datetime | None = None, on_made=None) -> list[dict]:
    """Make the drafts that are due. on_made(result) is called after each write (backup etc.)."""
    now = now or dt.datetime.now()
    if local_off("plan_draft"):
        return []
    targets = plan_draft_targets(now)
    if not targets:
        return []
    if pcsync_on():   # another PC may already have planned the day
        pcsync_pull(refresh=False)
        targets = plan_draft_targets(now)
    out = []
    for day, why in targets:
        r = plan_draft_make(day, now)
        if r["status"] == "unchecked":
            continue
        _plan_draft_mark(day, now)
        r["why"] = why
        out.append(r)
        if r["made"] and on_made:
            on_made(r)
    return out


def plan_draft_loop(on_made=None) -> None:
    """Runs inside serve. Errors are reported once until they change."""
    import time
    import ics_subscriptions
    feeds = ics_subscriptions.Subscriptions(GEN)
    last = ""
    while True:
        try:
            if availability.refresh(GEN, feeds, dt.date.today()):
                build_app()
            for r in plan_draft_tick(on_made=on_made):
                if r["made"]:
                    sys.stderr.write(f"計画の自動下書きを作りました: {r['day']}（{r['blocks']}枠）\n")
            last = ""
        except Exception as ex:
            if str(ex) != last:
                sys.stderr.write(f"計画の自動下書き 失敗: {ex}\n")
            last = str(ex)
        time.sleep(60)


def plan_draft_cli(args: list[str]) -> int:
    """plan draft [YYYY-MM-DD] [--dry]: draft a day by hand (default: the next workday)."""
    import plan_draft
    if not args or args[0] != "draft":
        print("使い方: python3 tools/tasks.py plan draft [YYYY-MM-DD] [--dry]")
        return 2
    dry = "--dry" in args
    rest = [a for a in args[1:] if a != "--dry"]
    profile = load_profile()
    day = to_date(rest[0]) if rest else _next_workday(dt.date.today(), holidays(profile))
    r = plan_draft_make(day, dry=dry)
    if r["status"] == "unchecked":
        print(availability.NOTICE)
        return 1
    if r["status"] not in ("none", "draft"):
        label = {"draft-edited": "画面で直した下書き", "tentative": "AI が作った仮の計画", "confirmed": "確定した計画"}[r["status"]]
        print(f"{day.isoformat()} には{label}があるので、作りませんでした")
        return 0
    print(r["text"] if dry else f"{day.isoformat()} の計画を下書きしました（{r['blocks']}枠）: data/daily/{day.isoformat()}.md")
    if not dry:
        refresh_outputs()
        backup(f"計画の自動下書き: {day.isoformat()}")
    return 0


def plan_draft_confirm(date: str, now: dt.datetime | None = None) -> dict:
    """Accept a rule draft as it is (the screen's "このままでよい"). Only untouched or screen-edited drafts.
    Today: the morning check is marked done. Another day: the plan becomes a confirmed plan.
    Returns {date, undo} like save_daily."""
    import plan_draft
    now = now or dt.datetime.now()
    d = to_date(date)
    path = DATA / "daily" / f"{d.isoformat()}.md"
    before = path.read_text(encoding="utf-8") if path.exists() else None
    if plan_draft.status(before) not in ("draft", "draft-edited"):
        raise ValueError("自動の下書きではありません（すでに確定しているか、計画がありません）")
    lines = before.split("\n")
    i = next(i for i, l in enumerate(lines) if l.startswith("> 計画"))
    morning = "済（変更なし）" if d == now.date() else "未"
    made = re.search(r"（(\d{1,2}/\d{1,2} \d{1,2}:\d{2}) にルールで作成", lines[i])   # keep when it was made (plan health counts it)
    made = f"{made.group(1)} に作成・" if made else ""
    lines[i] = f"> 計画: {plan_draft.DRAFT_MARK}を画面で確定（{made}{now.month}/{now.day} {now:%H:%M} に確定） / 朝の確認: {morning}"
    after = "\n".join(lines)
    cs = next((j for j, l in enumerate(lines) if l.strip() == "## 変更履歴"), None)
    if cs is not None:
        ce = next((j for j in range(cs + 1, len(lines)) if lines[j].startswith("## ")), len(lines))
        items = [j for j in range(cs + 1, ce) if lines[j].startswith("- ")]
        lines.insert((items[-1] + 1) if items else cs + 1, f"- {now:%H:%M} 画面で自動の下書きをこのまま確定")
        after = "\n".join(lines)
    path.write_text(after, encoding="utf-8")
    token = f"daily-{d}:{now.timestamp()}"
    _UNDO[token] = (path, before, after)
    return {"date": d.isoformat(), "undo": token}


def plan_morning_ok(date: str, now: dt.datetime | None = None) -> dict:
    """Today's plan stays as it is (the screen's "このままでよい" on a plan made the night before).
    Marks the morning check done in the "> 計画:" line and notes it in 変更履歴. Returns {date, undo}."""
    now = now or dt.datetime.now()
    d = to_date(date)
    if d != now.date():
        raise ValueError("朝の確認は今日の計画だけです")
    path = DATA / "daily" / f"{d.isoformat()}.md"
    before = path.read_text(encoding="utf-8") if path.exists() else None
    lines = (before or "").split("\n")
    i = next((i for i, l in enumerate(lines) if l.startswith("> 計画")), None)
    if i is None:
        raise ValueError("今日の計画がありません")
    if "自動下書き・仮" in lines[i]:
        raise ValueError("ルールの下書きは「このままでよい」の確定を使ってください")
    if re.search(r"朝の確認[:：]\s*済", lines[i]):
        raise ValueError("朝の確認はもう済んでいます")
    done = "朝の確認: 済（変更なし・画面で）"
    lines[i] = re.sub(r"朝の確認[:：]\s*[^/]*", done, lines[i]) if re.search(r"朝の確認[:：]", lines[i]) else f"{lines[i].rstrip()} / {done}"
    cs = next((j for j, l in enumerate(lines) if l.strip() == "## 変更履歴"), None)
    if cs is not None:
        ce = next((j for j in range(cs + 1, len(lines)) if lines[j].startswith("## ")), len(lines))
        items = [j for j in range(cs + 1, ce) if lines[j].startswith("- ")]
        lines.insert((items[-1] + 1) if items else cs + 1, f"- {now:%H:%M} 画面で朝の確認（変更なし）")
    after = "\n".join(lines)
    path.write_text(after, encoding="utf-8")
    token = f"daily-{d}:{now.timestamp()}"
    _UNDO[token] = (path, before, after)
    return {"date": d.isoformat(), "undo": token}
