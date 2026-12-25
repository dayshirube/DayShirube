# Part of tasks.py: midday re-plan (`tasks.py plan midday`). No AI needed; the AI turns a sentence into the options.
#
# Not standalone. tasks.py loads the parts in number order into one namespace.
# The rules live in tools/midday.py; this file reads the plan and tasks and writes the result.
from __future__ import annotations


def midday_build(done=(), left=None, interrupts=(), now: dt.datetime | None = None, waits: dict | None = None) -> dict:
    """Work out the rest of today without writing anything. waits: {task ID: who or what it waits for}"""
    import midday as md
    import plan_draft
    now = now or dt.datetime.now()
    day, cur = now.date(), now.hour * 60 + now.minute
    cur += -cur % 5
    before = _daily_text(day)
    blocks = parse_daily_text(before)["blocks"] if before else []
    if not blocks:
        raise ValueError("今日の計画がありません。先に「おはよう」（/morning）で計画を作ってください")
    profile, projects = load_profile(), load_projects()
    pref, hol, idx = _plan_draft_pref(profile), holidays(profile), task_index(projects)
    left, waits = dict(left or {}), dict(waits or {})
    if unknown := [i for i in [*done, *left, *waits] if i not in idx]:
        raise ValueError("見つからないタスク: " + "、".join(unknown))
    if both := [i for i in done if i in left]:
        raise ValueError("済みと残りの両方に指定されています: " + "、".join(both))
    if both := [i for i in waits if i in left or i in done]:
        raise ValueError("待ちと、済み・残りの両方に指定されています: " + "、".join(both))
    if any(not 5 <= m <= 480 for m in left.values()):
        raise ValueError("残りの時間は5〜480分で指定してください")
    stay, again = md.split(blocks, cur)
    minutes = md.planned_minutes(again)
    closed = {i for i, t in idx.items() if t.get("status") in ("done", "dropped", "waiting")} | set(done) | set(waits)
    parents = {str(t["parent"]) for t in idx.values() if t.get("parent") and t.get("status") not in ("done", "dropped")}
    personal = {str(t["id"]) for p in projects if p.get("area") == "personal" for t in p["tasks"] if t.get("id")}
    today_due = [i for i, t in idx.items() if i not in minutes and t.get("status") in ("todo", "doing") and not t.get("inbox")
                 and t.get("due_type") != "target" and to_date(t.get("due")) == day and i not in parents]
    items = []
    for i in [*minutes, *(i for i in left if i not in minutes), *(i for i in today_due if i not in left)]:
        if i in closed or i not in idx:
            continue
        t = idx[i]
        need = left.get(i) or minutes.get(i) or plan_draft.need_minutes(t, False)[0]
        items.append({"id": i, "title": str(t.get("title") or i), "action": t.get("next_action") or None, "need": need,
                      "due": to_date(t.get("due")) if t.get("due_type") != "target" else None, "personal": i in personal})
    buffer = int(pref.get("buffer_minutes", 0) or 0)
    fixed = [(max(0, md.hm(b["start"]) - (buffer if "🗓" in b["title"] else 0)), md.hm(b["end"]) + (buffer if "🗓" in b["title"] else 0))
             for b in stay if md.hm(b["end"]) > cur and "不参加" not in b["title"]]
    work, windows, _ = plan_spans(profile, day, hol, plan_busy(profile, day)[1] + fixed)
    spans = [(max(s, cur), e, k) for k, rows in (("work", work), ("window", windows)) for s, e in rows if e > cur]
    nxt = _next_workday(day, hol)
    res = md.layout(items, spans, day=day, nxt=nxt, fill=float(pref.get("fill_ratio", 0.75) or 0.75),
                    min_block=int(pref.get("min_block_minutes", 30) or 30))
    told = set(done) | set(left)
    # Tasks whose slot has passed and that nobody mentioned: the AI asks about these once.
    unsaid = [i for i in md.planned_minutes([b for b in again if md.hm(b["start"]) < cur]) if i not in told and i not in closed]
    change = md.change_line(now, list(interrupts), list(done), [x["id"] for x in res["sent"]])
    return {**res, "date": day.isoformat(), "next": nxt.isoformat(), "rows": stay + res["blocks"], "unsaid": unsaid,
            "added": [i for i in today_due if i in res["placed"]], "change": change, "before": before,
            "due": {x["id"]: x["due"] for x in items}}


