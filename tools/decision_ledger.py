"""Decision ledger: one lasting decision per entry, and which earlier decision it replaced.

File: data/decisions.yaml. No AI is called here. Similar earlier decisions are found by word overlap,
and the AI that records a decision (it knows the context) says whether the new one replaces them.
"In force" is never stored: it is derived from `replaces` of other entries and from `dropped`.
"""
from __future__ import annotations

import datetime as dt
import math
import os
import re
from collections import Counter
from pathlib import Path

import yaml

HEADER = ("# 決定の台帳（tasks.py decision・worklog --decision が書く）。1件に1つの決定。\n"
          "# replaces: この決定で無効になった前の決定。dropped: 代わりなしで取りやめた日。\n")
TEXT_MAX = 160
BRIEF_LIMIT = 40
BRIEF_CHARS = 2400
# Wording that usually marks a decision in a task log
CUE = re.compile(r"\[決定\]|決定[:：]|決定で|と決定|に決定|に決め|を決めた|本人の?決定|切り替える|はやめる|をやめる|撤回|は見送る")
UNDECIDED = re.compile(r"未決定|決定待ち|決める必要|を決める案")


def path(data: Path) -> Path:
    return data / "decisions.yaml"


def load(data: Path) -> list[dict]:
    f = path(data)
    if not f.exists():
        return []
    rows = (yaml.safe_load(f.read_text(encoding="utf-8")) or {}).get("decisions") or []
    return [r for r in rows if isinstance(r, dict) and r.get("id") and r.get("text")]


def save(data: Path, rows: list[dict]) -> None:
    f = path(data)
    tmp = f.with_name(f.name + ".tmp")
    tmp.write_text(HEADER + yaml.safe_dump({"decisions": rows}, allow_unicode=True, sort_keys=False, width=1000), encoding="utf-8")
    os.replace(tmp, f)


def replaced_by(rows: list[dict]) -> dict[str, str]:
    return {old: r["id"] for r in rows for old in r.get("replaces") or []}


def active(rows: list[dict], project: str | None = None) -> list[dict]:
    gone = replaced_by(rows)
    return [r for r in rows if r["id"] not in gone and not r.get("dropped") and (project is None or r.get("project") == project)]


def _one(text) -> str:
    return " ".join(str(text or "").split())


def _by_id(rows: list[dict], did: str) -> dict:
    row = next((r for r in rows if r["id"] == did), None)
    if not row:
        raise ValueError(f"決定 {did} が見つかりません")
    return row


def _link(rows: list[dict], row: dict, olds: list[str]) -> None:
    gone = replaced_by(rows)
    for old in olds:
        _by_id(rows, old)
        if old == row["id"]:
            raise ValueError("自分自身は置き換えられません")
        if gone.get(old, row["id"]) != row["id"]:
            raise ValueError(f"{old} は {gone[old]} で置き換え済みです。{gone[old]} を指定してください")
        seen, todo = set(), [old]   # a loop would leave no decision in force
        while todo:
            x = todo.pop()
            if x == row["id"]:
                raise ValueError(f"{old} は {row['id']} より新しい決定です")
            if x not in seen:
                seen.add(x)
                todo += next((r.get("replaces") or [] for r in rows if r["id"] == x), [])
    row["replaces"] = list(dict.fromkeys([*(row.get("replaces") or []), *olds]))


def add(data: Path, text: str, *, project: str, task: str = "", why: str = "", source: str = "",
        replaces: list[str] | None = None, date: str = "", context=None) -> tuple[dict, bool]:
    import ai_history
    ctx = ai_history.context_for(data.parent) if context is None else context
    if ctx is None:
        raise ValueError("記録しない指定があるため、決定を保存しません")
    with ai_history.operation(data.parent, "decision", task, ctx) as op:
        history = {**ctx, "op": op["op"], "at": dt.datetime.now(dt.timezone.utc).timestamp()}
        row, created = _add(data, text, project, task, why, source, replaces, date, history)
        op["target"] = row["id"]
        return row, created


def _add(data, text, project, task, why, source, replaces, date, history):
    """Returns (entry, created). The same text in force in the same project is not added twice."""
    text = _one(text)
    if not text:
        raise ValueError("決定の文が空です")
    if len(text) > TEXT_MAX:
        raise ValueError(f"決定は1件1つ、{TEXT_MAX}文字以内で書いてください（今は{len(text)}文字）。理由は --why に分けられます")
    rows = load(data)
    same = next((r for r in active(rows, project) if _one(r["text"]) == text), None)
    if same:
        if replaces:
            _link(rows, same, replaces)
            save(data, rows)
        return same, False
    n = max((int(m.group(1)) for r in rows if (m := re.fullmatch(r"D-(\d+)", str(r["id"])))), default=0) + 1
    row = {"id": f"D-{n:03d}", "date": dt.date.fromisoformat(date).isoformat() if date else dt.date.today().isoformat(), "project": project}
    row["history"] = history
    row.update({k: v for k, v in (("task", task), ("text", text), ("why", _one(why)), ("source", _one(source))) if v})
    if replaces:
        _link(rows, row, replaces)
    save(data, [*rows, row])
    return row, True


