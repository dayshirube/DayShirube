# tasks.py の一部: 負荷・会議での報告。
#
# 単独では動かない。tasks.py が番号の順に、tasks.py と同じ名前空間に読み込む（どのファイルの関数・定数も、ほかのファイルからそのまま使える）。
# 新しい機能は、合うファイルに足すか、番号を付けた新しいファイルを足す（docs/code-structure.md）。
from __future__ import annotations

# ---------- 負荷（期限までの見積合計 と 空き時間） ----------
CAP_HORIZON = 15  # 何営業日先の期限まで見るか


def _daily_blocks(d: dt.date) -> list[dict]:
    f = DATA / "daily" / f"{d.isoformat()}.md"
    if not f.exists():
        return []
    try:
        return parse_daily(f)["blocks"]
    except Exception:
        return []


def day_free_minutes(profile: dict, d: dt.date, hol: set, from_min: int | None = None, *, calendar=None, personal=None, capture=None) -> tuple[int, int]:
    """その日の作業に使える時間（分）を (全部, 余白を残した枠) で返す。
    営業日: 勤務時間 − 会議 − 昼休み（計画で「不参加」にした会議は除く）＋ 計画済みの定時外の集中作業。
    休日: 計画（daily）に集中作業 🎯 を入れた分だけ。"""
    fill = float((profile.get("preferences") or {}).get("fill_ratio", 0.75))
    blocks = _daily_blocks(d)
    focus = [(hm(b["start"]), hm(b["end"])) for b in blocks if "🎯" in b["title"]]
    import plan_draft
    import midday
    skipped = [b for b in blocks if "不参加" in b["title"]]
    busy = plan_busy(profile, d, calendar=calendar, skipped=skipped, personal=personal)[1]
    busy += planned_fixed(profile, [b for b in blocks if not midday.movable(b)])
    if is_workday(d, hol):
        spans = free_blocks(profile, busy, d)
        wh = profile.get("work_hours") or {"start": "09:00", "end": "17:30"}
        ws, we = hm(wh["start"]), hm(wh["end"])
        extra = [(s_, min(e_, ws)) for s_, e_ in focus if s_ < ws] + [(max(s_, we), e_) for s_, e_ in focus if e_ > we]
    else:
        spans, extra = [], focus
    extra = plan_draft.subtract(extra, busy)
    if capture is not None:
        # A start warning may be opened hours after the screen was loaded.
        capture.extend((max(s, from_min or 0), e) for s, e in spans + extra if e > (from_min or 0))

    def total(xs):
        return sum(max(0, e_ - max(s_, from_min if from_min is not None else s_)) for s_, e_ in xs)
    raw_in, raw_ex = total(spans), total(extra)
    return raw_in + raw_ex, int(raw_in * fill) + raw_ex