def midday_apply(done=(), left=None, interrupts=(), now: dt.datetime | None = None, waits: dict | None = None) -> dict:
    """Write the new timetable, close finished tasks and mark waiting ones. All or nothing."""
    import midday as md
    import plan_draft
    now = now or dt.datetime.now()
    with worklog_lock():
        waits = dict(waits or {})
        res = midday_build(done, left, interrupts, now, waits)
        text = md.rewrite(res["before"], res["rows"], res["change"])
        if plan_draft.status(res["before"]).startswith("draft"):   # an accepted draft must not be drafted over again
            text = text.replace(f"{plan_draft.DRAFT_MARK}・仮", f"{plan_draft.DRAFT_MARK}を昼に確定", 1).replace("。棚卸か朝の確認で確定する）", "）", 1)
        path = DATA / "daily" / f"{res['date']}.md"
        files = {path: res["before"]}
        for i in [*done, *waits]:
            p, _ = _task_and_project(i)
            f = PROJECTS / p["_file"]
            files.setdefault(f, f.read_text(encoding="utf-8"))
        tokens = []
        try:
            idx = task_index(load_projects())
            for i in done:
                if idx[i].get("status") not in ("done", "dropped"):
                    tokens.append(set_status(i, "done", note=md.MARK).get("undo"))
            for i, who in waits.items():
                tokens.append(set_status(i, "waiting", note=md.MARK, waiting_for=who or None).get("undo"))
            path.write_text(text, encoding="utf-8")
            if len(parse_daily(path)["blocks"]) != len(res["rows"]):
                raise RuntimeError("書き換えた計画を読み直せませんでした")
        except Exception:
            for f, old in files.items():
                _replace_task_file(f, old)
            raise
        finally:
            for tok in tokens:
                _UNDO.pop(tok, None)
    return res


def midday_cli(args: list[str]) -> int:
    """plan midday [--done ID ...] [--left ID=分 ...] [--wait ID=相手 ...] [--interrupt 分:種類 ...] [--now HH:MM] [--apply]"""
    import midday as md
    opts: dict[str, list[str]] = {"--done": [], "--left": [], "--wait": [], "--interrupt": [], "--now": []}
    key, apply = None, False
    try:
        for a in args:
            if a == "--apply":
                key, apply = None, True
            elif a in opts:
                key = a
            elif a.startswith("--") or key is None:
                raise ValueError(f"分からない指定: {a}")
            else:
                opts[key].append(a)
        now = dt.datetime.now()
        if opts["--now"]:
            now = dt.datetime.combine(now.date(), dt.time.fromisoformat(opts["--now"][-1]))
        left = {}
        for v in opts["--left"]:
            i, _, m = v.partition("=")
            if not (m.isascii() and m.isdigit()):
                raise ValueError(f"残りは ID=分 で指定してください: {v}")
            left[i] = int(m)
        waits = {i: who.strip() for i, _, who in (v.partition("=") for v in opts["--wait"])}
        res = (midday_apply if apply else midday_build)(list(dict.fromkeys(opts["--done"])), left, md.parse_interrupts(opts["--interrupt"]), now, waits)
    except (ValueError, RuntimeError) as ex:
        print(f"✗ {ex}")
        return 1
    print(f"{res['date']} 午後の計画（{'反映しました' if apply else '案。まだ書いていません'}）")
    for b in sorted(res["blocks"], key=lambda b: md.hm(b["start"])):
        print(f"- {b['start']}-{b['end']} {b['task']} {b['title'].removeprefix('🎯 ')}" + (f" … {b['action']}" if b["action"] else ""))
    if not res["blocks"]:
        print("- 置ける作業はありません")
    print(f"空けておく時間: {res['margin']}分")
    risk = {"today": "⚠ 期限が今日まで。収まりません", "next": f"⚠ 期限が {res['next']} まで", "": ""}
    print(f"次の営業日（{res['next']}）へ:" + ("" if res["sent"] else " なし"))
    for x in res["sent"]:
        print(f"- {x['id']} {x['title']}（残り{x['left']}分" + ("・一部は今日" if x["id"] in res["placed"] else "") + "）" + risk[x["risk"]])
    if res["added"]:
        print("計画に無かった今日が期限のタスクを追加: " + "、".join(res["added"]))
    if res["unsaid"]:
        print("午前の枠にあり、結果を聞いていない（手つかずとして計算）: " + "、".join(res["unsaid"]))
    if apply:
        refresh_outputs()
        backup(f"昼の組み直し: {res['date']}")
    return 0
