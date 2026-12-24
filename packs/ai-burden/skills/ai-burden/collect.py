#!/usr/bin/env python3
"""Sums up what each AI turn cost the person, for the "ai-burden" pack.

  python3 -B collect.py [--workspace DIR] [--report [DAYS]]

Reads .bridge/attention.sqlite3 (written by DayShirube while the measurement is on) and never changes it. Writes numbers and
the names of chats to data/pack-store/ai-burden/group-stats/latest.json. Nothing is sent anywhere.

Also writes group-stats/points.json (numbers of every measured turn of 90 days, for the screen's charts) and
group-stats/chats.json for other packs: {"v": 1, "at": ..., "chats": {chat id: {"n", "seconds", "backs", "burden"}}}.

Burden of a turn = seconds the person spent on it + 120 seconds for each time it called them back.
"""
from __future__ import annotations

import argparse
from collections import Counter, defaultdict
import datetime as dt
import json
import math
import os
from pathlib import Path
import sqlite3
import statistics as st
import tempfile

from costs import turn_costs
import study
import work

PACK = "ai-burden"
CALL_BACK = 120          # Seconds one call-back is worth
CAPS = (30, 60, 120)     # Seconds counted after the last action; 60 is the rule
SPANS = (7, 14, 30, 90)
MIN_CHATS = 8            # Fewer chats than this give no usable range
LENGTHS = ((60, "1分まで"), (300, "1〜5分"), (900, "5〜15分"), (math.inf, "15分より長い"))
GAPS = (15, 30, 60, 120)
RECENT = 200
POINTS = 3500            # One stored record may hold 256 KB
BLOCK = 20 * 60          # A stretch without the AI counts as a block from here (D-125, D-126)
BONUS = 0.5              # Points for each minute beyond it


