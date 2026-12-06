# tasks.py の一部: 習慣の記録（ウォーキング・読書など、タスクではない生活の枠を、時間割から数える）。
#
# 単独では動かない。tasks.py が番号の順に、tasks.py と同じ名前空間に読み込む（どのファイルの関数・定数も、ほかのファイルからそのまま使える）。
# 新しく入力するものは無い。profile.yaml の habits に名前（と、題に含む言葉）を書くと、daily の時間割の枠から、
# やった日・時間・連続を出す（ふりかえりの画面・`tasks.py habits`）。見積と実績と同じく、過ぎた枠を「やった」として扱うので、
# やらなかった日は時間割からその枠を消す（または「不参加」を付ける）。
from __future__ import annotations

HABIT_DAYS = 56   # さかのぼって数える日数（8週）


def load_habits(profile: dict | None = None) -> list[dict]:
    """profile.yaml の habits を整える: [{name, match: [言葉…], per_week: 目標の日数 or None}]。
    書き方: `- ウォーキング` か `- {name: 読書, match: [読書, 本を読む], per_week: 5}`"""
    out = []
    for h in (profile if profile is not None else load_profile()).get("habits") or []:
        if isinstance(h, str):
            h = {"name": h}
        name = str((h or {}).get("name") or "").strip()
        if not name:
            continue
        m = h.get("match") or [name]
        pw = _num(h.get("per_week"))
        out.append({"name": name, "match": [str(x) for x in ([m] if isinstance(m, str) else m) if str(x).strip()],
                    "per_week": int(pw) if pw and 1 <= pw <= 7 else None})
    return out


def habits(today: dt.date, now_min: int | None = None) -> dict:
    """習慣ごとの記録。days: {日付: {min, planned}}（枠のある日だけ。planned＝まだ終わっていない枠だけの日）。
    week: 今週（月〜日）のやった日数と分。streak: 今日（まだなら昨日）まで続いている日数。
    week_streak: per_week があるとき、目標を満たした週が先週まで何週続いているか（今週が達成済みなら今週も数える）"""
    items = load_habits()
    if not items:
        return {"as_of": today, "items": []}
    if now_min is None:
        now_min = dt.datetime.now().hour * 60 + dt.datetime.now().minute
    first = today - dt.timedelta(days=HABIT_DAYS - 1)
    first -= dt.timedelta(days=first.weekday())   # 週の頭（月曜）から
    days = [first + dt.timedelta(days=i) for i in range((today - first).days + 1 + (6 - today.weekday()))]
    blocks = {d: [b for b in _daily_blocks(d) if "不参加" not in b["title"]] for d in days}
    this_mon = today - dt.timedelta(days=today.weekday())
    out = []
    for h in items:
        rec: dict[dt.date, dict] = {}
        for d in days:
            done = plan = 0
            for b in blocks[d]:
                if not any(w in b["title"] for w in h["match"]):
                    continue
                s_, e_ = hm(b["start"]), hm(b["end"])
                if d < today or (d == today and now_min >= e_):
                    done += e_ - s_
                else:
                    plan += e_ - s_
            if done or plan:
                rec[d] = {"min": done or plan, "planned": not done}
        did = lambda d: d in rec and not rec[d]["planned"]
        streak, d = 0, today if did(today) else today - dt.timedelta(days=1)
        while did(d):
            streak, d = streak + 1, d - dt.timedelta(days=1)
        week_n = lambda mon: sum(did(mon + dt.timedelta(days=i)) for i in range(7))
        week_streak = None
        if h["per_week"]:
            week_streak, mon = 0, this_mon if week_n(this_mon) >= h["per_week"] else this_mon - dt.timedelta(days=7)
            while mon >= first and week_n(mon) >= h["per_week"]:
                week_streak, mon = week_streak + 1, mon - dt.timedelta(days=7)
        out.append({**h, "days": {d.isoformat(): v for d, v in rec.items()},
                    "week": {"n": week_n(this_mon), "min": sum(rec[d]["min"] for d in rec if d >= this_mon and did(d))},
                    "streak": streak, "week_streak": week_streak})
    return {"as_of": today, "items": out}


def habits_text(today: dt.date) -> str:
    r = habits(today)
    if not r["items"]:
        return "習慣が未設定です。profile.yaml の habits に、時間割の題に含む言葉を書きます（例: habits: [ウォーキング, {name: 読書, per_week: 5}]）"
    mon = today - dt.timedelta(days=today.weekday())
    out = [f"習慣（今週 {mon:%m/%d}〜。時間割の過ぎた枠から）"]
    for h in r["items"]:
        marks = ""
        for i in range(7):
            v = h["days"].get((mon + dt.timedelta(days=i)).isoformat())
            marks += "●" if v and not v["planned"] else "○" if v else "・"
        goal = f"/{h['per_week']}" if h["per_week"] else ""
        keep = f"・目標達成 {h['week_streak']}週連続" if h["week_streak"] else f"・{h['streak']}日連続" if h["streak"] > 1 else ""
        out.append(f"- {h['name']}: {marks}  {h['week']['n']}{goal}日・{round(h['week']['min'] / 60, 1)}h{keep}")
    out.append("（●＝やった ○＝予定 ・＝なし。月〜日）")
    return "\n".join(out)
