# tasks.py の一部: ふりかえり・週報。
#
# 単独では動かない。tasks.py が番号の順に、tasks.py と同じ名前空間に読み込む（どのファイルの関数・定数も、ほかのファイルからそのまま使える）。
# 新しい機能は、合うファイルに足すか、番号を付けた新しいファイルを足す（docs/code-structure.md）。
from __future__ import annotations

# ---------- ふりかえり（時間の使い方・見積と実績） ----------
ID_RE = re.compile(r"[A-Z][A-Z0-9]*-\d+")


def _block_kind(title: str) -> str:
    if "不参加" in title:
        return "skip"
    for k, mark in (("meeting", "🗓"), ("focus", "🎯"), ("comm", "💬")):
        if mark in title:
            return k
    return "other"


def day_stats(profile: dict, d: dt.date, hol: set, today: dt.date, now_min: int | None) -> dict:
    """その日の時間割から、集中作業・連絡・会議の時間（分）と、タスクごとの作業時間（過ぎた分だけ）を出す。
    時間割は日中に画面や Claude が書き換えるので、過去の日は「実績」として扱う。"""
    blocks = _daily_blocks(d)
    out = {"date": d, "planned": d > today, "has_daily": bool(blocks), "focus": 0, "comm": 0, "meeting": 0, "tasks": {}}
    if not blocks:
        if is_workday(d, hol):
            out["meeting"] = sum(hm(m["time"].split("-")[1]) - hm(m["time"].split("-")[0])
                                 for m in meetings_for(profile, d) if "休" not in m.get("title", ""))
        return out
    for b in blocks:
        k = _block_kind(b["title"])
        if k in ("skip", "other"):
            continue
        s_, e_ = hm(b["start"]), hm(b["end"])
        out[k] += e_ - s_
        if k == "meeting":
            continue
        el = e_ - s_ if d < today else 0 if d > today or now_min is None else max(0, min(e_, now_min) - s_)
        if el <= 0:
            continue
        ids = ID_RE.findall(b.get("task") or "") or [""]
        for i in ids:  # 1つの枠に複数のタスクがあれば等分する
            out["tasks"][i] = out["tasks"].get(i, 0) + el / len(ids)
    return out


AI_OTHER = "~"   # AI work in a folder that is not registered to any project


def _week_bands(days: list[dt.date], today: dt.date, now_min: int | None) -> dict:
    """AI work bands (tools/activity.py) for the days of a week that have passed."""
    import activity
    import codex_stats
    past = [d for d in days if d < today or (d == today and now_min is not None)]
    if not past:
        return {}
    activity.use_disk_cache(GEN / "activity_cache.json")
    try:
        return activity.days_activity(past, CLAUDE_HOME, codex_stats.codex_home(), None, work_folders(), activity_accounts())
    except Exception:
        return {}


def ai_extra(blocks: list[dict], bands: list[dict], until_min: int = 1440) -> dict:
    """Minutes of AI work that fall outside the 🎯・💬・🗓 blocks of the timetable, so the retro
    counts work done without a planned block (late nights, weekends, no timetable) without double counting.
    Returns {"min": total, "by_project": {project id or AI_OTHER: minutes}}."""
    covered: set[int] = set()
    for b in blocks or []:
        if _block_kind(b.get("title") or "") in ("focus", "comm", "meeting"):
            covered.update(range(hm(b["start"]), hm(b["end"])))
    seen: set[int] = set()
    by: dict[str, int] = {}
    for x in bands or []:
        mins = set(range(x["s"], min(x["e"], until_min))) - covered - seen
        if mins:
            seen |= mins
            k = x.get("project") or AI_OTHER
            by[k] = by.get(k, 0) + len(mins)
    return {"min": len(seen), "by_project": by}


def _est_orig(t: dict):
    return _num(t.get("estimate_orig_h")) or _num(t.get("estimate_h"))


