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
