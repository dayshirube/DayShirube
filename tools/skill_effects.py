"""Local skill measurements. Never persist prompts, tool arguments or skill text."""
from __future__ import annotations

from collections import Counter, defaultdict
import hashlib
import json
from pathlib import Path
import re
import time
import uuid

import ai_history
import skill_grow
import skill_observations
import skill_trends

WEEK = 7 * 86400
RATINGS = ("helpful", "rework", "used", "unused")
REASONS = ("missing", "accuracy", "format", "intent")


def _hash(value):
    return hashlib.sha256(value.encode()).hexdigest()


def _db_enabled(db):
    return not db.execute("SELECT 1 FROM effect_settings WHERE key='disabled'").fetchone()


def configure(root, enabled):
    if type(enabled) is not bool:
        raise ValueError("Invalid setting")
    with ai_history._db(root) as db:
        db.execute("BEGIN IMMEDIATE")
        now = time.time()
        db.execute("INSERT OR IGNORE INTO effect_settings VALUES('since',?)", (now,))
        if enabled == _db_enabled(db):
            return
        db.execute("DELETE FROM skill_seen")
        if not enabled:
            db.execute("INSERT INTO effect_settings VALUES('disabled',?)", (now,))
        else:
            db.execute("INSERT INTO effect_gaps SELECT at,? FROM effect_settings WHERE key='disabled'", (now,))
            db.execute("DELETE FROM effect_settings WHERE key='disabled'")


def _identify(root, cwd, name, agent):
    """Resolve only known skills. Match the local picker precedence and follow managed links."""
    if not re.fullmatch(r"[\w.-]{1,100}", name) or name in (".", ".."):
        return None
    import skill_pick
    path = skill_pick.document(root, cwd, agent, name)
    if not path:
        return None
    path = path.resolve()
    if path.name != "SKILL.md" or path.stat().st_size > 2_000_000:
        return None
    scope = next((s for s, d in skill_grow._roots(root, [cwd]).items()
                  if (d / name / "SKILL.md") == path), None)
    return _hash(scope or str(path.parent.parent)), _hash(path.read_text(encoding="utf-8"))


class Request:
    """One logical request, including any replacement agent segments."""

    def __init__(self, root, cwd, agent, message, local=True):
        self.id = uuid.uuid4().hex[:12]
        self.root, self.cwd, self.at = root, cwd, time.time()
        self.agent = agent
        self.data = dict(agent=agent, area=_hash(str(cwd)), workspace=cwd == root,
                         state="skip", outcome="running", items={}, segments=[])
        self.selection = {}
        self.private = ai_history.no_record(message)
        self.active = False
        if not local or self.private:
            return
        try:
            with ai_history._db(root) as db:
                self.active = _db_enabled(db)
                if self.active:
                    db.execute("INSERT OR IGNORE INTO effect_settings VALUES('since',?)", (self.at,))
            if self.active:
                for match in re.finditer(r"(?<!\S)[/$]([\w.-]{1,100})(?=\s|$|[、。])", message):
                    self.add(match[1], "explicit")
        except Exception:
            self.active = False
            ai_history._warn(root)

    def add(self, name, source):
        if not self.active or not isinstance(name, str):
            return
        try:
            with skill_grow.change_lock(self.root):
                ident = _identify(self.root, self.cwd, name, self.agent)
                observed = time.time()
                if ident:
                    skill_observations.record(self.root, ident[0], name, ident[1], at=observed)
            if not ident and (source != "auto" or not re.fullmatch(r"[\w.-]{1,100}", name)):
                return
            scope, version = ident or (self.data["area"], "")
            key = _hash(scope + "/" + name)
            item = self.data["items"].setdefault(key, dict(name=name, scope=scope, version=version,
                                                         source=source, selected=False, ref=False, observed=observed))
            if item["version"] != version:
                item["changed"] = True
            if source == "auto":
                item["selected"] = True
            if source in ("reference", "agent"):
                item["ref"] = True
                if source == "agent" and item["source"] == "reference":
                    item["source"] = source
        except Exception:
            ai_history._warn(self.root)

    def picked(self):
        if self.active:
            self.data["state"] = self.selection.get("state", "skip")
            for name in self.selection.get("names", []):
                self.add(name, "auto")

    def save(self):
        if not self.active:
            return False
        try:
            with ai_history._db(self.root) as db:
                db.execute("BEGIN IMMEDIATE")
                if not _db_enabled(db) or db.execute(
                        "SELECT 1 FROM effect_gaps WHERE ending>?", (self.at,)).fetchone():
                    self.active = False
                    return False
                db.execute("INSERT OR REPLACE INTO effect_requests VALUES(?,?,?)",
                           (self.id, self.at, json.dumps(self.data)))
            return True
        except Exception:
            ai_history._warn(self.root)
            return False

    def bind(self, job, turn):
        if not self.active or turn.disabled:
            self.active = False
            return
        job["effects"] = self
        self.agent = turn.context["agent"]
        self.data["segments"].append([turn.token, self.agent])
        self.save()

    def tool(self, event):
        if event.get("k") != "tool":
            return
        value = str(event.get("text") or "")
        if event.get("name") == "Skill":
            self.add(value.strip().lstrip("/"), "agent")
        elif event.get("name") == "Read" and value.endswith("/SKILL.md"):
            self.add(Path(value).parent.name, "reference")

    def finish(self, completed=True):
        if not self.active or not self.data["items"]:
            return []
        for item in self.data["items"].values():
            if not item["version"]:
                continue
            try:
                if _identify(self.root, self.cwd, item["name"], self.agent) != (item["scope"], item["version"]):
                    item["changed"] = True
            except Exception:
                item["changed"] = True
        self.data["outcome"] = "complete" if completed else "failed"
        if self.save() and completed:
            return [{"key": key, "name": item["name"]} for key, item in self.data["items"].items()]
        return []