def replace(data: Path, new: str, olds: list[str]) -> dict:
    rows = load(data)
    row = _by_id(rows, new)
    _link(rows, row, olds)
    import ai_history
    with ai_history.operation(data.parent, "replace", new):
        save(data, rows)
    return row


def drop(data: Path, did: str, why: str = "", *, context=None) -> dict:
    rows = load(data)
    row = _by_id(rows, did)
    row["dropped"] = dt.date.today().isoformat()
    if _one(why):
        row["dropped_why"] = _one(why)
    import ai_history
    with ai_history.operation(data.parent, "drop", did, context):
        save(data, rows)
    return row


def words(text: str) -> list[str]:
    """Latin words, and two-letter pieces of Japanese (pieces of hiragana only carry little meaning)."""
    text = text.lower()
    out = re.findall(r"[a-z0-9][a-z0-9_.-]+", text)
    for run in re.findall(r"[぀-ヿ㐀-鿿ー]+", text):
        out += [run[i:i + 2] for i in range(len(run) - 1) if not re.fullmatch(r"[ぁ-ゟ]{2}", run[i:i + 2])]
    return out


def rank(rows: list[dict], query: str, limit: int = 5) -> list[dict]:
    """BM25 over text, reason and task. Best first; rows sharing no word are left out."""
    if not rows:
        return []
    bags = [Counter(words(f"{r['text']} {r.get('why') or ''} {r.get('task') or ''}")) for r in rows]
    seen = Counter(w for b in bags for w in b)
    sizes = [sum(b.values()) for b in bags]
    mean = sum(sizes) / len(sizes) or 1
    want = set(words(query))
    scored = []
    for i, bag in enumerate(bags):
        score = sum(math.log(1 + (len(rows) - seen[w] + .5) / (seen[w] + .5)) * bag[w] * 2.2 / (bag[w] + 1.2 * (.25 + .75 * sizes[i] / mean))
                    for w in want if w in bag)
        if score > 0:
            scored.append((score, str(rows[i].get("date") or ""), i))
    return [rows[i] for _, _, i in sorted(scored, reverse=True)[:limit]]


def line(row: dict, gone: dict[str, str] | None = None) -> str:
    state = ""
    if gone and row["id"] in gone:
        state = f"【無効: {gone[row['id']]} で置き換え】"
    elif row.get("dropped"):
        state = f"【取りやめ: {row['dropped']}】"
    why = f"（理由: {row['why']}）" if row.get("why") else ""
    where = " ".join(str(row[k]) for k in ("date", "task") if row.get(k))
    return f"- {row['id']} {state}{row['text']}{why} [{where}]"


def brief(data: Path, project: str, command: str) -> str:
    """Decisions in force for one project, newest first, for the start of a conversation."""
    rows = sorted(active(load(data), project), key=lambda r: (str(r.get("date")), r["id"]), reverse=True)
    if not rows:
        return ""
    shown, size = [], 0
    for r in rows[:BRIEF_LIMIT]:
        text = f"- {r['id']} {r['text']}（{str(r.get('date'))[5:]}）"
        if size + len(text) > BRIEF_CHARS:
            break
        shown.append(text)
        size += len(text)
    rest = len(rows) - len(shown)
    return "\n".join(["## 有効な決定（古い記録や資料と食い違うときは、こちらを優先する）", *shown,
                      (f"ほか {rest} 件。" if rest else "") + f"理由・前の決定・ここに無い決定は `{command} find <言葉>` で調べる。"])


def find_text(data: Path, query: str, project: str | None = None) -> str:
    rows = load(data)
    gone = replaced_by(rows)
    hits = rank([r for r in rows if project is None or r.get("project") == project], query)
    by = {r["id"]: r for r in rows}
    ids = [h["id"] for h in hits]
    for h in hits:   # an old decision must never be shown without the one in force
        cur = h["id"]
        while cur in gone:
            cur = gone[cur]
        if cur not in ids:
            ids.append(cur)
    ids.sort(key=lambda i: i in gone or bool(by[i].get("dropped")))
    out = [line(by[i], gone) for i in ids] or ["台帳には見つかりませんでした（タスクの log や議事録には残っているかもしれません）"]
    if len(hits) < 3:   # wording may differ (price / monthly fee), so do not let a thin result read as "undecided"
        out.append("（近いものが少ないので、別の言葉か `decision list` でも確かめる）")
    return "\n".join(out)


def missed(data: Path, projects: list[dict], since: dt.date) -> list[tuple[str, str, str]]:
    """Log lines that read like a decision while the ledger has none for that task and day."""
    known = {(str(r.get("task") or ""), str(r.get("date") or "")) for r in load(data)}
    out = []
    for p in projects:
        for t in p.get("tasks") or []:
            for entry in t.get("log") or []:
                if not isinstance(entry, dict):
                    continue
                day, note = str(entry.get("date") or ""), _one(entry.get("note"))
                if day >= since.isoformat() and (str(t.get("id")), day) not in known and CUE.search(note) and not UNDECIDED.search(note):
                    out.append((str(t.get("id")), day, note))
    return sorted(out, key=lambda x: x[1], reverse=True)
