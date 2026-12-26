"""Wire the local meeting editor and its optional background worker to the same inputs."""
from __future__ import annotations


def meeting_snapshot(req, now, *, suggestion=None):
    import meeting_prep
    profile = load_profile()
    days_off = holidays(profile)
    projects = load_projects()

    def held(profile, day):
        skipped = [b for b in _daily_blocks(day) if "不参加" in b["title"]]
        return [m for m in meetings_for(profile, day)
                if (m.get("date") or day not in days_off) and not any(
                    hm(b["start"]) == hm(m["time"].split("-")[0])
                    and m["title"].split("（")[0] in b["title"] for b in skipped)]

    view = meeting_prep.handle(DATA, req, projects, profile, held, now, suggestion=suggestion)
    view["language"] = load_ui()["language"]
    view["groups"] = [dict(id=p["id"], name=p.get("name") or p["id"], file=p["_file"])
                      for p in projects if p.get("id") and p.get("status") == "active"
                      and p.get("area") != "personal"]
    for e in view["events"]:
        day = dt.date.fromisoformat(e["day"])
        weekly = (profile.get("weekly_meetings") or {}).get(WEEKDAYS[day.weekday()]) or []
        e["weekly"] = any(meeting_prep.stamp(m) == e["version"] for m in weekly)
    return view


def meeting_editor(req):
    import meeting_ahead
    now = dt.datetime.now()
    action = req.get("action")
    view = meeting_snapshot({"action": "read"} if action in ("schedule", "cancel_schedule") else req, now)
    view["paused"] = local_off("routines") or net_quiet()
    return meeting_ahead.configure(GEN / "meeting-ahead.json", req, view, now)


def meeting_ahead_loop(backup_lock):
    import meeting_ahead
    import time
    import work_ahead
    from file_lock import exclusive

    def enabled():
        return not local_off("routines") and not net_quiet()

    # Keep the original lock for upgrades. Run at most one model at a time.
    workers = [(meeting_ahead, "meeting-ahead.json", meeting_snapshot),
               (work_ahead, "work-ahead.json", work_ahead_snapshot)]
    with exclusive(GEN / "meeting-ahead.lock"):
        while True:
            time.sleep(30)
            for worker, filename, snapshot in workers:
                try:
                    saved = worker.tick(GEN / filename, worklog_lock, snapshot,
                                        lambda agent: _routine_ready({"agent": agent}), enabled)
                    if saved and worker is meeting_ahead:
                        with backup_lock:
                            backup("Meeting draft ready")
                except Exception as exc:
                    print("Draft preparation:", worker.__name__, type(exc).__name__, file=sys.stderr)