def source(root, rid, key, parts):
    cutoff = time.time() - ai_history.RETENTION
    with ai_history._db(root) as db:
        row = db.execute("SELECT body FROM effect_requests WHERE id=? AND at>?", (rid, cutoff)).fetchone()
        if not row or not _db_enabled(db):
            return {}
        data = json.loads(row[0])
        if not data["segments"] or key not in data["items"] or data.get("outcome") != "complete":
            return {}
        segment = data["segments"][0][0]
        turn = db.execute("SELECT context FROM turns WHERE segment=? AND at>?", (segment, cutoff)).fetchone()
    ctx = json.loads(turn[0]) if turn else {}
    if ctx.get("request") != rid or not ctx.get("source_native") or ctx.get("origin") != segment:
        return {}
    return ai_history.source_for_context(ctx, parts, reply=True)


_UNSET = object()


def rate(root, rid, key, rating, reason="", *, revision=_UNSET):
    if rating not in (*RATINGS, "") or not all(isinstance(x, str) for x in (rid, key)):
        raise ValueError("Invalid rating")
    if reason not in (*REASONS, "") or (reason and rating != "rework"):
        raise ValueError("Invalid rework reason")
    with ai_history._db(root) as db:
        db.execute("BEGIN IMMEDIATE")
        row = db.execute("SELECT at,body FROM effect_requests WHERE id=? AND at>?",
                         (rid, time.time() - ai_history.RETENTION)).fetchone()
        if not _db_enabled(db) or not row:
            raise ValueError("評価できる期間が終了したか、測定が停止しています")
        data = json.loads(row[1])
        if not data["segments"] or key not in data["items"]:
            raise ValueError("Unknown skill")
        if data.get("outcome") in ("failed", "running"):
            raise ValueError("この依頼は完了していません")
        item = data["items"][key]
        current = item.get("revision", 0)
        if revision is not _UNSET and (type(revision) is not int or revision != current):
            return dict(ok=False, conflict=True, revision=current,
                        rating=item.get("rating", ""), reason=item.get("reason", ""))
        item["revision"] = current + 1
        item["rating"] = rating
        if reason:
            item["reason"] = reason
        else:
            item.pop("reason", None)
        db.execute("UPDATE effect_requests SET body=? WHERE id=?", (json.dumps(data), rid))
        return dict(ok=True, revision=current + 1, rating=rating, reason=reason)


def counts(items):
    votes = Counter(i.get("rating") or "unknown" for i in items)
    return dict(reasons=dict(Counter(i["reason"] for i in items if i.get("reason") in REASONS)),
                total=len(items), unknown=votes["unknown"], unused=votes["unused"],
                used=votes["used"] + votes["helpful"] + votes["rework"],
                rated=votes["helpful"] + votes["rework"], rework=votes["rework"],
                eligible=len(items) - votes["unused"], refs=sum(i["ref"] for i in items))