def _plan_vs_actual(days: list[dt.date], today: dt.date, now_min: int | None, projects: list[dict],
                    bands: dict | None = None) -> dict:
    """その週の計画（時間割）と実績（AI と作業していた時間帯）の突き合わせ（tools/plan_actual.py）。過ぎた分だけ数える。"""
    import plan_actual
    past = [d for d in days if d < today or (d == today and now_min is not None)]
    if bands is None:
        bands = _week_bands(days, today, now_min)
    proj_of = {t["id"]: p["id"] for p in projects for t in p["tasks"] if t.get("id")}
    plan = on = off = 0
    by: dict[str, list[float]] = {}
    spans = []
    for d in past:
        r = plan_actual.compare_day(_daily_blocks(d), bands.get(d, []), proj_of, projects,
                                    1440 if d < today else (now_min or 0))
        plan, on, off = plan + r["plan"], on + r["on"], off + r["off"]
        for k, (a, b) in r["by_project"].items():
            v = by.setdefault(k, [0, 0])
            v[0] += a
            v[1] += b
        spans += [{**x, "date": d} for x in r["off_spans"]]
    return {"plan_h": round(plan / 60, 1), "on_h": round(on / 60, 1), "off_h": round(off / 60, 1),
            "rate": round(on / plan, 2) if plan else None,
            "by_project": [{"id": k, "plan_h": round(a / 60, 1), "actual_h": round(b / 60, 1)}
                           for k, (a, b) in sorted(by.items(), key=lambda x: -(x[1][0] + x[1][1])) if a + b >= 6],
            "off": sorted(spans, key=lambda x: -(x["e"] - x["s"]))[:8]}


