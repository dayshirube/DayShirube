"""人の時間の流れ（メンバー画面の人の引き出し）: 議事録・メモ帳・日々の計画に、その人の名前・別名が出たところを日付順に返す。

読むだけ。タスクの log・待ち・催促は画面側（app/js/views/people-contact.js）が持つデータから出すので、ここでは扱わない。
呼び出し: tools/parts/18_serve.py の /api/person?name=<名前>&name=<別名>...
"""
from __future__ import annotations

import datetime as dt
import re
from pathlib import Path

DATE_RE = re.compile(r"(\d{4}-\d{2}-\d{2})")
MAX_DAYS = 400      # 1年と少し前まで
MAX_ITEMS = 120
SNIP = 110


def _snippet(text: str, names: list[str]) -> str:
    """名前が出た最初の行（見出しや箇条書きの記号は外す）"""
    for line in text.splitlines():
        if line.startswith("# ") or line.startswith(">"):   # 題・引用（元のメモの案内など）は飛ばす
            continue
        if any(n in line for n in names):
            s = re.sub(r"\[出典：[^\]]*\]\([^)]*\)", "", re.sub(r"^[#>\-*\s\d.]+", "", line)).strip()
            return s if len(s) <= SNIP else s[:SNIP] + "…"
    return ""


def _front(text: str) -> tuple[str, str]:
    """front matter を外した本文と、front matter の文字列"""
    m = re.match(r"^---\n(.*?)\n---\n?", text, re.S)
    return (text[m.end():], m.group(1)) if m else (text, "")


def timeline(names: list[str], minutes: list[dict], memo_dir: Path, daily_dir: Path, today: dt.date | None = None) -> list[dict]:
    names = [n for n in dict.fromkeys(str(n).strip() for n in names) if len(n) >= 2]
    if not names:
        return []
    today = today or dt.date.today()
    since = (today - dt.timedelta(days=MAX_DAYS)).isoformat()
    out: list[dict] = []
    seen_minutes = set()
    for m in minutes:   # list_minutes() の minutes（大枠の作業フォルダの minutes/*.md）
        p = Path(m.get("path") or "")
        try:
            text = p.read_text(encoding="utf-8", errors="replace")
        except OSError:
            continue
        seen_minutes.add(p.name)
        if (m.get("date") or "") >= since and any(n in text for n in names):
            out.append({"date": m.get("date"), "kind": "minutes", "title": m.get("title") or p.stem, "snippet": _snippet(text, names), "path": str(p)})
    for f in sorted(memo_dir.glob("*.md"), reverse=True):   # メモ帳（議事録にしたものは議事録のほうに出す）
        try:
            body, meta = _front(f.read_text(encoding="utf-8", errors="replace"))
        except OSError:
            continue
        if re.search(r"^minutes:\s*\S", meta, re.M) or not any(n in body for n in names):
            continue
        dm = re.search(r"^\s*date:\s*['\"]?(\d{4}-\d{2}-\d{2})", meta, re.M) or re.search(r"^created:\s*['\"]?(\d{4}-\d{2}-\d{2})", meta, re.M) or DATE_RE.match(f.stem)
        date = dm.group(1) if dm else ""
        if date and date >= since:
            title = next((l.strip("# ").strip() for l in body.splitlines() if l.strip()), f.stem)[:60]
            out.append({"date": date, "kind": "memo", "title": title, "snippet": _snippet(body, names), "memo": f.stem})
    for f in sorted(daily_dir.glob("*.md"), reverse=True):   # 日々の計画（時間割・ゴール・振り返り）
        if f.stem < since:
            break
        try:
            text = f.read_text(encoding="utf-8", errors="replace")
        except OSError:
            continue
        if any(n in text for n in names):
            out.append({"date": f.stem, "kind": "daily", "title": _snippet(text, names), "snippet": ""})
    out.sort(key=lambda x: x["date"] or "", reverse=True)
    return out[:MAX_ITEMS]


# ---------- what was decided last time (the sheet you open before meeting someone) ----------
SECTIONS = (("waits", re.compile(r"待ち|他の人|相手の|waiting|others", re.I)),   # before todos: "待ち・他の人のToDo"
            ("todos", re.compile(r"to-?do|宿題|やること|次のアクション|action", re.I)),
            ("decisions", re.compile(r"決定|決まったこと|decision", re.I)))
