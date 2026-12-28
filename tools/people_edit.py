"""Writes for the people screen: one person in people.yaml, and the record of who you talked to (contacts.yaml).

people.yaml is also written by hand and by the AI, so only the lines of the changed fields are rewritten
(comments and the other people stay as they are), and the result is re-read before it is saved.
contacts.yaml holds one record per line, newest last:
  - {"id": "c1a2b3c4", "date": "2026-12-20", "who": ["田中さん"], "kind": "call", "note": "..."}
Called from tools/parts/18_serve.py (/api/people) and tools/parts/40_contacts.py (tasks.py contact).
"""
from __future__ import annotations

import datetime as dt
import json
import re
import secrets
from pathlib import Path

import yaml

import onboarding_edit

KINDS = {"meet": "会った", "call": "電話", "message": "メッセージ", "other": "その他"}
CIRCLES = ("work", "side", "private")
TEXT_FIELDS = {"org": 40, "team": 60, "role": 200, "relation": 200, "notes": 1000}
LIST_FIELDS = {"managers": 40, "aliases": 60, "handles": 300, "report_for": 300}
NOTE_MAX = 1000
HEADER = "# 人と話した記録（1行に1件）。画面のメンバーの「話したことを残す」と tasks.py contact が書く\n"


def person_key(name) -> str:
    return re.split(r"[（(]", str(name or ""))[0].strip()


def _write(f: Path, text: str) -> None:
    tmp = f.with_suffix(".tmp")
    tmp.write_text(text, encoding="utf-8")
    tmp.replace(f)


def _people(data: Path) -> list[dict]:
    f = data / "people.yaml"
    doc = (yaml.safe_load(f.read_text(encoding="utf-8")) or {}) if f.exists() else {}
    return [x for x in doc.get("people") or [] if isinstance(x, dict)]


# ---------- contacts ----------
def load_contacts(data: Path) -> list[dict]:
    f = data / "contacts.yaml"
    if not f.exists():
        return []
    rows = yaml.safe_load(f.read_text(encoding="utf-8")) or []
    return [{**r, "date": str(r.get("date") or "")} for r in rows if isinstance(r, dict)] if isinstance(rows, list) else []


def resolve(data: Path, name: str) -> str:
    """A name, an alias, or a name with or without さん -> the key in people.yaml."""
    want = person_key(name)
    bare = re.sub(r"(さん|くん|ちゃん|様)$", "", want)
    people = _people(data)
    for test in (want, bare, f"{bare}さん"):
        hits = {person_key(x.get("name")) for x in people
                if test and test in [person_key(x.get("name")), *map(str, _as_list(x.get("aliases")))]}
        if len(hits) == 1:
            return hits.pop()
        if hits:
            raise ValueError(f"「{name}」に当てはまる人が複数います: {'、'.join(sorted(hits))}")
    raise ValueError(f"「{name}」はメンバーにいません（先に追加してください）")


def _as_list(v) -> list:
    return [] if v in (None, "") else v if isinstance(v, list) else [v]


def add_contact(data: Path, req: dict, today: dt.date | None = None) -> dict:
    today = today or dt.date.today()
    who = list(dict.fromkeys(resolve(data, n) for n in _as_list(req.get("who")) if str(n).strip()))
    if not who:
        raise ValueError("相手を選んでください")
    try:
        day = dt.date.fromisoformat(str(req.get("date") or today.isoformat()))
    except ValueError:
        raise ValueError("日付は YYYY-MM-DD で入れてください") from None
    if day > today:
        raise ValueError("これからの日付は記録できません")
    kind = str(req.get("kind") or "other")
    if kind not in KINDS:
        raise ValueError(f"種類は {'・'.join(KINDS)} のどれかです")
    note = re.sub(r"\s+", " ", str(req.get("note") or "")).strip()
    if len(note) > NOTE_MAX:
        raise ValueError(f"話したことは{NOTE_MAX}文字までです")
    row = {"id": "c" + secrets.token_hex(4), "date": day.isoformat(), "who": who, "kind": kind, "note": note}
    f = data / "contacts.yaml"
    load_contacts(data)   # refuse to append to a broken file
    text = f.read_text(encoding="utf-8") if f.exists() else HEADER
    text = text + ("" if text.endswith("\n") else "\n") + f"- {json.dumps(row, ensure_ascii=False)}\n"
    if (yaml.safe_load(text) or [None])[-1] != row:
        raise ValueError("contacts.yaml の形が読めないため、書き込みませんでした")
    _write(f, text)
    return row


def remove_contact(data: Path, contact_id: str) -> dict:
    f = data / "contacts.yaml"
    row = next((r for r in load_contacts(data) if r.get("id") == contact_id), None)
    if row is None:
        raise ValueError("その記録は見つかりません")
    lines = f.read_text(encoding="utf-8").split("\n")
    keep = []
    for line in lines:
        if contact_id in line and line.startswith("- "):
            item = yaml.safe_load(line)
            if isinstance(item, list) and item and isinstance(item[0], dict) and item[0].get("id") == contact_id:
                continue
        keep.append(line)
    if len(keep) != len(lines) - 1:
        raise ValueError("その記録は1行で書かれていないため、画面からは消せません")
    _write(f, "\n".join(keep))
    return row