def retro(today: dt.date, now: bool = False, weeks_back: int = 5) -> dict:
    """週ごとのふりかえり。actual_h はタスクごとの実績（時間割の 🎯・💬 の合計。子孫を含む）。
    factor は、完了タスクの 実績 ÷ 見積（当初見積 estimate_orig_h。無ければ estimate_h）。"""
    profile, projects = load_profile(), load_projects()
    hol = holidays(profile)
    idx = task_index(projects)
    proj_of = {t["id"]: p for p in projects for t in p["tasks"] if t.get("id")}
    now_min = dt.datetime.now().hour * 60 + dt.datetime.now().minute if now and today == dt.date.today() else (24 * 60 if not now else None)
    files = sorted(to_date(f.stem) for f in (DATA / "daily").glob("*.md") if re.fullmatch(r"\d{4}-\d{2}-\d{2}", f.stem))
    stats = {d: day_stats(profile, d, hol, today, now_min) for d in files}
    own: dict[str, float] = {}
    for st in stats.values():
        for i, m in st["tasks"].items():
            own[i] = own.get(i, 0) + m

    def total(tid, seen=()):
        return own.get(tid, 0) + sum(total(k["id"], seen + (tid,)) for k in idx.values()
                                     if k.get("parent") == tid and k["id"] not in seen)
    actual = {tid: round(total(tid) / 60, 2) for tid in idx if total(tid) > 0}

    def pairs(ts):
        # 今日完了した分は、時間割がまだ途中なので明日から数える
        return [(e, actual[t["id"]]) for t in ts for e in [_est_orig(t)]
                if e and actual.get(t["id"]) and (to_date(t.get("last_touched")) or dt.date.min) < today]
    leaf_done = [t for t in idx.values() if t.get("status") == "done" and not any(k.get("parent") == t["id"] for k in idx.values())]
    allp = pairs(leaf_done)
    this_mon = today - dt.timedelta(days=today.weekday())
    weeks = []
    for w in range(-weeks_back + 1, 1):
        mon = this_mon + dt.timedelta(days=7 * w)
        days = [mon + dt.timedelta(days=i) for i in range(7)]
        if not any(d in stats for d in days) and w != 0:
            continue
        bands = _week_bands(days, today, now_min)
        extra = {d: ai_extra(_daily_blocks(d), bands.get(d, []), 1440 if d < today else (now_min or 0)) for d in bands}
        rows = []
        for d in days:
            ai = extra.get(d, {"min": 0})["min"]
            if d.weekday() >= 5 and d not in stats and not ai:
                continue
            st = stats.get(d) or day_stats(profile, d, hol, today, now_min)
            rows.append({**{k: st[k] for k in ("date", "planned", "has_daily", "focus", "comm", "meeting")}, "ai": ai})
        bp: dict[str, float] = {}
        for d in days:
            for i, m in (stats.get(d) or {"tasks": {}})["tasks"].items():
                pid = proj_of[i]["id"] if i in proj_of else ""
                bp[pid] = bp.get(pid, 0) + m
            for k, m in extra.get(d, {"by_project": {}})["by_project"].items():
                bp[k] = bp.get(k, 0) + m
        done = [t for t in leaf_done if (to_date(t.get("last_touched")) or dt.date.min) in days]
        wp = pairs(done)
        refl = []
        for d in days:
            f = DATA / "daily" / f"{d.isoformat()}.md"
            if not f.exists():
                continue
            m = re.search(r"### ひとこと振り返り\n(.*?)(?=\n#|\Z)", f.read_text(encoding="utf-8"), re.S)
            ls = [l[2:].strip() for l in (m.group(1).splitlines() if m else []) if l.startswith("- ")]
            if ls:
                refl.append({"date": d, "lines": ls})
        # 週報の下書き
        sun, nxt = days[6], days[6] + dt.timedelta(days=7)
        sec: dict[str, list[str]] = {"完了": [], "進行中": [], "待ち": [], "来週の期限": []}
        for p in projects:
            for t in p["tasks"]:
                if t.get("status") == "dropped":
                    continue
                par = idx.get(t.get("parent") or "")
                name = f"［{p.get('short') or p.get('name')}］{t['id']} " + (f"{par.get('title', '')}／" if par else "") + str(t.get("title", ""))
                touched = to_date(t.get("last_touched")) or dt.date.min
                if t.get("status") == "done":
                    if touched in days:
                        sec["完了"].append(f"- {name}" + ("（登録なし）" if t.get("unplanned") is True else ""))
                    continue
                if t.get("status") == "waiting":
                    sec["待ち"].append(f"- {name}: {t.get('waiting_for') or '返答待ち'}")
                elif t.get("status") == "doing" and touched in days:
                    sec["進行中"].append(f"- {name}" + (f"（次: {t['next_action']}）" if t.get("next_action") else ""))
                dd = to_date(t.get("due"))
                if dd and sun < dd <= nxt:
                    sec["来週の期限"].append(f"- {name}: {dd:%m/%d}({WEEKDAYS_JA[dd.weekday()]})")
        text = [f"【週報 {mon:%m/%d}〜{days[4]:%m/%d}】"]
        for k, items in sec.items():
            if items:
                text += [f"■ {k}", *items]
        weeks.append({
            "monday": mon, "days": rows,
            "focus_h": round(sum(r["focus"] + r["ai"] for r in rows if not r["planned"]) / 60, 1),
            "ai_h": round(sum(r["ai"] for r in rows if not r["planned"]) / 60, 1),
            "comm_h": round(sum(r["comm"] for r in rows if not r["planned"]) / 60, 1),
            "meeting_h": round(sum(r["meeting"] for r in rows if not r["planned"]) / 60, 1),
            "by_project": [{"id": k, "h": round(v / 60, 1)} for k, v in sorted(bp.items(), key=lambda x: -x[1]) if v >= 3],
            "done": [{"id": t["id"], "title": t.get("title", ""), "est": _est_orig(t), "actual": actual.get(t["id"])} for t in done],
            "done_n": len([t for t in idx.values() if t.get("status") == "done" and (to_date(t.get("last_touched")) or dt.date.min) in days]),
            "factor": round(sum(a for _, a in wp) / sum(e for e, _ in wp), 2) if wp else None, "factor_n": len(wp),
            "reflections": refl, "report": "\n".join(text),
            "plan": _plan_vs_actual(days, today, now_min, projects, bands)})
    return {"as_of": today, "actual_h": actual, "weeks": weeks,
            "factor": round(sum(a for _, a in allp) / sum(e for e, _ in allp), 2) if allp else None, "factor_n": len(allp)}


# ---------- 週報（週の区切りの曜日＝profile.yaml の week_end。既定は木曜。data/weekly/YYYY-MM-DD.md＝締め日。KPT で振り返る） ----------
WEEKLY_DIR = DATA / "weekly"
AUTO_BEGIN, AUTO_END = "<!-- 自動: tasks.py weekly が更新する範囲 -->", "<!-- /自動 -->"


def week_end_index(profile: dict | None = None) -> int:
    """週の区切り（締め）の曜日の番号（月=0）。profile.yaml の week_end（mon〜sun）。既定は木曜"""
    wk = str((profile if profile is not None else load_profile()).get("week_end") or "thu")
    return WEEKDAYS.index(wk) if wk in WEEKDAYS else 3


