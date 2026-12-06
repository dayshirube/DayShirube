# tasks.py の一部: 計画とタスクの食い違いの検出（tasks.py drift・summary・check・編集後のフック）。
#
# 単独では動かない。tasks.py が番号の順に、tasks.py と同じ名前空間に読み込む（どのファイルの関数・定数も、ほかのファイルからそのまま使える）。
# 新しい機能は、合うファイルに足すか、番号を付けた新しいファイルを足す（docs/code-structure.md）。
#
# 時間割（data/daily/）は計画を作った時点のタスクの状態で書かれる。その後に棚卸・メモなどでタスクの方針が変わっても、
# 時間割は自動では直らない。ここでは、そのずれを機械的に見つけて警告する（直すのは /morning・/review・本人）。
from __future__ import annotations

DRIFT_IGNORE_TAGS = ("[作業]", "[定常]")   # 作業の記録・定常の生成は方針の変更ではないので見ない
_TASK_ID_RE = re.compile(r"\b[A-Z][A-Z0-9]*-\d+\b")
_MD_RE = re.compile(r"(?<!\d)(\d{1,2})/(\d{1,2})(?!\d)")


def _md_date(m: int, d: int, base: dt.date) -> dt.date | None:
    """「11/24」を base の年の日付にする。base より先なら前の年（12月の計画の1月分など）。"""
    try:
        x = dt.date(base.year, m, d)
    except ValueError:
        return None
    return x.replace(year=x.year - 1) if x > base else x


def plan_made_date(path: Path, day: dt.date) -> dt.date:
    """時間割を最後に作った・直した日。冒頭の「> 計画: …」と「## 変更履歴」の日付の最大。日付が無ければその日。"""
    text = path.read_text(encoding="utf-8")
    dates = [day if "当日" in (meta := next((l for l in text.splitlines() if l.startswith("> 計画")), "")) else None]
    dates += [_md_date(int(a), int(b), day) for a, b in _MD_RE.findall(meta)]
    m = re.search(r"^## 変更履歴\n(.*?)(?=^## |\Z)", text, re.S | re.M)
    for l in (m.group(1).splitlines() if m else []):
        if not l.startswith("- ") or l.startswith("- （"):
            continue
        md = _MD_RE.match(l[2:].strip())
        dates.append(_md_date(int(md.group(1)), int(md.group(2)), day) if md else day)  # 「11:55 本人より」は当日
    dates = [d for d in dates if d]
    return max(dates) if dates else day


def plan_drift(today: dt.date | None = None, now: str | None = None, days: list[dt.date] | None = None) -> list[str]:
    """今日以降の時間割と、タスクの今の状態の食い違いを、1件1行の文で返す。
    now（"HH:MM"）を渡すと、今日の枠のうち終わったものは見ない（過ぎた枠はもう直せない）。"""
    today = today or dt.date.today()
    projects = load_projects()
    idx = task_index(projects)
    out = []
    if days is None:
        days = sorted(d for f in (DATA / "daily").glob("*.md")
                      if re.fullmatch(r"\d{4}-\d{2}-\d{2}", f.stem) and (d := dt.date.fromisoformat(f.stem)) >= today)
    for day in days:
        path = DATA / "daily" / f"{day.isoformat()}.md"
        if not path.exists():
            continue
        made = plan_made_date(path, day)
        per_task = {}   # タスクID → 枠の一覧（同じタスクの警告は1行にまとめる）
        for b in parse_daily(path)["blocks"]:
            if day == today and now and b["end"] <= now:
                continue
            for tid in _TASK_ID_RE.findall(b.get("task") or ""):
                per_task.setdefault(tid, []).append(b)
        label = f"{day:%m/%d}({WEEKDAYS_JA[day.weekday()]})"
        for tid, bs in per_task.items():
            slots = "・".join(f"{b['start']}「{b['title']}」" for b in bs)
            t = idx.get(tid)
            if not t:
                out.append(f"{label} {slots}: タスク {tid} が見つからない（ID の打ち間違いか、消したタスク）")
                continue
            work = [b for b in bs if not b["title"].startswith("🗓")]   # 会議の枠は、完了したタスクを報告するのに使う
            if t.get("status") in ("done", "dropped"):
                if not work:
                    continue
                slots = "・".join(f"{b['start']}「{b['title']}」" for b in work)
                st = "完了" if t["status"] == "done" else "中止"
                out.append(f"{label} {slots}: {tid} は{st}済み。枠を外すか、別のタスクに替える")
                continue
            changes = [l for l in t.get("log") or []
                       if (d := _safe_date(l.get("date"))) and d > made
                       and not str(l.get("note") or "").startswith(DRIFT_IGNORE_TAGS)]
            if changes:
                last = changes[-1]
                note = str(last.get("note") or "").replace("\n", " ")
                out.append(f"{label} {slots}: {tid} は計画（{made:%m/%d}）の後に方針が変わった"
                           f"（{_safe_date(last.get('date')):%m/%d} {note[:60]}{'…' if len(note) > 60 else ''}）。"
                           f"今の次の一手「{t.get('next_action') or '（なし）'}」に合わせて枠と一手を見直す")
    out += duplicate_open_tasks(projects)
    return out


def _safe_date(v):
    try:
        return to_date(v)
    except Exception:
        return None


def duplicate_open_tasks(projects=None) -> list[str]:
    """同じ大枠に、同じ題名の未完了タスクが2つ以上ある（定常タスクの生成と手で足したものの重複など）。"""
    out = []
    for p in projects if projects is not None else load_projects():
        seen = {}
        for t in p["tasks"]:
            if t.get("status") in ("done", "dropped") or not t.get("title"):
                continue
            seen.setdefault(re.sub(r"\s+", "", str(t["title"])), []).append(t["id"])
        for title, ids in seen.items():
            if len(ids) > 1:
                out.append(f"{p['id']}: {' と '.join(ids)} が同じ題名「{title}」で未完了（重複なら片方を中止にする）")
    return out


def drift_text(today: dt.date | None = None, now: str | None = None, days=None) -> str:
    ws = plan_drift(today, now, days)
    return "\n".join(f"- {w}" for w in ws)
