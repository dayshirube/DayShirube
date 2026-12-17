"""Local calendar-day totals. Never retain request IDs, versions, reasons or text."""
from collections import defaultdict
from datetime import date
import json

DAYS = 90
PERIOD = 30


def day(at):
    return date.fromtimestamp(at).toordinal()


def daily(records, today):
    totals = defaultdict(lambda: [0, 0, 0])
    for at, body in records:
        try:
            d = day(at)
            if not today - DAYS < d <= today:
                continue
            data = json.loads(body)
            if not data["segments"]:
                continue
            for key, item in data["items"].items():
                rating = item.get("rating")
                bucket = totals[d, key, item["name"], data["agent"], data["area"], data["workspace"]]
                bucket[0] += 1
                bucket[1] += rating in ("helpful", "rework")
                bucket[2] += rating == "rework"
        except (ValueError, TypeError, KeyError, AttributeError, OverflowError, OSError):
            # A damaged old record must not prevent retention cleanup.
            continue
    for key, counts in totals.items():
        yield (*key, *counts)


def archive(db, cutoff, now):
    """Run inside the same write transaction as deletion, including partial days."""
    today = day(now)
    db.execute("DELETE FROM effect_daily WHERE day<=?", (today - DAYS,))
    expired = db.execute("SELECT at,body FROM effect_requests WHERE at<=?", (cutoff,))
    db.executemany("""INSERT INTO effect_daily VALUES (?,?,?,?,?,?,?,?,?)
                      ON CONFLICT(day,skill_key,agent,area) DO UPDATE SET
                      total=total+excluded.total, rated=rated+excluded.rated,
                      rework=rework+excluded.rework""", daily(expired, today))


def report(db, records, now, agent, area, agents, areas):
    today = day(now)
    archived = db.execute("SELECT * FROM effect_daily WHERE day>? AND day<=?", (today-DAYS, today))
    live = daily(((at, body) for _, at, body in records), today)
    rows = {}
    for source in (archived, live):
        for d, key, name, a, place, workspace, total, rated, rework in source:
            agents.add(a)
            areas[place] = bool(workspace)
            if (agent and agent != a) or (area and area != place):
                continue
            if key not in rows:
                rows[key] = dict(key=key, name=name, buckets=[
                    dict(total=0, rated=0, rework=0) for _ in range(DAYS // PERIOD)])
            bucket = rows[key]["buckets"][(today-d) // PERIOD]
            bucket["total"] += total
            bucket["rated"] += rated
            bucket["rework"] += rework
    return sorted(rows.values(), key=lambda r: (-sum(b["total"] for b in r["buckets"]), r["name"]))
