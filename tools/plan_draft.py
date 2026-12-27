"""Rule-based draft of a day's timetable (no AI, nothing leaves the PC).

When the evening review did not happen, or a workday starts without a plan, the server writes a draft
plan so that a plan always exists. The AI (/review, /morning) or the person refines it later.

This module only computes and renders. Loading data, deciding when to run and writing the file live in
tools/parts/31_plan_draft.py. The order follows rules/BRIDGE.md ("時間割の組み方"):
carried-over tasks -> overdue -> due soon and high -> in progress -> others -> long-term (30 min a week).
"""
from __future__ import annotations

import datetime as dt
import functools
import re

import server_text

DRAFT_MARK = "自動下書き"          # written in the plan header; also contains 仮 so the screen shows it as tentative
ID_RE = re.compile(r"[A-Z][A-Z0-9]*-\d+")
WINDOW_RE = re.compile(r"^\s*(\d{1,2}:\d{2})\s*-\s*(\d{1,2}:\d{2})\s*$")
DEFAULT_NEED = 60                  # minutes for a task without an estimate
MAX_BLOCK = 120                    # longest block for one task in a day
BG_BLOCK = 30                      # long-term tasks get 30 minutes once a week
FRAGMENT_MIN = 15
OVERDUE_CAP = 2   # overdue promise tasks placed per day at most; the rest wait for the triage                  # shorter leftovers are left empty


def hm(s: str) -> int:
    h, m = str(s).strip().split(":")
    return int(h) * 60 + int(m)


def fmt(m: int) -> str:
    return f"{m // 60:02d}:{m % 60:02d}"


def parse_windows(value) -> list[tuple[int, int]]:
    """preferences.plan_windows: ["20:00-23:00", ...] -> [(1200, 1380)]. Invalid entries are ignored.
    An end of 24:00 is allowed (until midnight)."""
    out = []
    for v in value or []:
        m = WINDOW_RE.match(str(v))
        if not m:
            continue
        s, e = hm(m.group(1)), hm(m.group(2))
        if 0 <= s < e <= 24 * 60:
            out.append((s, e))
    return sorted(out)


def subtract(spans: list[tuple[int, int]], busy: list[tuple[int, int]]) -> list[tuple[int, int]]:
    """Remove busy ranges from spans."""
    out = []
    for s, e in spans:
        cur = [(s, e)]
        for bs, be in busy:
            nxt = []
            for cs, ce in cur:
                if be <= cs or bs >= ce:
                    nxt.append((cs, ce))
                    continue
                if bs > cs:
                    nxt.append((cs, bs))
                if be < ce:
                    nxt.append((be, ce))
            cur = nxt
        out += cur
    return sorted((s, e) for s, e in out if e > s)


def task_ids(text) -> list[str]:
    return ID_RE.findall(str(text or ""))


def need_minutes(task: dict, background: bool) -> tuple[int, bool]:
    """Minutes to plan for a task and whether the estimate was missing."""
    if background:
        return BG_BLOCK, False
    try:
        h = float(task.get("estimate_h"))
    except (TypeError, ValueError):
        return DEFAULT_NEED, True
    if h <= 0:
        return DEFAULT_NEED, True
    return max(15, min(MAX_BLOCK, int(round(h * 60 / 5) * 5))), False


