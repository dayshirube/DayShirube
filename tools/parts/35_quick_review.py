# Part of tasks.py: one-minute review (done / carried over per planned task, no AI needed).
#
# Not standalone. tasks.py loads the parts in number order into one namespace.
# The rules live in tools/quick_review.py; this file reads the plan and tasks and writes the results.
from __future__ import annotations


def _quick_review_day(date: str | None, now: dt.datetime) -> dt.date:
    import quick_review as qr
    d = to_date(date) if date else now.date()
    if not d or not (now.date() - dt.timedelta(days=qr.BACK_DAYS) <= d <= now.date()):
        raise ValueError(f"棚卸できるのは今日から{qr.BACK_DAYS}日前までです")
    return d


def quick_review_list(date: str | None = None, now: dt.datetime | None = None) -> dict:
    """Tasks planned in 🎯 slots of the day, with the pre-selected answer (GET /api/review-quick)."""
    import plan_draft
    import plan_health as ph
    import quick_review as qr
    now = now or dt.datetime.now()
    d = _quick_review_day(date, now)
    f = DATA / "daily" / f"{d.isoformat()}.md"
    daily = parse_daily(f) if f.exists() else {"blocks": [], "review": ""}
    idx = task_index(load_projects())
    items = []
    for tid, slots in qr.planned(daily["blocks"], plan_draft.ID_RE).items():
        t = idx.get(tid)
        if not t or t.get("status") == "dropped":
            continue
        status = str(t.get("status") or "todo")
        worked = ph.worked_on(t, d, children_of(tid, idx))
        items.append({"id": tid, "title": str(t.get("title") or ""), "status": status,
                      "worked": worked, "slots": slots, "suggest": qr.suggest(status, worked)})
    profile = load_profile()
    nxt = _next_workday(d, holidays(profile))
    return {"date": d.isoformat(), "items": items, "reviewed": bool(daily.get("review")),
            "next": nxt.isoformat(), "next_plan": plan_draft.status(_daily_text(nxt)),
            "limit": qr.MAX_ITEMS, "note_max": qr.NOTE_MAX}


def quick_review_apply(date: str | None, items, note: str = "", now: dt.datetime | None = None) -> dict:
    """Save the review, task status changes and draft as one undoable operation."""
    with worklog_lock():
        return _quick_review_apply(date, items, note, now)


def _quick_review_apply(date, items, note, now) -> dict:
    import plan_draft
    import quick_review as qr
    now = now or dt.datetime.now()
    d = _quick_review_day(date, now)
    ops, note = qr.validate(items, note)
    current = quick_review_list(d.isoformat(), now)
    if current["reviewed"]:
        raise ValueError("この日の棚卸は記録済みです")
    listed = {x["id"]: x for x in current["items"]}
    if unknown := [o["id"] for o in ops if o["id"] not in listed]:
        raise ValueError("この日の時間割に無いタスク: " + "、".join(unknown))
    if any(o["result"] == "carry" and listed[o["id"]]["status"] == "done" for o in ops):
        raise ValueError("完了したタスクがあります。画面を開き直してください")
    dpath = DATA / "daily" / f"{d.isoformat()}.md"
    nxt = _next_workday(d, holidays(load_profile()))
    npath = DATA / "daily" / f"{nxt.isoformat()}.md"
    files = {dpath: _daily_text(d), npath: _daily_text(nxt)}
    for o in ops:
        p, _ = _task_and_project(o["id"])
        path = PROJECTS / p["_file"]
        files.setdefault(path, path.read_text(encoding="utf-8"))
    tokens = []
    try:
        for o in ops:
            if o["result"] == "done" and listed[o["id"]]["status"] not in ("done", "dropped"):
                tokens.append(set_status(o["id"], "done", note=qr.TAG).get("undo"))
        made = False
        if plan_draft.status(files[npath]) == "none":
            made = plan_draft_make(nxt, now)["made"]
        rows = [{**o, "title": listed[o["id"]]["title"]} for o in ops]
        base = files[dpath] or DAILY_TEMPLATE.format(title=f"{d.isoformat()}({WEEKDAYS_JA[d.weekday()]})")
        dpath.parent.mkdir(parents=True, exist_ok=True)
        dpath.write_text(qr.put_review(base, qr.review_text(rows, note, now, nxt, made)), encoding="utf-8")
        parse_daily(dpath)
    except Exception:
        for path, before in files.items():   # all or nothing
            if before is None:
                path.unlink(missing_ok=True)
            else:
                _replace_task_file(path, before)
        raise
    finally:
        for tok in tokens:
            _UNDO.pop(tok, None)
    changed = [(p, b, p.read_text(encoding="utf-8")) for p, b in files.items() if p.exists()]
    token = f"review:{now.timestamp()}"
    _UNDO[token] = [c for c in changed if c[1] != c[2]]
    done = [o["id"] for o in ops if o["result"] == "done"]
    return {"date": d.isoformat(), "done": done, "carry": [o["id"] for o in ops if o["result"] == "carry"],
            "next": nxt.isoformat(), "drafted": made, "undo": token}


def quick_review_cli(args: list[str]) -> int:
    """quick-review [YYYY-MM-DD] / quick-review apply ID=done|carry ... [--note "ひとこと"] [--date YYYY-MM-DD]"""
    opt = lambda k: args[args.index(k) + 1] if k in args and args.index(k) + 1 < len(args) else None
    if args[:1] == ["apply"]:
        words = [a for i, a in enumerate(args[1:], 1) if "=" in a and args[i - 1] not in ("--note", "--date")]
        items = [{"id": w.split("=")[0], "result": w.split("=")[1]} for w in words]
        try:
            res = quick_review_apply(opt("--date"), items, opt("--note") or "")
        except (ValueError, RuntimeError) as ex:
            print(f"✗ {ex}")
            return 1
        refresh_outputs()
        print(f"{res['date']} の棚卸を記録: できた {len(res['done'])}件・持ち越し {len(res['carry'])}件"
              + (f"。{res['next']} の下書きを作成" if res["drafted"] else ""))
        return 0
    try:
        res = quick_review_list(args[0] if args else None)
    except ValueError as ex:
        print(f"✗ {ex}")
        return 1
    if not res["items"]:
        print(f"{res['date']} の時間割にタスクの枠がありません")
        return 0
    print(f"{res['date']} の時間割のタスク（{'棚卸済み' if res['reviewed'] else '棚卸まだ'}・次の営業日 {res['next']}: {res['next_plan']}）")
    for x in res["items"]:
        mark = "✓" if x["status"] == "done" else ("·" if x["worked"] else " ")
        print(f"- [{mark}] {x['id']} {x['title']}（{'・'.join(x['slots'])}）案: {'できた' if x['suggest'] == 'done' else '持ち越し'}")
    return 0