def capacity(day: dt.date, now: bool = False) -> dict:
    """期限ごとに「その日までの見積合計」と「その日までの空き時間」を突き合わせる。
    level: short（空きを全部使っても足りない）/ tight（余白を残した枠を超える）/ ok。"""
    profile, projects = load_profile(), load_projects()
    import personal_schedule
    calendar = availability.snapshot(GEN)
    try:
        personal = personal_schedule.load(DATA)
    except (OSError, ValueError):
        personal = {}
    hol = holidays(profile)
    idx = task_index(projects)
    alive = lambda t: t.get("status") not in ("done", "dropped")
    units, missing, missing_due = [], [], {}

    def walk(t, due):
        due = to_date(t.get("due")) or due
        kids = [k for k in idx.values() if k.get("parent") == t["id"] and k.get("status") != "dropped"]
        if not kids:
            return [(t, due, _num(t.get("estimate_h")))] if t.get("status") != "waiting" else []
        sub = [u for k in kids if alive(k) for u in walk(k, due)]
        if t.get("estimate_h") and not any(u[2] for u in sub):
            return [(t, due, _num(t.get("estimate_h")))]  # 子に見積が無ければ親の見積で数える
        return sub

    for p, t in iter_tasks(projects):
        if not t.get("parent") or t["parent"] not in idx:
            for u, due, est in walk(t, None):
                if not due or business_days_between(day, due, hol) > CAP_HORIZON:
                    continue
                if est:
                    units.append({"id": u["id"], "title": u.get("title", ""), "est": est, "due": max(due, day), "overdue": due < day})
                else:
                    missing.append(u["id"])
                    missing_due[u["id"]] = max(day, due)
    rows, need, free, plan = [], 0.0, 0, 0
    now_min = dt.datetime.now().hour * 60 + dt.datetime.now().minute if now and day == dt.date.today() else None
    cur, today_free = day, []
    budget, checkpoints, included = [], [], set()
    deadlines = {u["due"] for u in units} | set(missing_due.values())
    for due in sorted(deadlines):
        while cur <= due:
            a, b = day_free_minutes(profile, cur, hol, now_min if cur == day else None, calendar=calendar,
                                    personal=personal, capture=today_free if cur == day else None)
            free, plan = free + a, plan + b
            budget.append({"date": cur, "free_min": free})
            cur += dt.timedelta(days=1)
        ts = [u for u in units if u["due"] == due]
        need += sum(u["est"] for u in ts)
        included.update(t["id"] for t in ts)
        checkpoints.append({"due": due, "free_min": free, "plan_min": plan, "need_min": round(need * 60),
                            "unknown": [i for i, d in missing_due.items() if d == due], "included": included.copy()})
        if not ts:
            continue
        level = "short" if need * 60 > free else "tight" if need * 60 > plan else "ok"
        rows.append({"due": due, "bd": business_days_between(day, due, hol), "need_h": round(need, 2),
                     "free_min": free, "free_h": round(free / 60, 1), "plan_h": round(plan / 60, 1), "level": level,
                     "tasks": [{"id": u["id"], "title": u["title"], "est": u["est"], "overdue": u["overdue"]} for u in ts]})
    worst = "short" if any(r["level"] == "short" for r in rows) else "tight" if any(r["level"] == "tight" for r in rows) else "ok"
    external = {k: calendar[k] for k in ("first", "stop", "days", "pending", "at") if k in calendar}
    if availability.pending(calendar, max(deadlines, default=day)):
        external["pending"] = True
    goals = []
    if now and not external.get("pending"):
        goals = goal_slots(day, now_min, projects, profile, hol, calendar, personal, checkpoints)
        # The completion range can extend beyond the last deadline.
        if units:
            for _ in range(7):
                if availability.pending(calendar, cur):
                    break
                free += day_free_minutes(profile, cur, hol, calendar=calendar, personal=personal)[0]
                budget.append({"date": cur, "free_min": free})
                cur += dt.timedelta(days=1)
    for point in checkpoints:
        point.pop("included")
    return {"budget": budget, "checkpoints": checkpoints, "goals": goals, "external": external, "today_free": today_free, "as_of": day, "fill": float((profile.get("preferences") or {}).get("fill_ratio", 0.75)),
            "rows": rows, "missing": missing, "worst": worst}


CAP_MARK = {"short": "🔴 不足", "tight": "🟠 余裕なし", "ok": "🟢"}


def capacity_text(day: dt.date, now: bool = False) -> list[str]:
    c = capacity(day, now)
    out = [f"\n## ⏱ 負荷（期限までの見積合計と空き時間。枠＝空きの{int(c['fill'] * 100)}%。{CAP_HORIZON}営業日先まで）"]
    if c.get("external", {}).get("pending"):
        out.append("- ⚠ " + availability.NOTICE)
        out.extend(f"- {r['due']}まで: 見積 {r['need_h']}h（空き時間は未確認）" for r in c["rows"])
        if c["missing"]:
            out.append(f"- 見積なし: {'、'.join(c['missing'])}")
        return out
    if not c["rows"]:
        out.append("- 期限と見積のあるタスクなし")
    for r in c["rows"]:
        d = r["due"]
        line = (f"- {CAP_MARK[r['level']]} {d:%m/%d}({WEEKDAYS_JA[d.weekday()]})まで: 見積 {r['need_h']}h ／ 空き {r['free_h']}h"
                f"（枠 {r['plan_h']}h）")
        if r["level"] == "short":
            line += f" → {round(r['need_h'] - r['free_h'], 1)}h 不足（調整が必要）"
        elif r["level"] == "tight":
            line += f" → 枠を {round(r['need_h'] - r['plan_h'], 1)}h 超過（割り込みの余白なし）"
        line += " … " + "、".join(f"{t['id']}({t['est']}h{'・超過' if t['overdue'] else ''})" for t in r["tasks"])
        out.append(line)
    if c["missing"]:
        out.append(f"- 見積なし（負荷に入っていない・期限あり）: {'、'.join(c['missing'])}")
    return out


