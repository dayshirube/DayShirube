"""計画（時間割の枠）と実績（AI と作業していた時間帯。tools/activity.py）を1日ずつ突き合わせる。

- 枠の大枠: タスクの ID があればその大枠、無ければ題にある大枠の名前（id・name・short）、
  それも無く 🎯・💬 の作業の枠なら「どの大枠でもよい作業」（"*"）。それ以外（私用・移動など）は計画の作業に数えない。
- 会議（🗓）・不参加・空き・昼休みの枠も計画の作業に数えない。
- 計画どおり＝その大枠の枠の中で、その大枠の作業をしていた分。計画外＝それ以外の時間に作業していた分。
読むだけ。tasks.py の retro（tools/parts/10_retro_weekly.py）と、作業の記録で枠にタスクを付ける判断（06_status.py）が使う。
"""
from __future__ import annotations

import re

ID_RE = re.compile(r"[A-Z][A-Z0-9]*-\d+")
NOT_WORK_RE = re.compile(r"🗓|不参加|空き|昼休み")
ANY = "*"          # どの大枠でもよい作業の枠
OFF_MIN = 10       # これより短い計画外は、一覧に出さない（合計には入れる）


def hm(s: str) -> int:
    h, m = str(s).split(":")
    return int(h) * 60 + int(m)


def block_projects(title: str, task: str, proj_of_task: dict, projects: list[dict]) -> set[str]:
    """枠が何の大枠の作業の予定か。空なら作業の予定ではない（私用・会議など）。"""
    title = title or ""
    if NOT_WORK_RE.search(title):
        return set()
    ids = ID_RE.findall(task or "")
    if ids:
        return {proj_of_task[i] for i in ids if i in proj_of_task} or {ANY}
    t = title.casefold()
    hit = {p["id"] for p in projects
           if any(str(n).strip().casefold() in t for n in (p.get("id"), p.get("name"), p.get("short")) if str(n or "").strip())}
    if hit:
        return hit
    return {ANY} if re.match(r"^\s*(🎯|💬)", title) else set()


def compare_day(blocks: list[dict], bands: list[dict], proj_of_task: dict, projects: list[dict],
                until_min: int = 1440) -> dict:
    """1日の計画と実績。分の単位で数える。until_min より後（まだ来ていない時間）は数えない。
    返り値: plan（計画の作業の分）・on（計画どおりの分）・off（計画外の分）・by_project {大枠: [計画, 実績]}・off_spans。"""
    plan_at: dict[int, set] = {}
    title_at: dict[int, str] = {}
    by: dict[str, list[int]] = {}
    for b in blocks:
        s, e = hm(b["start"]), min(hm(b["end"]), until_min)
        ps = block_projects(b.get("title") or "", b.get("task") or "", proj_of_task, projects)
        for m in range(s, max(s, e)):
            title_at[m] = re.sub(r"^\s*(🎯|💬|🗓)\s*", "", b.get("title") or "")
            if ps:
                plan_at[m] = ps
        if ps and e > s:
            for p in ps:   # 複数の大枠の枠は等分
                by.setdefault(p, [0, 0])[0] += (e - s) / len(ps)
    act: dict[str, set[int]] = {}
    for x in bands:
        p = x.get("project") or ""
        act.setdefault(p, set()).update(range(x["s"], min(x["e"], until_min)))
    for p, ms in act.items():
        by.setdefault(p, [0, 0])[1] += len(ms)
    worked = set().union(*act.values()) if act else set()
    on = {m for p, ms in act.items() for m in ms if m in plan_at and (p in plan_at[m] or ANY in plan_at[m])}
    off = sorted(worked - on)
    spans, cur = [], None
    for m in off:
        key = (title_at.get(m, ""), next((p for p, ms in act.items() if m in ms), ""))
        if cur and m == cur["e"] and (cur["block"], cur["project"]) == key:
            cur["e"] = m + 1
        else:
            cur = {"s": m, "e": m + 1, "block": key[0], "project": key[1]}
            spans.append(cur)
    return {"plan": len(plan_at), "on": len(on), "off": len(off),
            "by_project": {p: [round(v[0]), v[1]] for p, v in by.items()},
            "off_spans": [x for x in spans if x["e"] - x["s"] >= OFF_MIN]}
