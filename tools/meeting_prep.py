"""Local meeting preparation. One snapshot per occurrence, never a task mutation."""
from __future__ import annotations

from collections import Counter
from datetime import datetime, timedelta, date
import hashlib
import json
import os
from pathlib import Path
import tempfile

STALE = "予定か記録が変わりました。読み直してください。"


def stamp(value):
    raw = json.dumps(value, sort_keys=True, default=str, ensure_ascii=False)
    return hashlib.sha256(raw.encode()).hexdigest()


def save(path, state):
    fd, name = tempfile.mkstemp(dir=path.parent, prefix=".prep-")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as stream:
            json.dump(state, stream, ensure_ascii=False, indent=2)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(name, path)
    finally:
        Path(name).unlink(missing_ok=True)


def upcoming(now, profile, meetings_for):
    events = {}
    for offset in range(8):
        day = now.date() + timedelta(days=offset)
        for item in meetings_for(profile, day):
            title = item.get("title")
            try:
                start, end = item["time"].split("-")
                h, m = map(int, start.split(":"))
                a, b = map(int, end.split(":"))
                at = datetime.combine(day, datetime.min.time()).replace(hour=h, minute=m)
            except (ValueError, KeyError):
                continue
            length = (a-h)*60 + b-m
            if not title or at <= now or not 0 < length <= 1440 or not (0 <= b < 60 and 0 <= a*60+b <= 1440):
                continue
            series = stamp([day.weekday(), start, title, item.get("report_to"), item.get("report_projects")])
            key = stamp([series, str(day)])
            event = dict(key=key, series=series, title=title, day=str(day), time=item["time"],
                         minutes=length, version=stamp(item), projects=item.get("report_projects") or [])
            # Indistinguishable meetings cannot safely share a decision.
            events[key] = None if key in events else event
    return {k: v for k, v in events.items() if v}


def sources(projects):
    ids = Counter(t.get("id") for p in projects for t in p["tasks"])
    groups = Counter(p.get("id") for p in projects)
    result = {}
    for p in projects:
        if not p.get("id") or groups[p["id"]] != 1:
            continue
        for t in p["tasks"]:
            key = t.get("id")
            if not key or ids[key] != 1 or t.get("status") != "done" or not t.get("title"):
                continue
            try:
                touched = date.fromisoformat(str(t.get("last_touched"))[:10])
            except ValueError:
                continue
            result[key] = dict(id=key, title=t["title"], project=p["id"], group=p.get("name") or p["id"],
                               touched=str(touched), owner=t.get("assignee") or "", version=stamp(t))
    return result


def plans(event, rows, settings):
    base, extra, minimum = (settings.get(k) for k in ("base", "extra", "minimum"))
    if not all(type(n) is int and 1 <= n <= 1440 for n in (base, extra, minimum)):
        raise ValueError("時間を分単位で入力してください。")
    count = settings["count"]
    if (type(count) is not int or count not in (1, 2) or not count <= len(rows)
            or len({r["id"] for r in rows}) != len(rows)):
        raise ValueError("異なる仕事を選んでください。")
    options = []
    for size in range(1, count+1):
        if settings.get("fixed") and size != count:
            continue
        durations = [base, extra][:size]
        remaining = event["minutes"] - sum(durations)
        if remaining < minimum:
            continue
        # Keep structured drafts in the workspace, localize only when displaying or copying.
        options.append(dict(report=[r["id"] for r in rows], demo=[r["id"] for r in rows[:size]],
                            agenda=[[r["id"], n] for r, n in zip(rows, durations)], questions=remaining,
                            reserve=[r["id"] for r in rows[size:count]]))
    if not options:
        raise ValueError("質疑の時間が足りません。条件を見直してください。")
    return options


