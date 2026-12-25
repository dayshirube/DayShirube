"""Looking after the backlog: which old tasks to look at, and the AI's suggestion for each (docs/screens/board.md).

The AI only saves suggestions (`tasks.py backlog propose`). A task changes when the person has chosen on the board
(tools/parts/45_backlog.py). data/backlog_review.json keeps the open suggestions and the tasks the person chose to keep.
This module holds the rules and the file; it does not read or write tasks.
"""
from __future__ import annotations

import datetime as dt
import json
import os
from pathlib import Path

import routines

ACTIONS = ("next", "split", "done", "drop", "keep")
OLD_DAYS = 10      # calendar days without a touch
KEEP_DAYS = 30     # a task the person kept is not brought up again before this
MAX_ITEMS = 10     # as many as one sitting can take
MAX_PARTS = 5
NEXT_MAX = 5       # the "next" column of the board (NEXT_MAX in app/js/views/board.js)
FILE = "backlog_review.json"
ITEM = {**routines.declared([{
    "id": "backlog", "title": "バックログの手入れ案を作る", "when": {"every": "week", "week": ["thu"], "at": "16:00"},
    "ask": "バックログの手入れ案を作ってください。`python3 tools/tasks.py backlog` を実行し、出てきた案内に沿って進めます。タスクそのものは変えないでください。",
    "note": f"{OLD_DAYS}日以上触っていないタスクがあるときだけ、AI が案を作ります。選ぶのはボードです。AI の枠を使います。"}])[0],
    "key": "core/backlog", "pack": "core", "pack_name": "DayShirube 本体", "official": True}
GUIDE = f"""## 案の作り方
1. 1件ずつ、記録・次の一手・関係する資料やコードを読み、今の状態を確かめる。題名だけで決めない。
2. 次から1つ選ぶ。
   - next: 今やる意味があり、すぐ始められる。next_action に15〜60分で始められる一手を書ける（「次にやる」の空きの数まで）
   - split: 大きくて始められない。parts に2〜{MAX_PARTS}個の小さなタスク（title と next_action）を書く
   - done: もう済んでいると記録や実物で確かめた
   - drop: 要らなくなった。前提が変わった、別のタスクに含まれた、など
   - keep: 今は動かせないが残す理由がある（{KEEP_DAYS}日は聞き直さない）
3. why に、確かめた事実と理由を60字くらいで書く。迷うものは keep にして、何が分かれば決まるかを書く。
4. 次の形の JSON を一時ファイルに書き、`python3 tools/tasks.py backlog propose --from <ファイル>` で保存する。
   [{{"id": "PROJ-1", "action": "split", "why": "…", "parts": [{{"title": "…", "next_action": "…"}}]}}, {{"id": "PROJ-2", "action": "next", "why": "…", "next_action": "…"}}]
5. タスクは変えない。最後に、件数と「ボードのバックログで選べます」とだけ短く伝える。"""


def _day(value) -> dt.date | None:
    try:
        return dt.date.fromisoformat(str(value)[:10])
    except ValueError:
        return None


def load(data: Path) -> dict:
    try:
        value = json.loads((data / FILE).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        value = {}
    value = value if isinstance(value, dict) else {}
    items, kept = value.get("items"), value.get("kept")
    return {"at": value.get("at"), "items": [x for x in items if isinstance(x, dict) and x.get("id")] if isinstance(items, list) else [],
            "kept": kept if isinstance(kept, dict) else {}}


def save(data: Path, value: dict) -> None:
    path = data / FILE
    tmp = path.with_name(f"{path.name}.{os.getpid()}.tmp")
    tmp.write_text(json.dumps(value, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    os.replace(tmp, path)


def in_backlog(project: dict, task: dict) -> bool:
    return project.get("status", "active") not in ("done", "paused", "dropped") and task.get("status") == "todo" and task.get("next_up") is not True


def candidates(projects: list[dict], kept: dict, today: dt.date) -> list[dict]:
    """Old backlog tasks, oldest first: [{project, task, days}]. A date or "long-term" is a decision already made, so
    those are left out, and so is a parent whose children are being worked on."""
    tasks = [t for p in projects for t in p["tasks"]]
    children: dict = {}
    for t in tasks:
        children.setdefault(t.get("parent"), []).append(t)

    def touched(t, seen=()):
        days = [_day(t.get("last_touched"))] + [touched(k, (*seen, t["id"])) for k in children.get(t["id"], []) if k["id"] not in seen]
        return max((d for d in days if d), default=None)
    out = []
    for p in projects:
        for t in p["tasks"]:
            if not in_backlog(p, t) or t.get("due") or t.get("kind") == "long-term":
                continue
            last, chosen = touched(t), _day(kept.get(t["id"]))
            days = (today - last).days if last else OLD_DAYS
            if days >= OLD_DAYS and not (chosen and (today - chosen).days < KEEP_DAYS):
                out.append({"project": p, "task": t, "days": days})
    return sorted(out, key=lambda x: -x["days"])


def pending(projects: list[dict], state: dict) -> list[dict]:
    """Open suggestions whose task is still in the backlog."""
    waiting = {t["id"]: (p, t) for p in projects for t in p["tasks"] if in_backlog(p, t)}
    return [x for x in state["items"] if x["id"] in waiting and x.get("action") in ACTIONS]


def slots(projects: list[dict]) -> int:
    return max(0, NEXT_MAX - sum(p.get("status", "active") != "done" and t.get("status") == "todo" and t.get("next_up") is True for p in projects for t in p["tasks"]))


def _text(value, limit: int) -> str:
    return " ".join(str(value or "").split())[:limit]


def checked(value, projects: list[dict]) -> list[dict]:
    """The AI's suggestions, checked. Raises ValueError with what to correct."""
    if not isinstance(value, list) or not 1 <= len(value) <= MAX_ITEMS:
        raise ValueError(f"案は1〜{MAX_ITEMS}件の並びにしてください")
    waiting = {t["id"] for p in projects for t in p["tasks"] if in_backlog(p, t)}
    out = []
    for x in value:
        tid = str(x.get("id") or "") if isinstance(x, dict) else ""
        if tid not in waiting:
            raise ValueError(f"バックログにないタスクです: {tid or '（id なし）'}")
        if any(y["id"] == tid for y in out):
            raise ValueError(f"{tid} が重なっています")
        action, why = x.get("action"), _text(x.get("why"), 200)
        if action not in ACTIONS:
            raise ValueError(f"{tid}: action は {'・'.join(ACTIONS)} のどれかにしてください")
        if not why:
            raise ValueError(f"{tid}: why（理由）が要ります")
        row = {"id": tid, "action": action, "why": why}
        if action == "next" and _text(x.get("next_action"), 200):
            row["next_action"] = _text(x["next_action"], 200)
        if action == "split":
            parts = x.get("parts") if isinstance(x.get("parts"), list) else []
            row["parts"] = [{"title": _text(k.get("title"), 120), "next_action": _text(k.get("next_action"), 200)} for k in parts if isinstance(k, dict)]
            if not 2 <= len(row["parts"]) <= MAX_PARTS or not all(k["title"] and k["next_action"] for k in row["parts"]):
                raise ValueError(f"{tid}: parts は title と next_action のある2〜{MAX_PARTS}件にしてください")
        out.append(row)
    if sum(x["action"] == "next" for x in out) > slots(projects):
        raise ValueError(f"next は「次にやる」の空き（{slots(projects)}件）までにしてください")
    return out