def build(day: dt.date, *, ranked: list[tuple], carry_ids: list[str], work_spans: list[tuple[int, int]],
          window_spans: list[tuple[int, int]], meetings: list[tuple[int, int, str]], lunch: tuple[int, int] | None,
          pref: dict, personal_ids: set[str], open_parent_ids: set[str], week_start: dt.date,
          from_min: int | None = None, overdue: int = 0, capacity_notes: list[str] | None = None,
          language: str = "ja", balances: dict | None = None) -> dict:
    """Lay out a draft plan for one day.

    ranked: decide.rank_tasks rows [(key, why, task, project)].
    carry_ids: task ids left over from the previous plan (placed first, in that order).
    work_spans / window_spans: free time inside work hours / inside preferences.plan_windows (busy time removed).
    personal_ids: ids of tasks in `area: personal` projects (placed only in window spans).
    open_parent_ids: tasks that still have open children (their children are planned instead).
    Returns {"goals": [...], "blocks": [...], "notes": [...]}; blocks use the daily table fields.
    Goals and notes are written in `language`. Block titles stay Japanese: notifications and totals look for
    these words, and the screens translate them (app/js/core/i18n.js planTitle).
    """
    say = functools.partial(server_text.say, language)
    fill = float(pref.get("fill_ratio", 0.75) or 0.75)
    min_block = int(pref.get("min_block_minutes", 30) or 30)

    def clip(spans):
        if from_min is None:
            return list(spans)
        return [(max(s, from_min), e) for s, e in spans if e > from_min]

    spans = sorted([(s, e, "work") for s, e in clip(work_spans)] + [(s, e, "window") for s, e in clip(window_spans)])
    # Prefer the focus period for ranked work. Keep personal windows and the time budget intact.
    focus = str(pref.get("focus_time") or "").lower()
    if focus in ("午後", "afternoon", "午前", "morning"):
        noon = 12 * 60
        afternoon = focus in ("午後", "afternoon")
        ordered = []
        for start, end, kind in spans:
            if kind == "work" and start + min_block <= noon <= end - min_block:
                ordered.extend([(start, noon, kind), (noon, end, kind)])
            else:
                ordered.append((start, end, kind))
        spans = sorted(ordered, key=lambda row: 0 if row[2] == "work" and (row[0] >= noon) == afternoon else 1)
    budget = int(sum(e - s for s, e, _ in spans) * fill)

    # Queue: carried-over tasks first, then the ranked order.
    by_id = {str(r[2]["id"]): r for r in ranked}
    order = [by_id[i] for i in dict.fromkeys(carry_ids) if i in by_id]
    order += [r for r in ranked if str(r[2]["id"]) not in set(carry_ids)]
    queue, no_estimate, skipped_inbox, over_left = [], [], 0, OVERDUE_CAP
    for key, why, t, _p in order:
        tid = str(t["id"])
        if tid in open_parent_ids:
            continue
        if t.get("inbox"):
            skipped_inbox += 1
            continue
        if key[0] == 0 and tid not in carry_ids:
            if over_left <= 0:
                continue
            over_left -= 1
        background = key[0] == 4
        if background:
            touched = t.get("last_touched")
            try:
                touched = dt.date.fromisoformat(str(touched)[:10]) if touched else None
            except ValueError:
                touched = None
            if touched and touched >= week_start:
                continue   # already worked on this week
        need, missing = need_minutes(t, background)
        if balances and tid in balances:
            need, missing = balances[tid], False
        if missing:
            no_estimate.append(tid)
        queue.append({"task": t, "need": need, "personal": tid in personal_ids,
                      "why": "前日の持ち越し" if tid in carry_ids else why})

    blocks, used, placed = [], 0, []
    for s, e, kind in spans:
        cur = s
        while cur < e and used < budget:
            item = next((q for q in queue if kind == "window" or not q["personal"]), None)
            if not item:
                break
            room = min(e - cur, budget - used)
            take = min(item["need"], room, MAX_BLOCK)
            if take < min(min_block, item["need"]):
                break
            t = item["task"]
            blocks.append({"start": fmt(cur), "end": fmt(cur + take), "title": f"🎯 {t.get('title') or t['id']}",
                           "task": str(t["id"]), "action": t.get("next_action") or None})
            if t["id"] not in [x["task"]["id"] for x in placed]:
                placed.append(item)
            used += take
            cur += take
            item["need"] -= take
            if item["need"] <= 0:
                queue.remove(item)
        if kind == "work" and FRAGMENT_MIN <= e - cur < min_block:
            blocks.append({"start": fmt(cur), "end": fmt(e), "title": "💬 細切れ作業（連絡・返信・小さなタスク）",
                           "task": None, "action": None})

    for ms, me, title in meetings:
        blocks.append({"start": fmt(ms), "end": fmt(me), "title": f"🗓 {title}", "task": None, "action": None})
    if lunch:
        blocks.append({"start": fmt(lunch[0]), "end": fmt(lunch[1]), "title": "昼休み", "task": None, "action": None})
    blocks.sort(key=lambda b: (hm(b["start"]), hm(b["end"])))

    goals = []
    for item in placed[:2]:
        t = item["task"]
        goals.append(say("{id} {title} を進める（{why}）", id=t["id"], title=t.get("title") or "", why=say(item["why"])))

    planned_ids = [x["task"]["id"] for x in placed]
    notes = [say("ルールで作った下書きです。AI がつながっていれば「おはよう」（/morning）で整えられます。画面のタイムラインでも直せます。")]
    notes += list(capacity_notes or [])
    if overdue:
        notes.append(say("期限超過が {n} 件あります（下書きには{cap}件まで）。今日の画面の「振り分ける」で期限を決め直してください。", n=overdue, cap=OVERDUE_CAP))
    est = [i for i in no_estimate if i in planned_ids]
    if est:
        notes.append(say("見積が無いため仮に60分で置きました: {ids}", ids=server_text.joined(language, est)))
    if skipped_inbox:
        notes.append(say("未整理のタスク {n} 件は入れていません（棚卸で整理）。", n=skipped_inbox))
    if not planned_ids:
        notes.append(say("置ける時間か、手を付けられるタスクがありませんでした。"))
    return {"goals": goals, "blocks": blocks, "notes": notes}