def handle(root: Path, req, projects, profile, meetings_for, now=None, *, suggestion=None):
    """Called inside the workspace write lock, including validation and atomic replace."""
    now = now or datetime.now()
    path = root / "meeting-prep.json"
    if path.is_symlink():
        raise ValueError("会議の準備を読み書きできませんでした。")
    state = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {"entries": {}, "rules": {}}
    entries, rules = state["entries"], state["rules"]
    events = upcoming(now, profile, meetings_for)
    all_rows = sources(projects)
    action = req.get("action")
    key = req.get("key", "")
    old = entries.get(key)
    event = events.get(key)

    def eligible(e, row):
        delta = (date.fromisoformat(e["day"]) - date.fromisoformat(row["touched"])).days
        return (0 <= delta < 7 and row["touched"] <= str(now.date())
                and (not e["projects"] or row["project"] in e["projects"]))

    def valid(entry):
        e = entry["event"]
        return (events.get(e["key"]) == e
                and all(all_rows.get(r["id"]) == r for r in entry["rows"])
                and (entry["status"] == "adopted" or not entry["transfer"]
                     or entry["transfer"] == transfer(e)))

    def scope(entry):
        rows = entry["rows"]
        return stamp([entry["event"]["series"], rows[0]["project"], sorted(set(r["owner"] for r in rows))])

    def repeats(entry):
        # Require three independent consecutive occurrences, not three clicks.
        prior = {x["event"]["day"] for x in entries.values()
                 if x["status"] == "adopted" and scope(x) == scope(entry)
                 and all(all_rows.get(r["id"]) == r for r in x["rows"])}
        day = date.fromisoformat(entry["event"]["day"])
        return all(str(day-timedelta(weeks=w)) in prior for w in range(3))

    def transfer(e):
        rule = rules.get(e["series"])
        if not rule or e["day"] != rule["next"]:
            return None
        source = entries.get(rule["source"])
        if not source or not repeats(source) or source["status"] != "adopted":
            return {"blocked": True}
        # Never carry over the decision or approve new records. Only prefill the report candidates.
        rows = [r for r in all_rows.values() if eligible(e, r) and r["project"] == source["rows"][0]["project"]]
        owners = {r["owner"] for r in source["rows"]}
        if not rows or any(r["owner"] not in owners for r in rows) or len({r["title"] for r in rows}) != len(rows):
            return {"blocked": True}
        return {"ids": [r["id"] for r in rows], "mode": rule["mode"], "source": rule["source"],
                "project": rows[0]["project"]}

    def due(entry):
        return str(date.fromisoformat(entry["event"]["day"])+timedelta(weeks=1))

    def can_offer(entry):
        e = entry["event"]
        if entry["status"] != "adopted" or e["series"] in rules or due(entry) <= str(now.date()):
            return False
        if e["day"] > str(now.date()) and not valid(entry):
            return False
        return repeats(entry) and not any(
            x["event"]["series"] == e["series"] and x["event"]["day"] == due(entry)
            for x in entries.values())

    if action != "read":
        if req.get("revision") != stamp(state):
            raise ValueError(STALE)
        if action == "prepare":
            if not event or req.get("version") != event["version"] or (old and old["status"] == "adopted"):
                raise ValueError(STALE)
            refs = req.get("refs", [])
            rows = [all_rows.get(ref.get("id")) for ref in refs]
            if not rows or any(not r or not eligible(event, r) or ref.get("version") != r["version"]
                               for ref, r in zip(refs, rows)):
                raise ValueError(STALE)
            if len({r["project"] for r in rows}) != 1:
                raise ValueError("同じ大枠から選んでください。")
            settings = {k: req.get(k) for k in ("base", "extra", "minimum", "fixed")}
            settings["count"] = req.get("count", len(rows))
            if type(settings["fixed"]) not in (bool, type(None)):
                raise ValueError(STALE)
            variants = plans(event, rows, settings)
            trial = transfer(event)
            if req.get("transfer") and (not trial or trial.get("blocked")):
                raise ValueError(STALE)
            if not req.get("transfer"):
                trial = None
            elif any(r["id"] not in trial["ids"] for r in rows):
                raise ValueError(STALE)
            entries[key] = dict(event=event, rows=rows, settings=settings, status="pending",
                                variants=variants, transfer=trial)
            if suggestion is not None:
                entries[key]["suggestion"] = suggestion
        elif not old:
            raise ValueError(STALE)
        elif action == "hold" and old["status"] == "pending":
            old["status"] = "held"
        elif action == "adopt" and old["status"] in ("pending", "held"):
            pick = req.get("pick")
            if not valid(old) or type(pick) is not int or not 0 <= pick < len(old["variants"]):
                raise ValueError(STALE)
            if not old["transfer"] and rules.get(event["series"], {}).get("next", "9999-12-31") <= event["day"]:
                rules.pop(event["series"])
            old.update(status="adopted", pick=pick, adopted=now.isoformat(timespec="seconds"))
            if old["transfer"]:
                mode = rules.pop(event["series"])["mode"]
                if mode == "repeat" and repeats(old):
                    rules[event["series"]] = dict(source=key, mode=mode,
                                                  next=str(date.fromisoformat(event["day"])+timedelta(weeks=1)))
        elif action == "undo" and old["status"] == "adopted":
            old.pop("pick")
            old.pop("adopted")
            old.update(status="held", transfer=None)
            rule = rules.get(old["event"]["series"])
            if rule and rule["source"] == key:
                rules.pop(old["event"]["series"])
        elif action == "remove" and old["status"] != "adopted":
            del entries[key]
        elif action == "stop" and rules.get(old["event"]["series"], {}).get("source") == key:
            rules.pop(old["event"]["series"], None)
        elif action in ("once", "repeat") and can_offer(old):
            if action == "repeat" and not old["transfer"]:
                raise ValueError(STALE)
            e = old["event"]
            rules[e["series"]] = dict(source=key, next=due(old), mode=action)
        else:
            raise ValueError(STALE)
        save(path, state)

    items = []
    for entry in entries.values():
        rule = rules.get(entry["event"]["series"])
        items.append(dict(entry, valid=valid(entry), offer=can_offer(entry),
                          rule=rule if rule and rule["source"] == entry["event"]["key"] else None))
    items.sort(key=lambda x: (x["event"]["day"], x["event"]["time"]))
    return dict(revision=stamp(state), entries=items,
                events=[dict(e, transfer=transfer(e), since=str(date.fromisoformat(e["day"])-timedelta(days=6)))
                        for e in events.values()],
                rows=[r for r in all_rows.values() if str(now.date()-timedelta(days=6)) <= r["touched"] <= str(now.date())])
