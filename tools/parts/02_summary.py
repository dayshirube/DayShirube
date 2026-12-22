# tasks.py の一部: サマリ（tasks.py summary・SessionStart フック）。
#
# 単独では動かない。tasks.py が番号の順に、tasks.py と同じ名前空間に読み込む（どのファイルの関数・定数も、ほかのファイルからそのまま使える）。
# 新しい機能は、合うファイルに足すか、番号を付けた新しいファイルを足す（docs/code-structure.md）。
from __future__ import annotations

# ---------- サマリ ----------
def iter_tasks(projects):
    for p in projects:
        if p.get("status") == "done":
            continue
        for t in p["tasks"]:
            if t.get("status") in ("done", "dropped"):
                continue
            yield p, t


BG_DUE_DAYS, BG_MS_DAYS = 10, 5  # Webアプリ（app/js/core/base.js）と同じしきい値


def next_milestone(t):
    ms = [m for m in t.get("milestones") or [] if not m.get("done") and m.get("date")]
    return min(ms, key=lambda m: to_date(m["date"])) if ms else None


def is_near(t, day, hol) -> bool:
    due, m = to_date(t.get("due")), next_milestone(t)
    if due and business_days_between(day, due, hol) <= BG_DUE_DAYS:
        return True
    return bool(m and business_days_between(day, to_date(m["date"]), hol) <= BG_MS_DAYS)


def is_background(t, day, hol) -> bool:
    """長期・バックグラウンド: 今日のフォーカスに出さない長期タスク。"""
    return (t.get("kind") == "long-term" and t.get("priority") != "high"
            and t.get("status") not in ("done", "dropped", "waiting") and not is_near(t, day, hol))


def task_index(projects) -> dict:
    """id → タスク（親子の表示に使う）。"""
    return {t["id"]: t for p in projects for t in p["tasks"] if t.get("id")}


def children_of(tid: str, idx: dict) -> list[dict]:
    return [t for t in idx.values() if t.get("parent") == tid and t.get("status") != "dropped"]


def task_children_report(parent_id: str, index: dict) -> dict:
    children = children_of(parent_id, index)
    counts = {status: sum((task.get("status") or "todo") == status for task in children)
              for status in ("todo", "doing", "waiting", "done")}
    remaining = sorted(
        (task for task in children if task.get("status") != "done"),
        key=lambda task: (to_date(task.get("due")) or dt.date.max,
                          PRIORITIES.get(task.get("priority"), PRIORITIES["mid"]), task["id"]),
    )
    return {
        "parent": parent_id, "total": len(children), "remaining_count": len(remaining), "counts": counts,
        "remaining": [
            {"id": task["id"], "title": task.get("title") or "", "status": task.get("status") or "todo",
             "priority": task.get("priority") or "mid", "due": task.get("due"),
             "next_action": task.get("next_action") or "", "waiting_for": task.get("waiting_for") or "",
             "latest_log": (task.get("log") or [None])[-1]}
            for task in remaining
        ],
    }


def family_label(t, idx: dict) -> str:
    """親があれば「（親: TEST-8 UI機能テスト）」、子があれば「（子 2/5 完了）」を返す。"""
    out = ""
    par = idx.get(t.get("parent") or "")
    if par:
        out += f"（親: {par['id']} {par.get('title', '')}）"
    kids = children_of(t.get("id"), idx)
    if kids:
        out += f"（子 {sum(k.get('status') == 'done' for k in kids)}/{len(kids)} 完了）"
    return out