def week_span_ja(end: dt.date) -> str:
    """週の範囲の曜日（例: 金〜木）"""
    return f"{WEEKDAYS_JA[(end.weekday() + 1) % 7]}〜{WEEKDAYS_JA[end.weekday()]}"


def weekly_end(day: dt.date) -> dt.date:
    """その日を含む週報の締め日（week_end の曜日。既定は木曜で金〜木が1週）。締め日の翌日からは次の週"""
    return day + dt.timedelta(days=(week_end_index() - day.weekday()) % 7)


def _kpt(text: str) -> dict:
    out = {}
    for key, head in (("keep", "Keep"), ("problem", "Problem"), ("try", "Try")):
        m = re.search(rf"^### {head}[^\n]*\n(.*?)(?=^#{{2,3}} |\Z)", text, re.S | re.M)
        out[key] = [re.sub(r"^\s*[-*]\s*(\[[ x]\]\s*)?", "", l).strip() for l in (m.group(1).splitlines() if m else []) if re.match(r"^\s*[-*]\s", l) and not l.strip().startswith("- （")]
    m = re.search(r"^## 前回の Try の結果\n(.*?)(?=^## |\Z)", text, re.S | re.M)
    out["prev_try"] = [{"done": l.strip().startswith("- [x]"), "text": re.sub(r"^\s*-\s*\[[ x]\]\s*", "", l).strip()} for l in (m.group(1).splitlines() if m else []) if re.match(r"^\s*-\s*\[[ x]\]", l)]
    return out


def _weekly_auto(thu: dt.date) -> str:
    """週報の自動部分（締め日 thu までの7日の実績・完了・進行中・待ち・次の期限・大枠ごとの時間）。thu は締め日（既定は木曜）"""
    profile, projects = load_profile(), load_projects()
    hol = holidays(profile)
    today = dt.date.today()
    now_min = dt.datetime.now().hour * 60 + dt.datetime.now().minute
    days = [thu - dt.timedelta(days=6 - i) for i in range(7)]
    idx = task_index(projects)
    proj_of = {t["id"]: p for p in projects for t in p["tasks"] if t.get("id")}
    f = c = m = 0
    bp: dict[str, float] = {}
    bands = _week_bands(days, today, now_min)
    pname = {p["id"]: p.get("short") or p.get("name") for p in projects}
    for d in days:
        if d > today:
            continue
        ex = ai_extra(_daily_blocks(d), bands.get(d, []), 1440 if d < today else now_min)
        if d.weekday() >= 5 and not (DATA / "daily" / f"{d.isoformat()}.md").exists() and not ex["min"]:
            continue
        st = day_stats(profile, d, hol, today, now_min)
        f, c, m = f + st["focus"] + ex["min"], c + st["comm"], m + st["meeting"]
        for i, mins in st["tasks"].items():
            pr = proj_of.get(i)
            k = (pr.get("short") or pr.get("name")) if pr else "タスクなし"
            bp[k] = bp.get(k, 0) + mins
        for pid, mins in ex["by_project"].items():
            k = pname.get(pid) or "登録外のフォルダ"
            bp[k] = bp.get(k, 0) + mins
    nxt_end = thu + dt.timedelta(days=7)
    due_key = f"次の1週間の期限（{week_span_ja(thu)}）"
    sec = {"完了": [], "進行中": [], "待ち": [], due_key: []}
    for pr in projects:
        for t in pr["tasks"]:
            if t.get("status") == "dropped":
                continue
            par = idx.get(t.get("parent") or "")
            name = f"［{pr.get('short') or pr.get('name')}］`{t['id']}` " + (f"{par.get('title', '')}／" if par else "") + str(t.get("title", ""))
            touched = to_date(t.get("last_touched")) or dt.date.min
            if t.get("status") == "done":
                if touched in days:
                    sec["完了"].append(f"- {name}" + ("（登録なし）" if t.get("unplanned") is True else ""))
                continue
            if t.get("status") == "waiting":
                sec["待ち"].append(f"- {name}: {t.get('waiting_for') or '返答待ち'}")
            elif t.get("status") == "doing" and touched in days:
                sec["進行中"].append(f"- {name}" + (f"（次: {t['next_action']}）" if t.get("next_action") else ""))
            dd = to_date(t.get("due"))
            if dd and thu < dd <= nxt_end:
                sec[due_key].append(f"- {dd:%m/%d}({WEEKDAYS_JA[dd.weekday()]}) {name}")
    sec[due_key].sort()
    n = sum(x.endswith("（登録なし）") for x in sec["完了"])
    extra = f"（うち登録なし {n}件）" if n else ""
    out = [AUTO_BEGIN, "## 数字で見る", "",
           "| 集中作業 | 連絡 | 会議 | 完了 |", "|---|---|---|---|",
           f"| {round(f / 60, 1)}h | {round(c / 60, 1)}h | {round(m / 60, 1)}h | {len(sec['完了'])}件{extra} |", ""]
    if bp:
        out += ["| 大枠 | 時間（集中＋連絡） |", "|---|---|"] + [f"| {k} | {round(v / 60, 1)}h |" for k, v in sorted(bp.items(), key=lambda x: -x[1]) if v >= 6] + [""]
    for k, items in sec.items():
        out += [f"## {k}", ""] + (items or ["- なし"]) + [""]
    out.append(AUTO_END)
    return "\n".join(out)


