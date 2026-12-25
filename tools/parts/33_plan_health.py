# Part of tasks.py: plan health (plan days, made the night before, overdue share, plan followed).
#
# Not standalone. tasks.py loads the parts in number order into one namespace.
# The rules live in tools/plan_health.py; this file reads the daily plans and tasks.
from __future__ import annotations


def plan_health(today: dt.date | None = None, window: int | None = None) -> dict:
    """The last `window` workdays before today (GET payload "retro.health", `tasks.py health`)."""
    import midday
    import plan_health as ph
    today = today or dt.date.today()
    window = window or ph.WINDOW
    profile, projects = load_profile(), load_projects()
    hol = holidays(profile)
    idx = task_index(projects)
    days, d = [], today - dt.timedelta(days=1)
    while len(days) < window and d > today - dt.timedelta(days=window * 3):
        if is_workday(d, hol):
            days.append(d)
        d -= dt.timedelta(days=1)
    rows = []
    for day in reversed(days):
        f = DATA / "daily" / f"{day.isoformat()}.md"
        try:
            daily = parse_daily(f) if f.exists() else None
        except Exception:
            daily = None
        blocks = (daily or {}).get("blocks") or []
        changes = (daily or {}).get("changes") or []
        ids = midday.baseline(changes)
        if ids is None:
            ids = ph.planned_tasks(blocks) + midday.sent_ids(changes)
        planned = [i for i in dict.fromkeys(ids) if i in idx]
        followed = [i for i in planned if ph.worked_on(idx[i], day, children_of(i, idx))]
        rows.append({"date": day.isoformat(), "has_plan": bool(blocks), "made": ph.made_when((daily or {}).get("meta") or "", day) if blocks else "",
                     "planned": planned, "followed": followed})
    open_due = [t for _, t in iter_tasks(projects) if to_date(t.get("due"))]
    overdue = sum(1 for t in open_due if to_date(t["due"]) < today and t.get("due_type") != "target")
    return {**ph.summarize(rows, overdue, len(open_due)), "rows": rows, "as_of": today.isoformat()}


def plan_health_cli(args: list[str]) -> int:
    h = plan_health(window=int(args[0]) if args and args[0].isdigit() else None)
    pct = lambda v: "—" if v is None else f"{round(v * 100)}%"
    goal = lambda k, more="": "" if h["targets"].get(k) is None else f"（目標 {pct(h['targets'][k])}{more}）"
    print(f"計画の健康状態（直近 {h['days']} 営業日・今日を除く）")
    print(f"- 計画がある日: {pct(h['plan_rate'])}（{h['plan_days']}/{h['days']}日）{goal('plan_rate')}")
    print(f"- 前夜に作った計画: {pct(h['night_rate'])}（{h['night_days']}/{h['plan_days']}日"
          + (f"・作った時が分からない {h['unknown_days']}日" if h["unknown_days"] else "") + f"）{goal('night_rate', '以上')}")
    print(f"- 期限超過の割合: {pct(h['overdue_rate'])}（{h['overdue']}/{h['with_due']}件。目安の期限は除く）{goal('overdue_rate', '未満')}")
    print(f"- 計画どおり率: {pct(h['follow_rate'])}（時間割の 🎯 に置いた {h['planned']}件のうち、その日に記録があった {h['followed']}件）")
    return 0