def task_line(p, t, today, hol, idx: dict | None = None) -> str:
    parts = [f"`{t['id']}` {t.get('title', '')}{family_label(t, idx or {})}", f"［{p.get('name')}］"]
    due = to_date(t.get("due"))
    if due:
        bd = business_days_between(today, due, hol)
        tag = "今日" if bd == 0 and due == today else (f"{-bd}営業日超過" if due < today else f"あと{bd}営業日")
        tm = f" {t['due_time']}まで" if t.get("due_time") else ""
        parts.append(f"期限 {due:%m/%d}({WEEKDAYS_JA[due.weekday()]}){tm} {tag}")
    if t.get("priority"):
        parts.append(f"優先度:{t['priority']}")
    if t.get("estimate_h"):
        parts.append(f"見積:{t['estimate_h']}h")
    if t.get("status") and t["status"] != "todo":
        parts.append(f"状態:{t['status']}")
    for fn in pack_hooks("task_label"):   # 入っているパックの印（Jira の番号など）
        x = fn(t)
        if x:
            parts.append(x)
    line = "- " + " / ".join(parts)
    if t.get("people"):
        line += f"\n  - 関係者: {'、'.join(t['people'])}"
    if t.get("next_action"):
        line += f"\n  - 次の一手: {t['next_action']}"
    if t.get("waiting_for"):
        line += f"\n  - 待ち: {t['waiting_for']}"
    w = waiting_info(t, today, hol)
    if w and w["days"] is not None:
        line += f"\n  - 待ち日数: {w['days']}営業日" + (f"（最後の催促 {w['nudged']:%m/%d}）" if w["nudged"] else "") \
                + (" → 催促候補" if w["nudge"] else "")
    if t.get("inbox"):
        line += "\n  - 📥 未整理（画面のクイック追加。期限・次の一手・大枠を決める）"
    m = next_milestone(t)
    if m:
        md = to_date(m["date"])
        line += f"\n  - 次のマイルストーン: {md:%m/%d}({WEEKDAYS_JA[md.weekday()]}) {m.get('title', '')}"
    if t.get("resume_note"):
        note = " ".join(str(t["resume_note"]).split())
        line += f"\n  - 再開メモ: {note}"
    return line


