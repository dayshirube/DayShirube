"""Tell whether Claude Code is billed to the plan or by usage, and warn when that changes.

When the claude.ai sign-in is gone, Claude Code falls back to a Console sign-in (`ant auth login`)
without asking. It still reports apiKeySource "none" then, so only `claude auth status` shows it.
"""
from __future__ import annotations

import datetime as dt
import json
import subprocess
import sys
import threading
from pathlib import Path

KIND = "claude-billing"
LOGIN_KIND = "claude-login"
EXPIRY_NOTICE_DAYS = 3
COST_DAYS = 62
_LOCK = threading.RLock()


class NeedsConsent(ValueError):
    """The plan's sign-in is gone and nobody has agreed to pay by usage yet."""
    code = "claude-payg"

    def __init__(self):
        super().__init__("Claude のプランのログインが外れ、従量課金に切り替わっているため、送信を止めました。"
                         "プランでログインし直すか、チャットで従量課金のまま送ることを選んでください。")


def from_auth(auth) -> str | None:
    """"subscription", "api" (billed by usage), or None when it cannot be told."""
    if not isinstance(auth, dict) or auth.get("loggedIn") is not True:
        return None
    if auth.get("authMethod") == "claude.ai" or auth.get("subscriptionType"):
        return "subscription"
    if auth.get("apiProvider", "firstParty") != "firstParty":
        return None
    return "api" if auth.get("authMethod") in ("oauth_token", "api_key", "api_key_helper") else None


def auth_status(exe: str | None, env: dict) -> dict | None:
    if not exe:
        return None
    try:
        result = subprocess.run([exe, "auth", "status"], capture_output=True, text=True, encoding="utf-8",
                                errors="replace", stdin=subprocess.DEVNULL, timeout=10, env=env)
        auth = json.loads(result.stdout)
        return auth if isinstance(auth, dict) else None
    except (OSError, ValueError, subprocess.SubprocessError):
        return None


def detect(api_key_source, exe: str | None, env: dict) -> str | None:
    if api_key_source and api_key_source != "none":
        return "api"
    if env.get("CLAUDE_CODE_OAUTH_TOKEN"):   # `claude setup-token` belongs to the plan
        return "subscription"
    return from_auth(auth_status(exe, env))


def _load(path: Path) -> dict:
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


def update(path: Path, change) -> dict:
    """Read, change and write the limits file as one step. `change` returns the new content."""
    with _LOCK:
        old = _load(path)
        new = change(old)
        if new != old:
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(json.dumps(new, ensure_ascii=False, indent=1), encoding="utf-8")
        return new


def subscription(data: dict) -> dict:
    return {**{k: v for k, v in data.items() if k not in ("payg_since", "payg_cost", "payg_ok")}, "billing": "subscription"}


def record(path: Path, billing: str | None, folder: Path, *, source=None, agent: str = "claude",
           label: str = "Claude Code") -> dict:
    """Keep the way of billing. A plan that turned into pay as you go also leaves a notification."""
    switched = []

    def change(old):
        now = billing or old.get("billing") or "subscription"
        keep = {"apiKeySource": source} if source else {}
        if now == "subscription":
            return {**subscription(old), **keep}
        new = {**old, **keep, "billing": "api"}
        if old.get("billing") == "subscription":
            new.update(payg_since=dt.datetime.now().isoformat(timespec="seconds"), payg_cost=0)
            switched.append(new["payg_since"])
        return new

    data = update(path, change)
    for since in switched:
        _notify(folder, KIND, agent, since, label)
    return data


def _notify(folder: Path, kind: str, agent: str, key: str, label: str) -> None:
    import notification_history as history
    try:
        history.record(folder, [(history.event_id(kind, agent, key), kind, label, agent)])
    except Exception as error:   # a warning must never stop the chat
        sys.stderr.write(f"Claude billing notification failed: {type(error).__name__}\n")


def needs_consent(data: dict) -> bool:
    """A switch nobody agreed to. Someone who always used an API key never switched."""
    since = data.get("payg_since")
    return data.get("billing") == "api" and bool(since) and data.get("payg_ok") != since


def accept(path: Path) -> dict:
    """Keep paying by usage. This covers the current switch only."""
    return update(path, lambda old: {**old, "payg_ok": old["payg_since"]} if old.get("payg_since") else old)


def guard(path: Path, folder: Path, exe: str | None, env: dict) -> None:
    """Look at the sign-in right before Claude runs, so that not even one reply is billed by surprise."""
    old = _load(path)
    if old.get("billing") != "subscription" and not old.get("payg_since"):
        return   # never on the plan here: there is nothing to ask
    if needs_consent(record(path, detect(None, exe, env), folder)):
        raise NeedsConsent()


def check_login(path: Path, folder: Path, exe: str | None, env: dict, now: dt.datetime | None = None) -> dict:
    """Read the sign-in, and tell once when it ended or is about to end."""
    auth = auth_status(exe, env)
    if auth is None:
        return _load(path)
    if billing := detect(None, None, env) or from_auth(auth):
        record(path, billing, folder)
    if billing == "api":   # record() has told about it
        return update(path, lambda old: {k: v for k, v in old.items() if k != "login"})
    now = now or dt.datetime.now(dt.timezone.utc)
    login = {"state": "out" if auth.get("loggedIn") is False else "in"}
    if login["state"] == "in" and isinstance(auth.get("loginExpiresAt"), str):
        login["expires"] = auth["loginExpiresAt"]
    notices = []

    def change(old):
        before = old.get("login") or {}
        # Someone who never used Claude Code here has no sign-in to lose.
        if login["state"] == "out" and before.get("state") != "out" and (before or old.get("unifiedWindows")):
            notices.append("out:" + now.isoformat(timespec="seconds"))
        if soon(login, now):
            notices.append("soon:" + login["expires"])   # the same ID each time, so it is told once
        if login["state"] == "out" and not (before or old.get("unifiedWindows")):
            return old
        return {**old, "login": login}

    data = update(path, change)
    for key in notices:
        _notify(folder, LOGIN_KIND, "claude", key, "Claude Code")
    return data


def soon(login: dict, now: dt.datetime) -> bool:
    try:
        left = dt.datetime.fromisoformat(login["expires"].replace("Z", "+00:00")) - now
    except (KeyError, ValueError, TypeError):
        return False
    return left <= dt.timedelta(days=EXPIRY_NOTICE_DAYS)


def add_cost(path: Path, cost, today: dt.date | None = None) -> dict | None:
    """Add up the estimated price of the chats, by day and since the switch. None when the plan covers them."""
    if type(cost) not in (int, float) or cost <= 0 or _load(path).get("billing") != "api":
        return None
    today = today or dt.date.today()
    first = (today - dt.timedelta(days=COST_DAYS)).isoformat()

    def change(old):
        days = {k: v for k, v in (old.get("payg_days") or {}).items() if k >= first}
        days[today.isoformat()] = round(days.get(today.isoformat(), 0) + cost, 6)
        new = {**old, "payg_days": days}
        if old.get("payg_since"):
            new["payg_cost"] = round((old.get("payg_cost") or 0) + cost, 6)
        return new
    return update(path, change)
