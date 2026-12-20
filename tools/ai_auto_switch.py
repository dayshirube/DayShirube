"""Verified allowance windows for opt-in, new-chat routing."""
from contextlib import closing
import hashlib
import json
import sqlite3
import time

import ai_allowance_watch as watch
from allowance_overview import _window, forecast

REQUIRED = {"claude": {"5h", "7d"}, "codex": {"5h", "7d"}, "bridge-ai": {"monthly"}}


def binding(provider, account, periods):
    payload = json.dumps([provider, account, sorted(periods)])
    return hashlib.sha256(payload.encode()).hexdigest()


def snapshot(folder):
    """Read account, windows and samples together. No account identifiers leave this process."""
    now = time.time()
    groups = {}
    path = folder / "notifications.sqlite3"
    if not path.is_file():
        return {}
    with closing(sqlite3.connect(path.resolve().as_uri() + "?mode=ro",
                                 uri=True, timeout=.3)) as db:
        db.execute("BEGIN")
        if not db.execute("SELECT 1 FROM sqlite_master WHERE name='ai_allowance_window'").fetchone():
            return {}
        for provider, bucket, account, at, value, reset, since in db.execute("""
                SELECT a.provider,a.bucket,a.account,a.observed,a.remaining,w.reset,w.since
                FROM ai_allowance a LEFT JOIN ai_allowance_window w
                USING(provider,bucket,account,observed)"""):
            spec = _window(provider, bucket)
            if not spec:
                continue
            _, period, scale = spec
            points = [[t, round(v*scale, 1)] for t, v in db.execute("""
                SELECT observed,remaining FROM ai_allowance_log
                WHERE provider=? AND bucket=? AND account=? AND observed BETWEEN ? AND ?
                ORDER BY observed DESC LIMIT 24""", (provider, bucket, account, now-86400, at))
                if 0 <= v*scale <= 100][::-1]
            left = round(value*scale, 1)
            pred = forecast(points, at, left, reset, since, now) if reset else None
            eta = at + left*(at-pred["start"])/(pred["initial"]-left) if pred else None
            row = dict(period=period, at=at, left=left, reset=reset, forecast=pred, eta=eta,
                       falling=bool(reset and len(points)>1 and points[-2][0]>=since and points[-2][1]>left))
            groups.setdefault(provider, []).append((account, row))
    result = {}
    for provider, pairs in groups.items():
        accounts = {a for a, _ in pairs}
        periods = [r["period"] for _, r in pairs]
        if len(accounts)!=1 or not REQUIRED.get(provider,set()).issubset(periods):
            continue
        result[provider] = dict(key=binding(provider, pairs[0][0], periods), rows=[r for _,r in pairs])
    return result


def verify(req, root, folder, profile, cached, agents):
    """Re-read the selected subscription before starting a job. Never run a Claude probe."""
    guard = req["auto_switch"]
    provider = req.get("agent")
    error = "AIの接続か利用枠が変わりました。送信せずに下書きを残します。"
    if not isinstance(guard, dict) or req.get("session") or req.get("handoff_from") or req.get("service_tier") not in (None, "default"):
        raise ValueError(error)
    agent = next((a for a in agents if a["id"] == provider and a["ok"] and not a.get("login_required")), None)
    if (not agent or agent.get("chat_defaults", {}).get("speed") == "fast"
            or (provider == "bridge-ai" and not agent.get("speeds"))
            or req.get("mode") != guard.get("mode") or not any(m[0]==req.get("mode") for m in agent["modes"])):
        raise ValueError(error)
    monitor = watch.Watch(root, folder, profile, cached, None)
    if not monitor._enabled():
        raise ValueError(error)
    verified = []
    def check(pid, label, identity, readings, resets):
        periods = []
        for bucket, (at, value) in readings.items():
            spec = _window(pid, bucket)
            if not spec:
                continue
            _, period, scale = spec
            now = time.time()
            if not (0 <= now-at <= 600 and (resets.get(bucket) or 0)>now and
                    guard["floor"] < value*scale <= 100):
                return
            periods.append(period)
        account = hashlib.sha256(identity.casefold().encode()).hexdigest()
        if periods and binding(pid, account, periods)==guard["key"]:
            verified.append(True)
    monitor._save = check
    try:
        if guard["floor"] not in (10,20,40):
            raise ValueError(error)
        if provider=="claude":
            monitor.claude(allow_probe=False)
        else:
            monitor._providers()[provider]()
    except Exception:
        raise ValueError(error) from None
    if not verified:
        raise ValueError(error)