def compare(items, change, changes, now, since, gaps=()):
    short = _compare_window(items, change, changes, now, since, gaps, WEEK)
    if short["state"] != "few" or now < change["at"] + 2 * WEEK:
        return short
    # Expand only for insufficient coverage, never based on the observed delta.
    long = _compare_window(items, change, changes, now, since, gaps, 2 * WEEK)
    return long if long["state"] in ("ok", "few") else short


def _compare_window(items, change, changes, now, since, gaps, span):
    at = change["at"]
    begin, end = at - span, at + span
    window = [r for r in items if begin <= r["at"] < end]
    # Stop each side at the nearest other edit, even if a restore reused the same digest.
    boundaries = [t for c in changes for t in
                  (c.get("reverted"), c.get("start"), c["at"] if c["id"] != change["id"] else None) if t]
    left = max([begin] + [t for t in boundaries if t < at])
    right = min([end] + [t for t in boundaries if t >= at])
    valid = [r for r in window if left <= r["at"] < right
             and not r["mixed"] and not r.get("changed") and r["version"]
             and r["version"] == change["before" if r["at"] < at else "after"]]
    sides = [[r for r in valid if (r["at"] < at) == side] for side in (True, False)]
    before, after = map(counts, sides)
    needs = [max(0, 10 - c["rated"], (c["eligible"] + 1) // 2 - c["rated"]) for c in (before, after)]
    result = dict(id=change["id"], at=at, days=span // 86400, before=before, after=after,
                  excluded=len(window)-len(valid))
    if begin < max(now - ai_history.RETENTION, since) or any(a < end and b > begin for a,b in gaps):
        state = "missing"
    elif any((c["id"] != change["id"] and begin <= c["at"] and c.get("start", c["at"]) < end)
             or (c["reverted"] and begin <= c["reverted"] < end) for c in changes):
        state = "edited"
    elif any(not r["mixed"] and not r.get("changed") and
             (not r["version"] or r["version"] != change["before" if r["at"] < at else "after"]) for r in window):
        state = "version"
    elif now < end:
        state = "pending"
    elif any(needs):
        state = "few"
        # Only actionable, unanswered entries can close the gap. Never promote holds.
        pending = [[(r["rid"], r["key"]) for r in side
                    if not r.get("rating") and r.get("outcome") == "complete"] for side in sides]
        if all(len(entries) >= n for entries, n in zip(pending, needs)):
            result["needed"] = sum(needs)
            result["_priority"] = [pair for entries, n in zip(pending, needs) if n for pair in entries]
    else:
        state = "ok"
        result["delta"] = round(100 * (after["rework"]/after["rated"] - before["rework"]/before["rated"]), 1)
    return dict(result, state=state)


def _detected_counts(items, change, history):
    # The interval is uncertain. Do not combine separate periods of the same version.
    start, end = change["start"], change["at"]
    edges = [t for c in history if c["id"] != change["id"]
             for t in (c["at"], c.get("start"), c.get("reverted")) if t]
    lower = max((t for t in edges if t <= start), default=0)
    upper = min((t for t in edges if t > end), default=float("inf"))
    window = [r for r in items if lower <= r.get("observed", r["at"]) < upper]
    valid = [r for r in window if not r["mixed"] and not r.get("changed")]
    before = counts([r for r in valid if r.get("observed", r["at"]) <= start and r["version"] == change["before"]])
    after = counts([r for r in valid if r.get("observed", r["at"]) >= end and r["version"] == change["after"]])
    return dict(id=change["id"], state="detected", at=end, start=start, before=before, after=after,
                excluded=len(window)-before["total"]-after["total"])


def report(root, agent="", area="", folders=()):
    import skill_versions
    now = time.time()
    areas, agents = {}, set()
    with ai_history._db(root) as db:
        db.execute("BEGIN")
        enabled = _db_enabled(db)
        since = db.execute("SELECT at FROM effect_settings WHERE key='since'").fetchone()
        gaps = db.execute("SELECT start,ending FROM effect_gaps").fetchall()
        if not enabled:
            gaps.append((db.execute("SELECT at FROM effect_settings WHERE key='disabled'").fetchone()[0], now))
        records = db.execute("SELECT id, at, body FROM effect_requests WHERE at>? ORDER BY at DESC",
                             (now - (skill_trends.DAYS + 1) * 86400,)).fetchall()
        trends = skill_trends.report(db, records, now, agent, area, agents, areas)
    versions = defaultdict(list)
    for v in skill_versions.measurements(root, folders):
        v["origin"] = _hash(_hash(v["scope"]) + "/" + v["skill"])
        target = _hash(_hash(v["dest"]) + "/" + v["skill"])
        versions[target].append(v)
    for v in skill_observations.detected(root):
        versions[v["key"]].append(v)
    totals = Counter()
    groups = defaultdict(list)
    priority = {}
    for rid, at, body in records:
        if at <= now - ai_history.RETENTION:
            continue
        data = json.loads(body)
        a, place = data["agent"], data["area"]
        agents.add(a)
        areas[place] = data["workspace"]
        if (agent and a != agent) or (area and place != area):
            continue
        totals[data["state"]] += 1
        delivered = bool(data["segments"])
        if data["state"] == "selected" and not delivered:
            totals["failedDelivery"] += 1
        for key, item in data["items"].items():
            groups[key].append(dict(item, key=key, at=at, rid=rid, agent=a, area=place, delivered=delivered,
                                    outcome=data.get("outcome"),
                                    mixed=len({s[1] for s in data["segments"]}) > 1))
    # A copy can have only pre-change data. Keep those counts on the origin until first use.
    for target, changes in list(versions.items()):
        if target not in groups:
            for change in changes:
                origin = change.get("origin", target)
                if origin != target and origin in groups:
                    versions[origin].append(dict(change, only_origin=True))
    rows = []
    for key, all_items in groups.items():
        items = [r for r in all_items if r["delivered"]]
        auto = [i for i in items if i["source"] == "auto"]
        comparisons = []
        for c in versions[key]:
            origin = c.get("origin", key)
            copied = origin != key or c.get("only_origin", False)
            history = versions[key]
            candidates = items
            if c.get("only_origin"):
                candidates = [i for i in items if i["at"] < c["at"]]
            elif copied:
                history = history + versions[origin]
                candidates = [i for i in items if i["at"] >= c["at"]]
                if c["linked"]:
                    candidates += [i for i in groups.get(origin, ()) if i["delivered"] and i["at"] < c["at"]]
            subsets = defaultdict(list)
            for r in candidates:
                subsets[r["agent"], r["area"], r["source"]].append(r)
            for (a, p, s), part in subsets.items():
                if c.get("detected"):
                    result = _detected_counts(part, c, history)
                elif not c["linked"]:
                    result = dict(id=c["id"], at=c["at"], state="unlinked")
                else:
                    result = compare(part, c, history, now, since[0] if since else 0, gaps)
                for pair in result.pop("_priority", ()):
                    priority[pair] = min(priority.get(pair, result["needed"]), result["needed"])
                if result["state"] == "unlinked" or result["before"]["total"] or result["after"]["total"] or result["excluded"]:
                    comparisons.append(dict(result, agent=a, area=p, source=s, copied=copied, direct=c.get("direct")))
        total = counts(items)
        rows.append(dict(key=key, name=all_items[0]["name"], selected=sum(i["selected"] for i in all_items),
                         auto=counts(auto), total=total, comparisons=comparisons, reasons=total["reasons"],
                         sources=dict(Counter(i["source"] for i in items)),
                         recent=[{k:i.get(k) for k in ("rid","agent","area","at","source","rating","reason","ref",
                                                       "outcome","revision","version","changed")} for i in items]))
    for row in rows:
        for r in row["recent"]:
            needed = priority.get((r["rid"], row["key"]))
            if needed:
                r["needed"] = needed
    rows.sort(key=lambda r: (-r["total"]["total"], -r["selected"]))
    labels = {_hash(str(Path(f).resolve())): Path(f).name for f in folders}
    return dict(enabled=enabled, labels={k:labels[k] for k in areas if k in labels}, agents=sorted(agents), areas=areas, totals=dict(totals), rows=rows,
                trends=trends, since=since[0] if since else None)
