# Part of tasks.py: add one-off events read from a calendar screenshot (`tasks.py event`).
#
# Not standalone. tasks.py loads the parts in number order into one namespace.
# The rules live in tools/schedule_import.py; this file reads the profile and daily plans and writes the events.
from __future__ import annotations

EVENT_LABEL = {"add": "追加", "known": "登録済み", "fixed": "固定会議と同じ", "bad": "読めない"}


def event_import(events: list, dry: bool = False) -> dict:
    """Check events [{date, time, title, project?}] and append the new ones to profile.yaml schedule_exceptions."""
    import schedule_import as si
    if not isinstance(events, list):
        raise ValueError("JSON は予定の配列にしてください")
    profile = load_profile()
    known = list(profile.get("schedule_exceptions") or [])
    rows = []
    for ev in events:
        day = None
        try:
            day = dt.date.fromisoformat(str((ev or {}).get("date"))[:10])
        except (ValueError, AttributeError):
            pass
        fixed = [m for m in meetings_for({**profile, "schedule_exceptions": []}, day)] if day else []
        r = si.check_event(ev, known, fixed)
        if r["status"] == "add":
            known.append(r["event"])  # dedupe within the same batch too
            f = DATA / "daily" / f"{r['event']['date']}.md"
            try:
                blocks = parse_daily(f).get("blocks") or [] if f.exists() else []
            except Exception:
                blocks = []
            r["overlaps"] = [f"{b['start']}-{b['end']} {b['title']}" for b in si.overlaps(blocks, r["event"]["time"])]
        rows.append(r)
    new = [r["event"] for r in rows if r["status"] == "add"]
    if new and not dry:
        path = DATA / "profile.yaml"
        text = path.read_text(encoding="utf-8")
        out = si.insert(text, new)
        yaml.safe_load(out)  # refuse to write a broken file
        path.write_text(out, encoding="utf-8")
    return {"rows": rows, "added": 0 if dry else len(new), "dry": dry}


def event_cli(args: list[str]) -> int:
    import json as _json
    if not args or args[0] not in ("import", "list"):
        print("使い方: tasks.py event import <JSONのファイル|-> [--dry] / event list [YYYY-MM-DD]")
        return 1
    if args[0] == "list":
        day = to_date(args[1]) if len(args) > 1 else dt.date.today()
        for m in meetings_for(load_profile(), day):
            tag = "単発" if m.get("date") else "固定"
            print(f"- {m['time']} {m.get('title', '')}（{tag}）")
        return 0
    rest = [a for a in args[1:] if a != "--dry"]
    src = rest[0] if rest else "-"
    raw = sys.stdin.read() if src == "-" else Path(src).read_text(encoding="utf-8")
    try:
        res = event_import(_json.loads(raw), dry="--dry" in args)
    except (ValueError, yaml.YAMLError) as ex:
        print(f"✗ {ex}")
        return 1
    for r in res["rows"]:
        ev = r["event"] if isinstance(r["event"], dict) else {}
        line = f"- [{EVENT_LABEL[r['status']]}] {ev.get('date', '?')} {ev.get('time', '?')} {ev.get('title', '')}"
        if r["why"]:
            line += f"（{r['why']}）"
        print(line)
        for o in r.get("overlaps") or []:
            print(f"    ⚠ 時間割と重なる: {o}")
    n = sum(1 for r in res["rows"] if r["status"] == "add")
    print(f"→ {n}件を追加できます（--dry なので書いていません）" if res["dry"] else f"→ {res['added']}件を data/profile.yaml の schedule_exceptions に追加しました")
    return 0
