"""One-minute review: mark each task planned for the day as done or carried over, with one tap.

Pure functions. tools/parts/35_quick_review.py reads the plan and tasks and writes the results.
No AI is needed: the review section of the daily plan gets a short record, finished tasks are closed,
and the next workday gets a rule draft that starts with the carried-over tasks.
"""
from __future__ import annotations

import datetime as dt
import re

ID_RE = re.compile(r"[A-Za-z0-9][A-Za-z0-9_-]{0,40}")
RESULTS = ("done", "carry")
MAX_ITEMS = 40
NOTE_MAX = 200
MARK = "1分の棚卸"          # first line of the review section (also tells /review that the screen recorded it)
TAG = "1分の棚卸"           # note on the status change of finished tasks
BACK_DAYS = 3               # a forgotten review can be recorded up to this many days later


def planned(blocks: list[dict], id_re: re.Pattern) -> dict[str, list[str]]:
    """{task id: ["09:00-10:00", ...]} from 🎯 slots, in plan order."""
    out: dict[str, list[str]] = {}
    for b in blocks:
        if "🎯" not in (b.get("title") or ""):
            continue
        for i in id_re.findall(b.get("task") or ""):
            out.setdefault(i, []).append(f"{b.get('start')}-{b.get('end')}")
    return out


def suggest(status: str, worked: bool) -> str:
    """Pre-selected answer: done tasks stay done; everything else is carried over until tapped."""
    return "done" if status == "done" else "carry"


def validate(items, note="") -> tuple[list[dict], str]:
    """[{id, result}] -> cleaned list; raises ValueError."""
    if not isinstance(items, list) or not items or len(items) > MAX_ITEMS:
        raise ValueError(f"items は1〜{MAX_ITEMS}件の配列")
    out, seen = [], set()
    for x in items:
        if not isinstance(x, dict) or set(x) - {"id", "result"}:
            raise ValueError("items の形式が不正")
        tid, res = x.get("id"), x.get("result")
        if not isinstance(tid, str) or not ID_RE.fullmatch(tid) or tid in seen:
            raise ValueError(f"タスクID が不正: {tid}")
        if res not in RESULTS:
            raise ValueError(f"result は done か carry: {res}")
        seen.add(tid)
        out.append({"id": tid, "result": res})
    if not isinstance(note, str):
        raise ValueError("ひとことは文字列")
    note = " ".join(note.split())
    if len(note) > NOTE_MAX:
        raise ValueError(f"ひとことは{NOTE_MAX}字まで")
    return out, note


def review_text(rows: list[dict], note: str, now: dt.datetime, nxt: dt.date | None, draft: bool) -> str:
    """Body of the 棚卸 section. rows: [{id, title, result}]."""
    name = lambda r: f"{r['id']} {r['title']}".strip()
    done = [name(r) for r in rows if r["result"] == "done"]
    carry = [name(r) for r in rows if r["result"] == "carry"]
    lines = [f"{MARK}（画面で {now:%H:%M}）",
             f"- できた: {'、'.join(done) or 'なし'}",
             f"- 持ち越し: {'、'.join(carry) or 'なし'}"]
    if note:
        lines.append(f"- ひとこと: {note}")
    if nxt:
        lines.append(f"- {nxt.month}/{nxt.day} の計画: " + ("ルールで下書きを作成（朝に確認）" if draft else "作成済みの計画のまま"))
    return "\n".join(lines)


def put_review(text: str, body: str) -> str:
    """Replace the 棚卸 section of a daily plan (add it at the end if missing)."""
    lines = text.rstrip("\n").split("\n")
    i = next((k for k, l in enumerate(lines) if l.strip() == "## 棚卸"), None)
    if i is None:
        return "\n".join(lines) + "\n\n## 棚卸\n" + body + "\n"
    j = next((k for k in range(i + 1, len(lines)) if lines[k].startswith("## ")), len(lines))
    return "\n".join(lines[:i + 1] + body.split("\n") + ([""] + lines[j:] if j < len(lines) else [])) + "\n"
