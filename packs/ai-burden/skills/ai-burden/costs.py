"""What each AI turn cost, by the prices of the "token-coach" pack. Without that pack there are simply no costs.

token-coach is only read, never changed: its parser and its price table are used on the transcripts of the measured chats.
A finished turn is worked out once and kept in .bridge/ai-burden-costs.json, because the AI tools delete old transcripts.
"""
from bisect import bisect_right
from collections import defaultdict
import importlib.util
from pathlib import Path
import sys
import time

SETTLE = 60          # A transcript can lag a little behind the end of a run
GIVE_UP = 2 * 86400  # After this a turn without a transcript stays without a cost


def history_allowed(ws: Path) -> bool:
    """Missing, malformed and legacy settings must never imply permission."""
    try:
        import yaml
    except ImportError:
        return False
    try:
        profile = yaml.safe_load((ws / "data/profile.yaml").read_text(encoding="utf-8"))
        return (profile.get("preferences") or {}).get("token_coach_history") is True
    except (OSError, AttributeError, ValueError, yaml.YAMLError):
        return False


def token_coach(ws: Path):
    if not history_allowed(ws):
        return None
    inner = "token-coach/skills/token-coach/collect.py"
    script = ws / "packs" / inner
    if not script.is_file():   # the bundled copy, and only for people who already use that pack
        script = Path(__file__).resolve().parents[3] / inner
        if not (ws / "data/pack-store/token-coach").is_dir() or not script.is_file():
            return None
    sys.path.insert(0, str(script.parent))
    try:
        spec = importlib.util.spec_from_file_location("token_coach_collect", script)
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        return module
    finally:
        sys.path.remove(str(script.parent))


def steps_of(coach, path: Path, ai: str, kind: str, seen: set) -> list | None:
    """(time, dollars) of every step in one transcript. None when a model has no known price."""
    data = coach.parse_all([(kind, str(path))]).get(str(path))
    calls = [c for c in sorted((data or {}).get("calls") or []) if not (c[8] in seen or seen.add(c[8]))]
    if not calls:
        return []
    out = coach.analyse([{**data, "ai": ai, "kind": kind, "sub": False, "sid": "x", "calls": calls}])
    sessions, unknown = out[4], out[5]
    return None if unknown else [(s[0], s[5] / 1e4) for x in sessions.values() for s in x["trace"]["steps"]]


def turn_costs(ws: Path, rows: list[dict], ids_of: dict, read_json, write_json, now: float | None = None) -> dict:
    """{job: dollars}. ids_of: a DayShirube chat to every transcript id it has used."""
    now = now or time.time()
    file = ws / ".bridge/ai-burden-costs.json"
    known = read_json(file, {}).get("jobs", {})
    want = [r for r in rows if r["job"] not in known and r["ended"] and r["ended"] + SETTLE < now < r["ended"] + GIVE_UP]
    if not want:
        return known
    try:
        coach = token_coach(ws)
        if not coach:
            return known
        chats = {r["chat"] for r in want}
        owner = {i: chat for chat in chats for i in ids_of.get(chat) or [chat]}
        files = defaultdict(list)
        oldest = min(r["started"] for r in want)
        for ai, kind, root, pattern in coach.sources():
            for f in root.glob(pattern) if root.is_dir() else []:
                name = f.relative_to(root).parts[1].removesuffix(".jsonl") if kind == "claude" else f.stem[-36:]
                if name in owner and f.stat().st_mtime >= oldest:
                    files[owner[name]].append((f, ai, kind))
        starts = defaultdict(list)
        for r in rows:
            if r["chat"] in chats:
                starts[r["chat"]].append((r["started"], r["job"]))
        wanted, fresh = {r["job"] for r in want}, {}
        for chat, found in files.items():
            seen, total, bad = set(), defaultdict(float), False
            order = sorted(starts[chat])
            for f, ai, kind in sorted(found, key=lambda x: str(x[0])):
                steps = steps_of(coach, f, ai, kind, seen)
                bad = bad or steps is None
                for at, usd in steps or []:
                    i = bisect_right(order, at + 1, key=lambda x: x[0]) - 1   # step times are whole seconds
                    if i >= 0:
                        total[order[i][1]] += usd
            if not bad:
                fresh.update({job: round(usd, 4) for job, usd in total.items() if job in wanted and usd})
    except Exception as e:   # the other pack changes on its own; burdens must still be summed up
        print(f"代金を計算できませんでした（{type(e).__name__}: {e}）", file=sys.stderr)
        return known
    if fresh:
        live = {r["job"] for r in rows}
        known = {j: v for j, v in {**known, **fresh}.items() if j in live}
        write_json(file, {"v": 1, "jobs": known})
    return known