def summary(day: dt.date) -> str:
    profile, projects = load_profile(), load_projects()
    hol = holidays(profile)
    stale_days = int(profile.get("stale_days", 5))
    out = [f"# タスクサマリ {day:%Y-%m-%d}({WEEKDAYS_JA[day.weekday()]})"]

    if not is_workday(day, hol):
        import public_holidays
        name = public_holidays.name(day) if day in hol else ""
        out.append(f"\n> ⚠ この日は休日です{f'（{name}）' if name else ''}。")
    elif WEEKDAYS[day.weekday()] in (profile.get("office_days") or []):
        out.append("\n> 🏢 出社日")

    # 会議と空き時間
    mts = meetings_for(profile, day)
    busy = []
    out.append("\n## 会議・予定（固定＋単発）")
    if mts:
        for m in mts:
            s, e = m["time"].split("-")
            busy.append((hm(s), hm(e)))
            out.append(f"- {m['time']} {m['title']}")
            for l in m.get("links") or []:
                out.append(f"  - {l.get('title')}: {l.get('url')}")
    else:
        out.append("- （profile.yaml に登録なし）")
    for d, b in next_biweekly(profile, day):
        if d != day:
            out.append(f"- （隔週）{b['title']} は今日なし。次回 {d:%m/%d}({WEEKDAYS_JA[d.weekday()]})")
    if profile.get("other_recurring"):
        out.append("- ※ 隔週/月次の定例（該当日か要確認）: " +
                   "、".join(f"{r.get('rule')} {r.get('time')} {r.get('title')}" for r in profile["other_recurring"]))
    out.append("\n## 空き時間（会議・予定・昼休み除く）")
    fb = free_blocks(profile, busy, day)
    total = sum(e - s for s, e in fb)
    for s, e in fb:
        out.append(f"- {fmt(s)}-{fmt(e)}（{e - s}分）")
    out.append(f"- 合計 {total // 60}時間{total % 60}分")

    idx = task_index(projects)
    # 分類
    overdue, past_target, soon, doing, waiting, stale, others, bg = [], [], [], [], [], [], [], []
    for p, t in iter_tasks(projects):
        due = to_date(t.get("due"))
        touched = max([d for d in [to_date(t.get("last_touched"))] + [to_date(k.get("last_touched")) for k in children_of(t["id"], idx)] if d],
                      default=None)
        bd = business_days_between(day, due, hol) if due else None
        if due and due < day:
            (past_target if t.get("due_type") == "target" else overdue).append((p, t))
        elif due and bd <= 5:
            soon.append((p, t))
        elif is_background(t, day, hol):
            bg.append((p, t))
            continue  # 放置気味には数えない（長期欄で「触ってN日」を見る）
        elif t.get("status") == "doing":
            doing.append((p, t))
        elif t.get("status") == "waiting":
            waiting.append((p, t))
        else:
            others.append((p, t))
        if t.get("status") != "waiting" and (touched is None or business_days_between(touched, day, hol) >= stale_days):
            stale.append((p, t, touched))

    def key(pt):
        p, t = pt[0], pt[1]
        return (to_date(t.get("due")) or dt.date.max, PRIORITIES.get(t.get("priority"), 1))

    def section(title, items, above=()):
        out.append(f"\n## {title}（{len(items) + len(above)}件）")
        if above:
            out.append("- 詳しくは上の期限の欄: " + "・".join(f"`{i}`" for i in above))
        elif not items:
            out.append("- なし")
        for p, t in sorted(items, key=key):
            out.append(task_line(p, t, day, hol, idx))

    try:
        dr = plan_drift(day, dt.datetime.now().strftime("%H:%M") if day == dt.date.today() else None)
    except Exception as e:
        dr = [f"（食い違いを調べられなかった: {e}）"]
    if dr:
        out.append(f"\n## ⚠ 計画とタスクの食い違い（時間割が古い・重複タスク。/morning か本人に確認して直す）（{len(dr)}件）")
        out += [f"- {w}" for w in dr]
    section("🔴 期限超過（約束の期限）", overdue)
    if past_target:
        section("🟡 目安を過ぎた（自分で決めた目安。今日の画面の「振り分ける」で日付を決め直す）", past_target)
    section("🟠 5営業日以内に期限", soon)
    section("🔵 進行中", doing)
    # Each task is listed once, so waiting tasks with a near deadline are above. Count them here too, or "0" reads as "none"
    section("⏸ 待ち（他者の返答待ちなど）", waiting,
            [t["id"] for _, t in overdue + past_target + soon if t.get("status") == "waiting"])
    section(f"🌙 長期・バックグラウンド（今日のフォーカス外。週1回30分は時間割に入れる。期限{BG_DUE_DAYS}営業日以内か"
            f"マイルストーン{BG_MS_DAYS}営業日以内でフォーカスへ）", bg)
    section("⚪ その他の未着手", others)

    out.append(f"\n## 💤 放置気味（{stale_days}営業日以上 触っていない）（{len(stale)}件）")
    if not stale:
        out.append("- なし")
    for p, t, touched in sorted(stale, key=lambda x: x[2] or dt.date.min):
        last = f"{touched:%m/%d}" if touched else "記録なし"
        out.append(f"- `{t['id']}` {t.get('title')}［{p.get('name')}］ 最終: {last}")

    out += capacity_text(day, now=day == dt.date.today())

    # The all-time estimate factor needs daily blocks only. Weekly reports scan AI history.
    rt = retro(dt.date.today(), now=True, weeks_back=0)
    out.append(f"- 見積の精度: {factor_text(rt['factor'], rt['factor_n'])}（見積や時間割を組むときの係数に使う。詳しくは `tasks.py retro`）")

    inbox = [(p, t) for p, t in iter_tasks(projects) if t.get("inbox")]
    if inbox:
        out.append(f"\n## 📥 未整理（画面のクイック追加。棚卸で期限・次の一手・大枠を決める）（{len(inbox)}件）")
        out += [f"- `{t['id']}` {t.get('title')}［{p.get('name')}］" for p, t in inbox]

    for fn in pack_hooks("summary"):   # 入っているパックの分（学習ノートの復習など）
        out += fn(day)

    raw_memos = [m for m in list_memos() if m["status"] != "organized"]
    if raw_memos:
        out.append(f"\n## 📝 未整理のメモ（画面のメモ帳。会議中のメモは /memo で議事録に、ふつうのメモは /memo でタスクにする）（{len(raw_memos)}件）")
        for m in raw_memos[:10]:
            c = m.get("context") or {}
            out.append(f"- {m['id']} {('［' + c.get('time', '') + ' ' + c['title'] + '］') if c else ''}{m['title']}")

    rs = [r for r in reports(day) if r["date"] == day]
    if rs:
        out.append(f"\n## 🗣 今日の会議で報告すること（文面は `python3 tools/tasks.py report`・画面の「次の報告」）")
        for r in rs:
            c = r["counts"]
            out.append(f"- {r['time']} {r['meeting']} → {'・'.join(r['to'])}: 完了 {c['done']}・進捗 {c['progress']}・"
                       f"待ち {c['waiting']}・期限 {c['due']}（{r['since']:%m/%d} 以降）")


    # 大枠ごとの状況
    out.append("\n## 大枠ごとの状況")
    for p in projects:
        ts = p["tasks"]
        done = sum(1 for t in ts if t.get("status") == "done")
        due = to_date(p.get("due"))
        due_s = f" / 期限 {due:%m/%d}" if due else ""
        rep_s = f" / 報告先 {'、'.join(p['report_to'])}" if p.get("report_to") else ""
        out.append(f"- {p.get('name')}（{p.get('status')}）: 完了 {done}/{len(ts)}{due_s}{rep_s}")
    return "\n".join(out)