def header(made: dt.datetime) -> str:
    return f"> 計画: {DRAFT_MARK}・仮（{made.month}/{made.day} {made:%H:%M} にルールで作成。棚卸か朝の確認で確定する） / 朝の確認: 未"


def render(day: dt.date, plan: dict, made: dt.datetime, memo: str = "", language: str = "ja") -> str:
    """Markdown in the daily file format (rules/BRIDGE.md "daily ファイルの書式")."""
    wd = "月火水木金土日"[day.weekday()]
    cell = lambda v: (str(v or "").replace("|", "／").replace("\n", " ").strip() or "-")
    lines = [f"# {day.isoformat()}({wd})", "", header(made), "", "## 今日のゴール", ""]
    lines += [f"{i}. {g}" for i, g in enumerate(plan["goals"], 1)] or ["（なし）"]
    lines += ["", "## 時間割", "| 時間 | 内容 | タスク | 一手 |", "|---|---|---|---|"]
    lines += [f"| {b['start']}-{b['end']} | {cell(b['title'])} | {cell(b.get('task'))} | {cell(b.get('action'))} |"
              for b in plan["blocks"]]
    lines += ["", "## ⚠ 注意", ""] + [f"- {n}" for n in plan["notes"]]
    lines += ["", "## 変更履歴", "", f"- {made:%H:%M} {server_text.say(language, 'ルールで自動下書きを作成')}", "", "## メモ", ""]
    if memo.strip():
        lines += [memo.strip()]
    lines += ["", "## 棚卸", "（終業時 /review で記入）", ""]
    return "\n".join(lines)


def status(text: str | None) -> str:
    """Plan state from the file text: none / draft / draft-edited / tentative / confirmed.
    Only `draft` (an untouched rule draft) and `none` may be (re)written automatically."""
    if text is None:
        return "none"
    meta = next((l for l in text.splitlines() if l.startswith("> 計画")), "")
    if f"{DRAFT_MARK}・仮" in meta:   # a confirmed draft keeps the word 自動下書き but loses ・仮
        changes = re.search(r"^## 変更履歴\n(.*?)(?=^## |\Z)", text, re.S | re.M)
        edited = bool(changes and re.search(r"^- \d{1,2}:\d{2} 画面で", changes.group(1), re.M))
        return "draft-edited" if edited else "draft"
    if "仮" in meta:
        return "tentative"
    return "confirmed"


def memo_section(text: str | None) -> str:
    """Keep what the person wrote under ## メモ when a draft is rewritten."""
    if not text:
        return ""
    m = re.search(r"^## メモ\n(.*?)(?=^## |\Z)", text, re.S | re.M)
    return m.group(1).strip() if m else ""
