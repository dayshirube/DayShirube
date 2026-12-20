"""Local, read-only snapshot of percentage windows for the AI usage page."""
from contextlib import closing
import sqlite3
import time


def _window(provider, bucket):
    if provider == "bridge-ai" and bucket == "included_fraction":
        return "DayShirube AI", "monthly", 100
    if provider == "claude" and bucket in ("five_hour", "seven_day"):
        return "Claude Code", "5h" if bucket == "five_hour" else "7d", 100
    if provider == "codex" and bucket.startswith(("codex:primary:", "codex:secondary:")):
        duration = {"300": "5h", "10080": "7d"}.get(bucket.split(":")[-1])
        if duration:
            return "Codex", duration, 1
    if provider == "antigravity" and bucket.endswith(":fraction"):
        return "Antigravity", bucket.removesuffix(":fraction"), 100


def forecast(points, at, left, reset, since, now):
    """Extrapolate only a recent, sustained decrease within one known window."""
    if not 0 < reset - at <= 86400 or not 0 <= now - at <= 3600 or reset <= now:
        return None
    sample = []
    for ts, value in reversed(points):
        if ts < since or (sample and value < sample[-1][1]):
            break
        sample.append((ts, value))
    if len(sample) < 3 or left <= 0:
        return None
    start, initial = sample[-1]
    span = at - start
    if span < 1800 or initial <= left:
        return None
    projected = left - (initial - left) * (reset - at) / span
    return dict(left=max(0, round(projected)), start=start, initial=initial)


def snapshot(folder):
    path = folder / "notifications.sqlite3"
    if not path.is_file():
        return []
    rows = []
    now = time.time()
    cutoff = now - 86400
    try:
        with closing(sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True, timeout=0.3)) as db:
            db.execute("BEGIN")
            samples = {}
            if db.execute("SELECT 1 FROM sqlite_master WHERE name='ai_reset_sample'").fetchone():
                for p,b,a,reset,ts,value in db.execute(
                        "SELECT * FROM ai_reset_sample WHERE reset BETWEEN ? AND ? ORDER BY reset DESC",
                        (now - 14*86400, now)):
                    samples.setdefault((p,b,a), []).append((reset,ts,value))
            windows = {}
            if db.execute("SELECT 1 FROM sqlite_master WHERE name='ai_allowance_window'").fetchone():
                windows = {(p, b, a): (t, r, start) for p, b, a, t, r, start in
                           db.execute("SELECT provider,bucket,account,observed,reset,since FROM ai_allowance_window")}
            for provider, bucket, account, at, left in db.execute(
                    "SELECT provider,bucket,account,observed,remaining FROM ai_allowance ORDER BY provider,bucket"):
                spec = _window(provider, bucket)
                if not spec or at < cutoff:
                    continue
                name, period, scale = spec
                if not 0 <= left * scale <= 100 or at > now + 60:
                    continue
                changes = db.execute("""SELECT observed,remaining FROM ai_allowance_log
                    WHERE provider=? AND bucket=? AND account=? AND observed BETWEEN ? AND ?
                    ORDER BY observed DESC LIMIT 24""", (provider, bucket, account, cutoff, at))
                points = [[ts, round(value * scale, 1)] for ts, value in changes if 0 <= value * scale <= 100]
                row = dict(name=name, period=period, at=at, left=round(left * scale, 1), points=points[::-1])
                window = windows.get((provider, bucket, account))
                # Older writers can update the balance without updating its window.
                # Never use a prior observation for routing or forecasting.
                if window and window[0] < at and now - window[0] <= 3600 and window[1] > now:
                    row["previousReset"] = window[1]
                if window and window[0] == at:
                    _, reset, since = window
                    row["reset"] = reset
                    row["forecast"] = forecast(row["points"], at, row["left"], reset, since, now)
                history = samples.get((provider,bucket,account), [])
                if history:
                    row["resets"] = [[r,t,round(v*scale,1)] for r,t,v in history if 0 <= v*scale <= 100]
                rows.append(row)
    except sqlite3.Error:
        return []
    return rows