def weekly_path(thu: dt.date) -> Path:
    return WEEKLY_DIR / f"{thu.isoformat()}.md"


def weekly_make(thu: dt.date) -> tuple[Path, bool]:
    """週報を作る（あれば自動部分だけ更新し、KPT・前回の Try の結果・メモは残す）。(パス, 新規か)"""
    WEEKLY_DIR.mkdir(parents=True, exist_ok=True)
    f = weekly_path(thu)
    auto = _weekly_auto(thu)
    if f.exists():
        t = f.read_text(encoding="utf-8")
        if AUTO_BEGIN in t and AUTO_END in t:
            t = t[:t.index(AUTO_BEGIN)] + auto + t[t.index(AUTO_END) + len(AUTO_END):]
            f.write_text(t, encoding="utf-8")
        return f, False
    fri = thu - dt.timedelta(days=6)
    prev = sorted(p for p in WEEKLY_DIR.glob("*.md") if p.stem < thu.isoformat())
    prev_try = _kpt(prev[-1].read_text(encoding="utf-8"))["try"] if prev else []
    head = [f"# 週報 {fri:%m/%d}({WEEKDAYS_JA[fri.weekday()]})〜{thu:%m/%d}({WEEKDAYS_JA[thu.weekday()]})", "",
            f"> 作成: {dt.date.today():%m/%d}（{WEEKDAYS_JA[thu.weekday()]}曜＝週の区切りに /weekly）。「数字で見る」〜「期限」は自動、KPT は本人と相談して書く", ""]
    body = ["## 前回の Try の結果", ""] + ([f"- [ ] {x}" for x in prev_try] or ["- （前回の Try なし）"]) + ["",
            auto, "",
            "## KPT", "",
            "### Keep（よかった・続けること）", "", "- （未記入）", "",
            "### Problem（困った・うまくいかなかったこと）", "", "- （未記入）", "",
            "### Try（次の1週間で試すこと）", "", "- （未記入）", "",
            "## メモ", ""]
    f.write_text("\n".join(head + body) + "\n", encoding="utf-8")
    return f, True


def list_weekly() -> list[dict]:
    out = []
    for f in sorted(WEEKLY_DIR.glob("*.md"), reverse=True) if WEEKLY_DIR.exists() else []:
        if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", f.stem):
            continue
        t = f.read_text(encoding="utf-8")
        out.append({"date": f.stem, "path": str(f), "text": t, "kpt": _kpt(t)})
    return out


def weekly_words(end: dt.date) -> str:
    """What the person wrote to the AI in the week, for the talk about Keep, Problem and Try (tools/own_words.py)."""
    import codex_stats
    import own_words
    start = end - dt.timedelta(days=6)
    claude, codex = [CLAUDE_HOME], [codex_stats.codex_home()]
    for kind, home, _ in activity_accounts():
        (claude if kind == "claude" else codex).append(Path(home))
    text = own_words.digest(own_words.collect(start, end, claude, codex))
    return f"# 本人がチャットに書いた言葉 {start:%m/%d}〜{end:%m/%d}\n\n" + (text or "（記録なし）")