# ---------- 会議での報告まとめ ----------
def reports(day: dt.date) -> list[dict]:
    """report_to が付いた会議（profile.yaml）の次回分について、報告先に伝える内容を log から集める。
    対象の大枠: 会議の report_projects、無ければ報告先がその人の大枠、それも無ければ全ての大枠。
    対象の期間: 前回のその会議の日から。"""
    profile, projects = load_profile(), load_projects()
    hol = holidays(profile)
    idx = task_index(projects)
    out, seen = [], set()

    def held(d):   # regular meetings are not held on days off; one-off events carry their own date
        return [m for m in meetings_for(profile, d) if m.get("date") or d not in hol]
    ahead = []   # the coming week, not counting days off, so a meeting after a long holiday is still listed
    for off in range(0, 31):
        d = day + dt.timedelta(days=off)
        ahead.append(d)
        if sum(x not in hol for x in ahead) >= 8:
            break
    for d in ahead:
        for m in held(d):
            who = [person_key(n) for n in m.get("report_to") or []]
            if not who or m["title"] in seen:
                continue
            seen.add(m["title"])
            prev = next((day - dt.timedelta(days=k) for k in range(1, 29)
                         if any(x["title"] == m["title"] for x in held(day - dt.timedelta(days=k)))), None)
            since = prev or day - dt.timedelta(days=7)
            ps = [p for p in projects if p.get("id") in (m.get("report_projects") or [])] \
                or [p for p in projects if any(person_key(n) in who for n in p.get("report_to") or [])] \
                or [p for p in projects if p.get("status") != "done"]
            done, prog, wait, due = [], [], [], []
            for p in ps:
                for t in p["tasks"]:
                    if t.get("status") == "dropped":
                        continue
                    par = idx.get(t.get("parent") or "")
                    name = f"{t['id']} " + (f"{par.get('title', '')}／" if par else "") + str(t.get("title", ""))
                    logs = [l for l in t.get("log") or [] if (to_date(l.get("date")) or dt.date.min) >= since]
                    plain = [{**l, "note": re.sub(r"^本人より[:：]\s*", "", _one_line(l.get("note")))} for l in logs]
                    # 画面の操作ログ・登録や見積の変更だけの記録は「進捗」に数えない
                    plain = [l for l in plain if not l["note"].startswith(("[ボード]", "[チケット]", "[Jira]", SCREEN_TAG, "登録", "見積"))]
                    if t.get("status") == "done":
                        if logs:
                            done.append(f"- {name}")
                        continue
                    if t.get("status") == "waiting":
                        w = waiting_info(t, day, hol, profile)
                        wait.append(f"- {name}: {t.get('waiting_for') or '返答待ち'}"
                                    + (f"（待ち {w['days']}営業日）" if w and w["days"] else ""))
                    elif plain or (logs and t.get("status") == "doing"):
                        note = _one_line(plain[-1]["note"]) if plain else "着手"
                        prog.append(f"- {name}: {note[:100]}{'…' if len(note) > 100 else ''}")
                    dd = to_date(t.get("due"))
                    if dd and business_days_between(day, dd, hol) <= 5:
                        due.append(f"- {name}: 期限 {dd:%m/%d}({WEEKDAYS_JA[dd.weekday()]})" + ("【超過】" if dd < day else ""))
            head = f"【{m['title']} {d:%m/%d}({WEEKDAYS_JA[d.weekday()]}) {'・'.join(m.get('report_to'))}への報告】（{since:%m/%d} 以降）"
            body = []
            for title, items in (("完了", done), ("進捗", prog), ("待ち・相談", wait), ("今後の期限（5営業日以内）", due)):
                if items:
                    body += [f"■ {title}", *items]
            out.append({"meeting": m["title"], "date": d, "time": m["time"], "to": list(m.get("report_to")), "since": since,
                        "counts": {"done": len(done), "progress": len(prog), "waiting": len(wait), "due": len(due)},
                        "text": "\n".join([head, *(body or ["（報告することはありません）"])])})
    return sorted(out, key=lambda r: (r["date"], r["time"]))
