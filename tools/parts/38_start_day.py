"""Calendar-aware, opt-in first-day draft for the setup wizard."""
from __future__ import annotations


def start_routine(profile):
    import google_calendar
    import ics_subscriptions
    import osnotify
    pref = profile.get("preferences") or {}
    try:
        feeds = len(ics_subscriptions.Subscriptions(GEN).view()["feeds"])
    except (OSError, ValueError, KeyError):
        feeds = None
    return {"feeds": feeds, "google": google_calendar.credentials_path(GEN).is_file(),
            "available": bool(osnotify.backend()[1]), "notify_os": _notify_on(pref),
            "notify_meetings": bool(pref.get("notify_meetings")), "notify_minutes": pref.get("notify_minutes") or 5,
            "notify_review": pref.get("notify_review", True), "notify_sound": pref.get("notify_sound", True)}


def start_busy(feeds, first, stop, tz):
    """Reserve busy intervals without copying event details into project or daily files."""
    import google_calendar
    calendars = feeds.view(first, stop, tz)
    if feeds.refreshing:
        raise ValueError("カレンダーを更新中です。少し待ってからもう一度お試しください。")
    sources = [calendars, google_calendar.calendar_range(GEN, first, stop, tz)]
    busy = {}
    for source in sources:
        if source.get("errors") or any(f.get("error") for f in source.get("feeds", [])):
            raise ValueError("予定をすべて確認できません。カレンダーの接続を確認し、もう一度お試しください。")
        for date, events in source.get("days", {}).items():
            for event in events:
                if event.get("busy") is False:
                    continue
                start, end = event.get("start"), event.get("end")
                span = (hm(start), hm(end)) if start and end else (0, 1440)
                if span[0] < span[1]:
                    busy.setdefault(date, []).append(span)
    return busy


def start_day_offer(feeds, tz, now=None):
    import hashlib
    import plan_draft
    now = now or dt.datetime.now()
    first, stop = now.date(), now.date() + dt.timedelta(days=14)
    busy = start_busy(feeds, first.isoformat(), stop.isoformat(), tz)
    profile = load_profile()
    hol = holidays(profile)
    state = start_state()
    ids = [item["task"] for item in state.get("items", []) if item.get("task")]
    push = bool((profile.get("preferences") or {}).get("gcal_push")) and not local_off("gcal_push")
    for i in range((stop - first).days):
        day = first + dt.timedelta(days=i)
        if not is_workday(day, hol) or _daily_text(day) is not None:
            continue
        stamp = day.isoformat()
        spans = list(busy.get(stamp, []))
        if not i:
            # Keep the proposal stable for a few minutes, and leave time to accept it.
            spans.append((0, (now.hour * 60 + now.minute) // 5 * 5 + 5))
        plan = plan_draft_build(day, now, reserved=spans, preferred=ids)
        if not any(b["task"] in ids for b in plan["blocks"]):
            continue
        payload = json.dumps([state.get("request"), stamp, plan, push], ensure_ascii=False, sort_keys=True)
        key = hashlib.sha256(payload.encode()).hexdigest()
        return {"date": stamp, "key": key, "blocks": plan["blocks"], "goals": plan["goals"],
                "busy": len(busy.get(stamp, [])), "push": push,
                "text": plan_draft.render(day, plan, now)}
    return {"blocks": []}


def start_first_day(req, feeds):
    """Preview only, unless the user accepted this exact, still-current proposal."""
    import settings

    def validate():
        state = start_state()
        if (not req.get("request") or req["request"] != state.get("request") or state.get("deferred")
                or state.get("first_day") or not any(item.get("task") for item in state.get("items", []))):
            raise ValueError("セットアップの状態が変わりました。画面を再読み込みしてください。")

    validate()
    offer = start_day_offer(feeds, str(req.get("tz") or "UTC"))
    text = offer.pop("text", None)
    if "accept" not in req:
        return offer
    if not text or offer["key"] != req["accept"]:
        raise ValueError("予定が変わりました。時間割を作り直して確認してください。")
    # Mark the user's decision in the standard history so automatic drafts preserve it.
    text = text.replace(" ルールで自動下書きを作成", " 画面で初日の下書きを保存", 1)
    f = DATA / "daily" / (offer["date"] + ".md")
    with settings.WRITE_LOCK:
        validate()
        f.parent.mkdir(parents=True, exist_ok=True)
        try:
            stream = f.open("x", encoding="utf-8")
        except FileExistsError:
            raise ValueError("この日はすでに時間割があります。作り直してください。") from None
        try:
            with stream:
                stream.write(text)
            parse_daily(f)
            start_save_state(first_day=offer["date"])
        except Exception:
            f.unlink(missing_ok=True)
            raise
    return {**offer, "saved": True}