ATTEND_RE = re.compile(r"参加者|出席|attendee|participant", re.I)
TASK_REF_RE = re.compile(r"\b[A-Z][A-Z0-9]*-\d+\b")
LAST_ITEMS = 5


def _plain(text: str) -> str:
    """One list item without its sources, link targets and emphasis."""
    s = re.sub(r"\[出典[：:][^\]]*\]\([^)]*\)", "", text)
    s = re.sub(r"\[([^\]]*)\]\([^)]*\)", r"\1", s)
    s = re.sub(r"\s*→\s*[A-Z][A-Z0-9]*-\d+[^→]*$", "", s)
    return re.sub(r"\*\*|`", "", s).strip()


def minutes_sections(text: str) -> dict[str, list[dict]]:
    """Decisions, open to-dos and what others owe. Only the first section of each kind: the raw AI summary often follows below."""
    out: dict[str, list[dict]] = {}
    current = None
    for line in text.splitlines():
        h = re.match(r"^#{2,4}\s+(.+)$", line)
        if h:
            kind = next((k for k, rx in SECTIONS if rx.search(h.group(1))), None)
            current = kind if kind and kind not in out else None
            if current:
                out[current] = []
            continue
        m = re.match(r"^[-*]\s+(?:\[([ xX])\]\s*)?(.+)$", line)
        if not current or not m or (m.group(1) or " ") in "xX":
            continue
        item = _plain(m.group(2))
        if item and item not in ("なし", "特になし"):
            out[current].append({"text": item, "tasks": TASK_REF_RE.findall(m.group(2))})
    return out


def last_minutes(names: list[str], minutes: list[dict], today: dt.date | None = None) -> dict | None:
    """The latest minutes of a meeting this person was in: the name is in the title or on the attendee line."""
    names = [n for n in dict.fromkeys(str(n).strip() for n in names) if len(n) >= 2]
    until = (today or dt.date.today()).isoformat()
    for m in sorted(minutes, key=lambda m: m.get("date") or "", reverse=True):
        if not names or not m.get("date") or m["date"] > until:
            continue
        p = Path(m.get("path") or "")
        try:
            text = p.read_text(encoding="utf-8", errors="replace")
        except OSError:
            continue
        title = f"{m.get('title') or ''} {p.stem}"
        if not any(n in title for n in names) and not any(ATTEND_RE.search(line) and any(n in line for n in names) for line in text.splitlines()):
            continue
        got = minutes_sections(text)
        return {"date": m["date"], "title": m.get("title") or p.stem, "path": str(p),
                **{k: got.get(k, [])[:LAST_ITEMS] for k, _ in SECTIONS}}
    return None


def past_homework(names, minutes, today=None):
    """Unverified items, not promises: being an attendee does not imply ownership."""
    import hashlib
    names = [n for n in names if n and len(n) >= 2]
    until = (today or dt.date.today()).isoformat()
    seen, items = set(), []
    for m in sorted(minutes, key=lambda m: m.get("date") or "", reverse=True):
        if not m.get("date") or m["date"] > until:
            continue
        path = Path(m.get("path") or "")
        text = m.get("text", "")
        if not text or len(text) >= 6000:
            try:
                text = path.read_text(encoding="utf-8", errors="replace")
            except OSError:
                continue
        title = m.get("title") or path.stem
        if not (any(n in title or n in path.stem for n in names) or any(
                ATTEND_RE.search(line) and any(n in line for n in names) for line in text.splitlines())):
            continue
        sections = minutes_sections(text)
        for section, kind in (("todos", "give"), ("waits", "wait")):
            for item in sections.get(section, []):
                key = (kind, re.sub(r"\s+", "", item["text"]).rstrip("。."), tuple(sorted(item["tasks"])))
                if key in seen:
                    continue
                seen.add(key)
                origin = hashlib.sha256(f"{path}:{key}".encode()).hexdigest()[:24]
                items.append(dict(**item, kind=kind, date=m["date"], title=title, path=str(path), origin=origin))
    return items