# ---------- people.yaml ----------
def clean_fields(req: dict) -> dict:
    """Validate the fields sent by the form. Only the fields that were sent are returned."""
    out: dict = {}
    for k, limit in TEXT_FIELDS.items():
        if k in req:
            # Line by line: one pattern with the blanks on both sides is quadratic on a long run of tabs.
            v = " ".join(x.strip(" \t") for x in re.split(r"\r?\n", str(req[k] or ""))).strip()
            if len(v) > limit:
                raise ValueError(f"長すぎる欄があります（{limit}文字まで）")
            out[k] = v
    for k, limit in LIST_FIELDS.items():
        if k in req:
            xs = [str(x).strip() for x in _as_list(req[k]) if str(x).strip()]
            if len(xs) > 30 or any(len(x) > limit for x in xs):
                raise ValueError(f"長すぎる欄があります（1行{limit}文字・30行まで）")
            out[k] = xs
    if "circles" in req:
        xs = [c for c in CIRCLES if c in _as_list(req["circles"])]
        out["circles"] = xs
    return out


def _end_line(node) -> int:
    """The line after the last line of a value."""
    if isinstance(node, yaml.CollectionNode) and not node.flow_style and node.value:
        last = node.value[-1]
        return _end_line(last[1] if isinstance(last, tuple) else last)
    if isinstance(node, yaml.ScalarNode) and node.style in ("|", ">"):
        return max(node.end_mark.line, node.start_mark.line + 1)
    return node.end_mark.line + 1


def _same(a, b) -> bool:
    return a == b or _as_list(a) == _as_list(b)


def _validate_managers(people: list[dict], key: str, fields: dict) -> None:
    """Resolve direct managers by roster key only, before writing even a new person."""
    if "managers" not in fields:
        return
    roster: dict[str, list[dict]] = {}
    for person in people:
        if isinstance(person, dict):
            roster.setdefault(person_key(person.get("name")), []).append(person)
    managers = list(dict.fromkeys(map(person_key, fields["managers"])))
    seen = set()
    stack = managers.copy()
    while stack:
        name = stack.pop()
        if name == key:
            raise ValueError("自分自身や部下を上司にはできません")
        if name in seen:
            continue
        seen.add(name)
        matches = roster.get(name, [])
        if not name or len(matches) != 1:
            if name in managers:
                raise ValueError("上司はメンバーから一人に特定できる名前で選んでください")
            continue
        stack.extend(map(person_key, _as_list(matches[0].get("managers"))))
    fields["managers"] = managers


def update_person(data: Path, key: str, req: dict) -> list[str]:
    """Rewrite only the changed fields of one person. Returns the changed field names."""
    fields = clean_fields(req)
    f = data / "people.yaml"
    text = f.read_text(encoding="utf-8")
    doc = yaml.safe_load(text) or {}
    people = doc.get("people") or []
    at = [i for i, x in enumerate(people) if isinstance(x, dict) and person_key(x.get("name")) == person_key(key)]
    if len(at) != 1:
        raise ValueError("その人は people.yaml に見つかりません（名前が重複しているか、変わっています）")
    old = people[at[0]]
    _validate_managers(people, person_key(key), fields)
    change = {k: v for k, v in fields.items() if not _same(old.get(k), v)}
    if not change:
        return []
    root = yaml.compose(text)
    item = next(v for k, v in root.value if k.value == "people").value[at[0]]
    lines = text.split("\n")
    want = dict(old)
    if item.flow_style:
        want = {k: v for k, v in {**old, **change}.items() if k not in change or v not in ("", [])}
        head = lines[item.start_mark.line][:item.start_mark.column]
        tail = lines[item.end_mark.line][item.end_mark.column:]
        lines[item.start_mark.line:item.end_mark.line + 1] = [head + json.dumps(want, ensure_ascii=False, default=str) + tail]
    else:
        nodes = {k.value: (k, v) for k, v in item.value}
        indent = " " * item.value[0][0].start_mark.column
        edits: list[tuple[int, int, list[str]]] = []
        adds: list[str] = []
        for name, value in change.items():
            body = f"{name}: {json.dumps(value, ensure_ascii=False)}"
            if name not in nodes:
                if value not in ("", []):
                    want[name] = value
                    adds.append(indent + body)
                continue
            k, v = nodes[name]
            want[name] = value
            s, e = k.start_mark.line, _end_line(v)
            note = re.match(r"\s+#.*$", lines[s][v.end_mark.column:]) if e == s + 1 else None
            edits.append((s, e, [lines[s][:k.start_mark.column] + body + (note.group(0) if note else "")]))
        if adds:
            end = max(_end_line(v) for _, v in item.value)
            edits.append((end, end, adds))
        for s, e, new in sorted(edits, reverse=True):
            lines[s:e] = new
    after = "\n".join(lines)
    got = yaml.safe_load(after) or {}
    expect = {**doc, "people": [want if i == at[0] else x for i, x in enumerate(people)]}
    if got != expect:
        raise ValueError("people.yaml を安全に書き換えられませんでした（チャットで AI に頼んでください）")
    _write(f, after)
    return list(change)


def add_person(data: Path, req: dict) -> str:
    name = str(req.get("name") or "").strip()
    key = person_key(name)
    if not key:
        raise ValueError("名前を入れてください（例: 田中さん）")
    if len(name) > 40:
        raise ValueError("名前は40文字までです")
    if any(key in [person_key(x.get("name")), *map(str, _as_list(x.get("aliases")))] for x in _people(data)):
        raise ValueError(f"「{key}」はもういます")
    fields = clean_fields(req)   # validate before the first write
    _validate_managers(_people(data), key, fields)
    onboarding_edit.add_person(data, {"name": name})
    update_person(data, name, fields)
    return key
