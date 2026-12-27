"""Person-specific follow-ups. Keep proposed facts separate from approved context."""
from __future__ import annotations

import datetime as dt
import json
import re
import secrets
from pathlib import Path

from file_lock import exclusive
from people_edit import resolve, person_key, _write

FILE = "people-followup.json"
KINDS = {"topic", "give", "wait", "memory"}


def load(data: Path) -> list[dict]:
    path = data / FILE
    if not path.exists():
        return []
    rows = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(rows, list) or any(
        not isinstance(r, dict) or r.get("kind") not in KINDS
        or not all(isinstance(r.get(k), str) and r[k] for k in ("id", "who", "text", "date"))
        or r.get("state") not in ("open", "review", "done") for r in rows
    ):
        raise ValueError("メンバーの引き継ぎを読み込めません")
    return rows


def normalized(text):
    return re.sub(r"\s+", "", text).rstrip("。.")


def task_titles(projects, people):
    """Index exact titles once. Never attribute a shared alias to either person."""
    owners = {}
    for person in people:
        key = person_key(person.get("name"))
        aliases = person.get("aliases") or []
        for name in [key, *(aliases if isinstance(aliases, list) else [aliases])]:
            if name:
                owners.setdefault(str(name), set()).add(key)
    titles = {}
    for project in projects:
        for task in project.get("tasks") or []:
            if not task.get("id") or not task.get("title"):
                continue
            for field in ("people", "deliver_to", "assignee", "waiting_for"):
                values = task.get(field) or []
                for name in values if isinstance(values, list) else [values]:
                    keys = owners.get(person_key(name), set())
                    if len(keys) == 1:
                        pair = (next(iter(keys)), normalized(task["title"]))
                        titles.setdefault(pair, set()).add(task["id"])
    return {pair: next(iter(ids)) for pair, ids in titles.items() if len(ids) == 1}


def screen(data: Path, projects, people):
    """Only approved action text and review counts belong in the list payload."""
    topics, actions, counts = [], [], {}
    try:
        rows = load(data)
    except (OSError, ValueError):
        rows = []
    titles = task_titles(projects, people) if rows else {}
    for r in rows:
        if r["state"] == "done" or r.get("hidden"):
            continue
        who, kind = r["who"], r["kind"]
        linked = titles.get((who, normalized(r["text"]))) if kind in ("give", "wait") else None
        if r["state"] == "review":
            if not linked:
                counts[who] = counts.get(who, 0) + 1
        elif kind == "topic":
            topics.append({"who": who, "kind": kind, "text": r["text"]})
        elif kind in ("give", "wait"):
            actions.append({"who": who, "kind": kind, "task": linked} if linked else
                           {k: r.get(k, "") for k in ("who", "kind", "text", "date", "due")})
    return {"people_topics": topics, "people_actions": actions, "people_reviews": counts}


def _text(req, key, required=False):
    value = req.get(key, "")
    if not isinstance(value, str) or len(value) > 500 or (required and not value.strip()):
        raise ValueError("内容と根拠はそれぞれ500字以内で入力してください")
    return value.strip()


def change(data: Path, req: dict) -> dict:
    who = resolve(data, _text(req, "who", True))
    with exclusive(data.parent / ".bridge" / "people-followup.lock"):
        rows = load(data)
        own = [r for r in rows if r["who"] == who]
        op = req.get("op")
        if op in ("add", "propose", "dismiss"):
            kind = _text(req, "kind")
            if kind not in KINDS or (kind == "memory" and op != "propose"):
                raise ValueError("記憶は候補から選んでください")
            text = _text(req, "text", True)
            source = _text(req, "source", op == "propose")
            due = _text(req, "due")
            if due:
                due = dt.date.fromisoformat(due).isoformat()
            origin = _text(req, "origin")
            row = next((r for r in own if (origin and r.get("origin") == origin)
                        or (r["kind"] == kind and r["text"] == text and r["state"] != "done")), None)
            if row:
                # An explicit personal reminder takes precedence over a pending suggestion.
                if op == "add" and kind == "topic" and row["state"] == "review":
                    row.update(state="open", revision=row.get("revision", 0) + 1)
                    _write(data / FILE, json.dumps(rows, ensure_ascii=False, indent=2) + "\n")
                return row
            row = dict(id=secrets.token_hex(8), date=dt.date.today().isoformat(), who=who,
                       text=text, kind=kind, source=source, due=due, origin=origin,
                       state="review" if op == "propose" else "done" if op == "dismiss" else "open",
                       hidden=op == "dismiss")
            rows.append(row)
        else:
            row = next((r for r in own if r["id"] == req.get("id")), None)
            if not row or req.get("revision", 0) != row.get("revision", 0):
                raise ValueError("最新のカードを開き直してください")
            if op == "delete":
                rows.remove(row)
            elif op == "edit":
                row["text"] = _text(req, "text", True)
            elif op == "accept" and row["state"] == "review":
                row["state"] = "open"
            elif op == "wait" and row["kind"] == "topic" and row["state"] == "open":
                row.update(kind="wait", date=dt.date.today().isoformat())
            elif op == "done" and row["kind"] != "memory":
                row["state"] = "done"
            elif op == "reopen" and row["state"] == "done":
                row["state"] = "open"
            else:
                raise ValueError("操作を選び直してください")
            row["revision"] = row.get("revision", 0) + 1
        _write(data / FILE, json.dumps(rows, ensure_ascii=False, indent=2) + "\n")
        return row


def detail(data, name, minutes, projects):
    """Use explicit task IDs first. Only infer a match from a unique, exact, person-scoped title."""
    from people_edit import _people
    from people_index import past_homework

    who = resolve(data, name)
    people = _people(data)
    person = next(p for p in people if person_key(p.get("name")) == who)
    names = [who]
    aliases = person.get("aliases") or []
    for alias in aliases if isinstance(aliases, list) else [aliases]:
        try:
            if resolve(data, alias) == who:
                names.append(str(alias))
        except ValueError:
            continue
    rows = [r for r in load(data) if r["who"] == who]
    tasks = {t["id"]: (t, p) for p in projects for t in p["tasks"] if t.get("id")}

    titles = task_titles(projects, people)

    def match(text):
        uid = titles.get((who, normalized(text)))
        return [uid] if uid else []

    def active(uid):
        t, p = tasks[uid]
        return t.get("status") not in ("done", "dropped") and p.get("status") != "done"

    pending, linked, handled = [], set(), set()
    for r in rows:
        if r["kind"] in ("give", "wait") and not r.get("hidden"):
            handled.add((r["kind"], normalized(r["text"])))
            ids = match(r["text"]) if r["state"] != "done" else []
            if ids:
                linked.update(ids)
                r["linked"] = ids[0]
    origins = {r.get("origin") for r in rows}
    for item in past_homework(names, minutes):
        ids = item["tasks"] or match(item["text"])
        linked.update(uid for uid in ids if uid in tasks)
        if ids and all(uid in tasks for uid in ids):
            continue
        if item["origin"] in origins or (item["kind"], normalized(item["text"])) in handled:
            continue
        pending.append(item)
    return {"followups": rows, "homework": pending,
            "linked": sorted(uid for uid in linked if active(uid))}