def weekly_facts(today: dt.date) -> list[dict]:
    """What happened in this week and in the one that closed last, for the weeks without a report file.
    The screen shows it right away. Nothing is written: the file is made when the person reviews the week."""
    end = weekly_end(today)
    out = []
    for e in (end, end - dt.timedelta(days=7)):
        if not weekly_path(e).exists():
            text = _weekly_auto(e).replace(AUTO_BEGIN, "").replace(AUTO_END, "").strip()
            out.append({"date": e.isoformat(), "text": text})
    return out


def factor_text(f, n) -> str:
    if not f:
        return "見積と実績を比べられる完了タスクがまだ無い"
    tend = "ほぼ見積どおり" if 0.9 <= f <= 1.1 else f"見積より約{round((f - 1) * 100)}%多くかかる傾向" if f > 1 else f"見積より約{round((1 - f) * 100)}%早く終わる傾向"
    return f"実績 ÷ 見積 = ×{f}（完了 {n}件。{tend}）"


def _proj_label(pid: str) -> str:
    if pid == "*":
        return "（大枠を決めていない作業の枠）"
    p = next((x for x in load_projects() if x["id"] == pid), None)
    return (p.get("short") or p.get("name")) if p else "登録外のフォルダ"


def retro_text(day: dt.date) -> str:
    r = retro(dt.date.today(), now=True)
    mon = day - dt.timedelta(days=day.weekday())
    w = next((x for x in r["weeks"] if x["monday"] == mon), None)
    if not w:
        return f"{mon} の週の記録（daily）がありません（直近{len(r['weeks'])}週ぶんだけ集計します）"
    out = [f"# ふりかえり {mon:%m/%d} の週", "",
           f"- 集中作業 {w['focus_h']}h（うち時間割の枠の外で AI と作業 {w['ai_h']}h）／ 連絡 {w['comm_h']}h ／ 会議 {w['meeting_h']}h ／ 完了 {w['done_n']}件",
           f"- 見積の精度（この週）: {factor_text(w['factor'], w['factor_n'])}",
           f"- 見積の精度（全期間）: {factor_text(r['factor'], r['factor_n'])}", "", "| 日 | 集中 | うち AI | 連絡 | 会議 |", "|---|---|---|---|---|"]
    for d in w["days"]:
        out.append(f"| {d['date']:%m/%d}({WEEKDAYS_JA[d['date'].weekday()]}){'（予定）' if d['planned'] else ''} | "
                   f"{round((d['focus'] + d['ai']) / 60, 1)}h | {round(d['ai'] / 60, 1)}h | {round(d['comm'] / 60, 1)}h | {round(d['meeting'] / 60, 1)}h |")
    pv = w.get("plan") or {}
    if pv.get("plan_h") or pv.get("off_h"):
        rate = f"{round(pv['rate'] * 100)}%" if pv.get("rate") is not None else "—"
        out += ["", f"## 計画と実績（AI と作業していた時間から）",
                f"- 計画どおり {rate}（計画の作業 {pv['plan_h']}h のうち、その大枠の作業をしていた {pv['on_h']}h）／ 計画外の作業 {pv['off_h']}h"]
        if pv["by_project"]:
            out += ["", "| 大枠 | 計画 | 実績 |", "|---|---|---|"]
            out += [f"| {_proj_label(x['id'])} | {x['plan_h']}h | {x['actual_h']}h |" for x in pv["by_project"]]
        if pv["off"]:
            out += ["", "計画外の主な時間:"]
            out += [f"- {x['date']:%m/%d} {x['s'] // 60:02d}:{x['s'] % 60:02d}–{x['e'] // 60:02d}:{x['e'] % 60:02d} "
                    f"予定「{x['block'] or '時間割なし'}」→ {_proj_label(x['project'])}" for x in pv["off"]]
    if w["done"]:
        out += ["", "| 完了タスク | 見積 | 実績 |", "|---|---|---|"]
        out += [f"| {t['id']} {t['title']} | {str(t['est']) + 'h' if t['est'] else '-'} | {str(t['actual']) + 'h' if t['actual'] else '-'} |" for t in w["done"]]
    return "\n".join(out + ["", w["report"]])