def read_json(path, default):
    try:
        return json.loads(Path(path).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return default


def write_json(path: Path, value) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile("w", encoding="utf-8", dir=path.parent, delete=False, suffix=".part") as fh:
        json.dump(value, fh, ensure_ascii=False, separators=(",", ":"))
    os.replace(fh.name, path)


def query(ws: Path, sql: str) -> list[dict]:
    path = ws / ".bridge/attention.sqlite3"
    if not path.is_file():
        return []
    db = sqlite3.connect(f"{path.resolve().as_uri()}?mode=ro", uri=True, timeout=5)
    try:
        db.row_factory = sqlite3.Row
        return [dict(r) for r in db.execute(sql)]
    except sqlite3.OperationalError as e:
        if "no such table" in str(e):
            return []
        raise
    finally:
        db.close()


def chat_names(ws: Path) -> tuple[dict, dict]:
    """Titles by id, and every id a chat has used (a chat can go on in a new transcript)."""
    out, ids = {}, {}
    for s in read_json(ws / "data/chat_sessions.json", []):
        name = s.get("custom_title") or s.get("title")
        same = [i for i in (s.get("id"), *(x.get("id") for x in s.get("segments") or [] if isinstance(x, dict))) if i]
        for sid in same:
            ids[sid] = same
            if name:
                out[sid] = name
    return out, ids


def measured(r: dict) -> bool:
    return not r["voice"] and r["ended"] is not None and r["read_120"] + r["compose_120"] > 0


def screen(r: dict, cap: int = 60) -> float:
    return r[f"read_{cap}"] + r[f"compose_{cap}"]


def seconds(r: dict, cap: int = 60) -> float:
    return screen(r, cap) + (r["outside"] or 0)


def burden(r: dict) -> float:
    return seconds(r) + CALL_BACK * r["call_backs"]


def day_of(r: dict) -> dt.date:
    return dt.datetime.fromtimestamp(r["started"]).date()


def spread(rows: list[dict]) -> dict:
    """Mean burden and its 95% range. Turns of one chat resemble each other, so chats are the units, not turns."""
    chats = defaultdict(list)
    for r in rows:
        chats[r["chat"]].append(burden(r))
    n, g = len(rows), len(chats)
    m = sum(map(sum, chats.values())) / n
    out = {"n": n, "chats": g, "mean": round(m, 1)}
    if g > 1:
        var = sum((sum(v) - m * len(v)) ** 2 for v in chats.values()) * g / (g - 1) / n ** 2
        out["unit_var"] = var * g   # variance one chat contributes: tells how many chats a comparison needs
        if g >= MIN_CHATS:
            half = 1.96 * math.sqrt(var)
            out.update(low=round(max(0, m - half), 1), high=round(m + half, 1))
    return out


def basics(rows: list[dict]) -> dict:
    used = [r for r in rows if measured(r)]
    out = {"runs": len(rows), "n": len(used), "voice": sum(bool(r["voice"]) for r in rows),
           "days": len({day_of(r) for r in used})}
    if used:
        k = len(used)
        out.update(burden=round(st.mean(map(burden, used)), 1), median=round(st.median(map(burden, used)), 1),
                   read=round(st.mean(r["read_60"] for r in used), 1), compose=round(st.mean(r["compose_60"] for r in used), 1),
                   outside=round(sum(r["outside"] or 0 for r in used) / k, 1), backs=sum(r["call_backs"] for r in used),
                   total=round(sum(map(seconds, used))), near=sum(r["near_returns"] for r in used))
    return out


def groups(rows: list[dict]) -> list[list]:
    """Sums per chat, [chat, turns, seconds, call-backs, dollars or None]: enough for the screen to try other weights."""
    sums, number = {}, {}
    for r in rows:
        chat = number.setdefault(r["chat"], len(number))
        g = sums.setdefault((chat, r["usd"] is None), [chat, 0, 0.0, 0, None if r["usd"] is None else 0.0])
        g[1] += 1
        g[2] += seconds(r)
        g[3] += r["call_backs"]
        if r["usd"] is not None:
            g[4] += r["usd"]
    return [[g[0], g[1], round(g[2], 1), g[3], None if g[4] is None else round(g[4], 4)] for g in sums.values()]


def free_days(stretches: list[dict]) -> list[dict]:
    """How the day was cut up by chats: breaks of 20 minutes or more between the first and the last use of a day."""
    per = defaultdict(list)
    for s in stretches:
        a, end = dt.datetime.fromtimestamp(s["since"]), dt.datetime.fromtimestamp(s["until"])
        while a < end:
            midnight = dt.datetime.combine(a.date() + dt.timedelta(days=1), dt.time())
            stop = min(end, midnight)
            zero = dt.datetime.combine(a.date(), dt.time())
            per[a.date()].append((round((a - zero).total_seconds()), round((stop - zero).total_seconds())))
            a = stop
    out = []
    for day, busy in sorted(per.items()):
        gaps = [b[0] - a[1] for a, b in zip(busy, busy[1:])]
        blocks = [g for g in gaps if g >= BLOCK]
        out.append({"day": day.isoformat(), "busy": busy, "used": sum(b - a for a, b in busy), "blocks": len(blocks),
                    "longest": max(gaps, default=0), "points": round(sum(g - BLOCK for g in blocks) / 60 * BONUS, 1)})
    return out


def by_model(rows: list[dict]) -> tuple[list[dict], dict | None]:
    models = defaultdict(list)
    for r in rows:
        models[(r["agent"] or "", r["model"] or "")].append(r)
    out = []
    for (agent, model), items in models.items():
        paid = [r["usd"] for r in items if r["usd"] is not None]
        out.append({"groups": groups(items), "usd": round(st.mean(paid), 3) if paid else None, "paid": len(paid), "agent": agent, "model": model, **spread(items), "seconds": round(st.mean(map(seconds, items)), 1),
                    "backs": round(st.mean(r["call_backs"] for r in items), 3)})
    out.sort(key=lambda x: x["mean"])
    known = [x for x in out if "low" in x]
    verdict = None
    if len(known) > 1:
        a, b = known[0], known[1]   # the lightest against the next one
        diff = b["mean"] - a["mean"]
        half = 1.96 * math.sqrt(a["unit_var"] / a["chats"] + b["unit_var"] / b["chats"])
        verdict = {"best": [a["agent"], a["model"]], "next": [b["agent"], b["model"]], "diff": round(diff, 1),
                   "low": round(diff - half, 1), "high": round(diff + half, 1), "clear": diff > half}
    return out, verdict


def needed(rows: list[dict]) -> list[dict] | None:
    """Chats each AI needs before a difference of so many seconds shows (80% power, 5% two-sided)."""
    s = spread(rows)
    if s["chats"] < MIN_CHATS:
        return None
    return [{"gap": g, "chats": max(MIN_CHATS, math.ceil((1.96 + 0.84) ** 2 * 2 * s["unit_var"] / g ** 2))} for g in GAPS]


def by_length(rows: list[dict]) -> list[dict]:
    out, low = [], 0
    for top, name in LENGTHS:
        items = [r for r in rows if low <= r["ended"] - r["started"] < top]
        out.append({"name": name, "n": len(items), "backs": sum(r["call_backs"] for r in items),
                    "called": sum(r["call_backs"] > 0 for r in items)})
        low = top
    return out


def by_chat(rows: list[dict], titles: dict) -> list[dict]:
    chats = defaultdict(list)
    for r in rows:
        chats[r["chat"]].append(r)
    out = [{"title": titles.get(c) or "（名前の無い会話）", "n": len(v), "seconds": round(sum(map(seconds, v))),
            "backs": sum(r["call_backs"] for r in v), "burden": round(sum(map(burden, v))),
            "models": [m for m, _ in Counter(r["model"] or r["agent"] or "" for r in v).most_common(2)]} for c, v in chats.items()]
    return sorted(out, key=lambda x: -x["burden"])[:8]


def rules(rows: list[dict]) -> dict:
    """The same turns under other limits, to see whether the rule itself decides the answer."""
    return {"caps": [{"cap": c, "mean": round(st.mean(seconds(r, c) for r in rows), 1)} for c in CAPS],
            "aways": [{"min": m, "backs": sum(r[k] for r in rows)} for m, k in ((1, "back_60"), (2, "call_backs"), (5, "back_300"))],
            "near": sum(r["near_returns"] for r in rows), "asked": sum(r["asked"] for r in rows),
            "answered": sum(r["outside"] is not None for r in rows), "outside_yes": sum((r["outside"] or 0) > 0 for r in rows)}


def span(rows: list[dict], days: int, today: dt.date, titles: dict, asked: list[dict]) -> dict:
    first = today - dt.timedelta(days=days - 1)
    prev = first - dt.timedelta(days=days)
    now = [r for r in rows if first <= day_of(r) <= today]
    used = [r for r in now if measured(r)]
    out = {"now": basics(now), "before": basics([r for r in rows if prev <= day_of(r) < first]),
           "work": work.summary([r for r in asked if first <= dt.date.fromtimestamp(r["at"]) <= today])}
    per = defaultdict(list)
    for r in used:
        per[day_of(r)].append(r)
    out["daily"] = [{"day": d.isoformat(), "n": len(per[d]), "seconds": round(sum(map(seconds, per[d]))), "backs": sum(r["call_backs"] for r in per[d])}
                    for d in (first + dt.timedelta(days=i) for i in range(days))]
    if used:
        models, verdict = by_model(used)
        for m in models:
            m.pop("unit_var", None)
        out.update(models=models, verdict=verdict, needed=needed(used), lengths=by_length(used), chats=by_chat(used, titles), rules=rules(used))
    return out


def share(rows: list[dict]) -> dict:
    out = defaultdict(lambda: {"n": 0, "seconds": 0, "backs": 0, "burden": 0})
    for r in filter(measured, rows):
        c = out[r["chat"]]
        c["n"], c["seconds"], c["backs"], c["burden"] = c["n"] + 1, c["seconds"] + seconds(r), c["backs"] + r["call_backs"], c["burden"] + burden(r)
    return {k: {f: round(x) for f, x in v.items()} for k, v in out.items()}


def points(rows: list[dict], today: dt.date) -> dict:
    """Every measured turn as numbers: [started, model, chat, run seconds, reading, writing, outside, call-backs, dollars or None]."""
    first = today - dt.timedelta(days=SPANS[-1] - 1)
    used, models, number = [r for r in rows if measured(r) and day_of(r) >= first][-POINTS:], {}, {}
    out = [[round(r["started"]), models.setdefault((r["agent"] or "", r["model"] or ""), len(models)), number.setdefault(r["chat"], len(number)),
            round(r["ended"] - r["started"]), round(r["read_60"]), round(r["compose_60"]), r["outside"] or 0, r["call_backs"],
            None if r["usd"] is None else round(r["usd"], 3)] for r in used]
    return {"models": [list(m) for m in models], "rows": out}


def collect(ws: Path, now: dt.datetime | None = None) -> tuple[dict, dict, dict]:
    now = now or dt.datetime.now().astimezone()
    rows, (titles, ids) = query(ws, "SELECT * FROM turns ORDER BY started"), chat_names(ws)
    paid = turn_costs(ws, rows, ids, read_json, write_json)
    for r in rows:
        r["usd"] = paid.get(r["job"])
    labels = read_json(ws / f"data/pack-store/{PACK}.json", {}).get("labels") or {}
    judged = {w["job"]: w for w in query(ws, "SELECT * FROM work")}
    asked = work.requests([{**r, "ok": measured(r), "spent": seconds(r), "backs": r["call_backs"]} for r in rows], judged, labels)
    said = lambda r: dict(zip(("role", "kind"), work.label(judged.get(r["job"]), labels.get(r["job"]))), judged=bool(judged.get(r["job"]) and judged[r["job"]]["role"] and not judged[r["job"]]["pressed"]),
                          by=(judged.get(r["job"]) or {}).get("chosen_by"), chance=(judged.get(r["job"]) or {}).get("chance"))
    recent = [{**said(r), "fixed": r["job"] in labels, "job": r["job"], "chat": ids.get(r["chat"], [r["chat"]])[0], "title": titles.get(r["chat"]) or "（名前の無い会話）", "agent": r["agent"] or "", "model": r["model"] or "",
               "at": round(r["started"]), "ran": round(r["ended"] - r["started"]) if r["ended"] else None, "read": round(r["read_60"]),
               "compose": round(r["compose_60"]), "outside": r["outside"], "backs": r["call_backs"], "near": r["near_returns"],
               "usd": r["usd"], "ok": measured(r), "voice": bool(r["voice"])} for r in reversed(rows[-RECENT:])]
    at = now.isoformat(timespec="seconds")
    return {"v": 1, "at": at, "on": read_json(ws / ".bridge/attention.json", {}).get("on") is True,
            "since": day_of(rows[0]).isoformat() if rows else None,
            "spans": {str(d): span(rows, d, now.date(), titles, asked) for d in SPANS}, "checked": work.checked(judged, labels), "turns": recent,
            "free": free_days(query(ws, "SELECT * FROM busy ORDER BY since"))}, {"v": 1, "at": at, "chats": share(rows)}, {"v": 1, "at": at, **points(rows, now.date())}


def clock(sec: float) -> str:
    sec = round(sec)
    return f"{sec // 60}分{sec % 60:02d}秒" if sec >= 60 else f"{sec}秒"


def lightest(models: list[dict], weight: int) -> str:
    return min(models, key=lambda m: m["seconds"] + weight * m["backs"])["model"]


def report(data: dict, days: int, checks: dict) -> str:
    s = data["spans"][str(days)]
    a, b = s["now"], s["before"]
    out = [f"計測: {'オン' if data['on'] else 'オフ'}・記録の始まり {data['since'] or 'なし'}・直近{days}日",
           f"AI の実行 {a['runs']}回・測れた {a['n']}回（音声で除いた {a['voice']}回）・記録のある日 {a['days']}日"]
    if not a["n"]:
        return "\n".join(out + ["測れた送信がまだありません"])
    out.append(f"1回の負担 平均 {clock(a['burden'])}（中央値 {clock(a['median'])}）= 読む {clock(a['read'])}＋書く {clock(a['compose'])}＋画面の外 {clock(a['outside'])}"
               f"＋割り込み {clock(CALL_BACK * a['backs'] / a['n'])}")
    out.append(f"割り込み 合計 {a['backs']}回・負担に数えない移動 {a['near']}回・本人の時間 合計 {clock(a['total'])}")
    out.append(f"前の{days}日: 平均 {clock(b['burden'])}・割り込み {b['backs']}回・測れた {b['n']}回" if b["n"] else f"前の{days}日: 記録なし（比べられない）")
    out.append("\nモデル別（負担の小さい順。95%の範囲は会話を単位に計算）")
    for m in s["models"]:
        reach = f"{clock(m['low'])}〜{clock(m['high'])}" if "low" in m else f"会話が{MIN_CHATS}件未満で範囲を出せない"
        out.append(f"- {m['agent']} {m['model']}: {clock(m['mean'])}（{reach}）・{m['n']}回/{m['chats']}会話・時間 {clock(m['seconds'])}・割り込み {m['backs']}回/送信"
                   + (f"・代金 ${m['usd']:.2f}/送信（{m['paid']}回分）" if m["usd"] is not None else ""))
    v = s["verdict"]
    if v:
        out.append(f"判定: {v['best'][1]} と {v['next'][1]} の差 {v['diff']}秒（95%の範囲 {v['low']}〜{v['high']}秒）→ {'差がある' if v['clear'] else 'まだ分からない'}")
    else:
        out.append("判定: 比べられるモデルが2つそろっていない")
    if s["needed"]:
        out.append("見分けるのに要る会話数（1つのAIあたり）: " + "・".join(f"{x['gap']}秒差なら{x['chats']}" for x in s["needed"]))
    out.append("\n割り込み1回の重みを変えたとき（平均が最も軽いモデル）: " + "・".join(f"{w // 60}分なら {lightest(s['models'], w)}" for w in (0, 60, 120, 300)))
    free = [f for f in data["free"] if f["day"] >= s["daily"][0]["day"]]
    if free:
        out.append(f"まとまった時間（チャットを使わなかった20分以上の区間。会議や食事も含む）: 1日平均 {st.mean(f['blocks'] for f in free):.1f}個"
                   f"・最長の平均 {clock(st.mean(f['longest'] for f in free))}・加点の平均 {st.mean(f['points'] for f in free):.1f}点（{len(free)}日）")
    out.append("\nAI の実行の長さ別: " + "・".join(f"{x['name']} {x['called']}/{x['n']}回で割り込み" for x in s["lengths"]))
    out.append("負担の大きい会話:")
    out += [f"- {c['title'][:40]}: {clock(c['burden'])}（{c['n']}回・割り込み {c['backs']}回）" for c in s["chats"][:5]]
    r = s["rules"]
    out.append("\n基準を変えたとき: 操作が止まって " + "・".join(f"{c['cap']}秒まで数えると平均{clock(c['mean'])}" for c in r["caps"])
               + " / 離席 " + "・".join(f"{x['min']}分からなら割り込み{x['backs']}回" for x in r["aways"]))
    out.append(f"画面の外の作業: 聞いた {r['asked']}回・答え {r['answered']}回・うち作業あり {r['outside_yes']}回")
    if checks:
        gaps = [abs(c["measured"] - c["real"]) for c in checks.values()]
        same = sum(c["measured_backs"] == c["backs"] for c in checks.values())
        out.append(f"ストップウォッチとの照合: {len(gaps)}件・ずれの中央値 {round(st.median(gaps))}秒・割り込みの一致 {same}/{len(gaps)}")
    else:
        out.append("ストップウォッチとの照合: まだ0件")
    return "\n".join(out)


def main() -> int:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--workspace", default=os.environ.get("BRIDGE_HOME"))
    p.add_argument("--report", nargs="?", type=int, const=14, choices=SPANS)
    a = p.parse_args()
    ws = Path(a.workspace or read_text(Path.home() / ".config/bridge/home") or ".").expanduser()
    if not (ws / "data").is_dir():
        p.error(f"ワークスペースが見つかりません: {ws}")
    data, chats, dots = collect(ws)
    folder = ws / "data/pack-store" / PACK / "group-stats"
    write_json(folder / "chats.json", chats)
    write_json(folder / "points.json", dots)
    write_json(folder / "latest.json", data)   # last: the screen reads the others again when this one changes
    if a.report:
        store = read_json(ws / f"data/pack-store/{PACK}.json", {})
        print(report(data, a.report, store.get("checks") or {}))
        if dots["rows"]:
            print(study.report(dots, a.report, store))
            print(work.report({"work": data["spans"][str(a.report)]["work"], "checked": data["checked"]}))
    return 0


def read_text(path: Path) -> str:
    try:
        return path.read_text(encoding="utf-8").strip()
    except OSError:
        return ""


if __name__ == "__main__":
    raise SystemExit(main())
