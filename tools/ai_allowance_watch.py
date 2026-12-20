"""Track verified increases in the allowances of the four built-in chat providers."""

import datetime as dt
import hashlib
import json
import math
import re
import sqlite3
from contextlib import closing
import subprocess
import sys
import time
from pathlib import Path

import notification_history as history

PREFERENCE = "notify_ai_allowance"
POLL_SECONDS = 300
_active = None


def health(folder):
    watch = _active
    if not watch or watch.folder != folder or not watch._enabled():
        return {"state": "inactive"}
    now = time.monotonic()
    return {"state": "late" if now-watch.beat > 120 else "running",
            "next": time.time()+max(0, watch.next_check-now),
            "providers": watch.results.copy()}



def _run(command, timeout, *, env=None) -> str:
    result = subprocess.run(command, cwd=Path.home(), stdin=subprocess.DEVNULL,
                            capture_output=True, text=True, encoding="utf-8", errors="replace",
                            timeout=timeout, env=env)
    if result.returncode:
        raise RuntimeError("The provider did not return a reading")
    return result.stdout + ("\n" + result.stderr if command[-1] == "--status" else "")


def _fraction(value) -> bool:
    return type(value) in (int, float) and 0 <= value <= 1


def _timestamp(value) -> float:
    try:
        return dt.datetime.fromisoformat(value).timestamp()
    except (TypeError, ValueError, OverflowError, OSError):
        return 0


def reset_seconds(value):
    """Provider timestamps may be ISO strings, Unix seconds or milliseconds."""
    if isinstance(value, str):
        if not value.isdecimal():
            return _timestamp(value)
        value = int(value)
    if type(value) not in (int, float) or not 0 < value < 10**14:
        return 0
    return value / 1000 if value >= 10**11 else value


def codex_readings(data: dict, observed: float, resets=None) -> dict:
    primary = data.get("rateLimits") or {}
    buckets = data.get("rateLimitsByLimitId") or {primary.get("limitId") or "codex": primary}
    readings = {}
    for key, bucket in buckets.items():
        for window in ("primary", "secondary"):
            row = bucket.get(window) or {}
            used = row.get("usedPercent")
            if type(used) in (float, int) and 0 <= used <= 100:
                name = f"{key}:{window}:{row.get('windowDurationMins')}"
                readings[name] = (observed, 100 - used)
                if resets is not None:
                    resets[name] = reset_seconds(row.get("resetsAt"))
        credits = bucket.get("credits") or {}
        if credits.get("hasCredits") is True and not credits.get("unlimited"):
            try:
                balance = float(credits.get("balance"))
                if math.isfinite(balance) and balance >= 0:
                    readings[f"{key}:credits"] = (observed, balance)
            except (TypeError, ValueError):
                pass
        elif credits.get("hasCredits") is False and credits.get("unlimited") is False:
            readings[f"{key}:credits"] = (observed, 0)
    return readings


def antigravity_readings(data: dict, observed: float, resets=None) -> dict:
    command = data.get("command") or {}
    if data.get("status") != "SUCCESS" or command.get("name") != "usage":
        return {}
    readings = {}
    for group in (command.get("data") or {}).get("groups", []):
        for row in group.get("buckets", []):
            key = row.get("id")
            if not key or row.get("disabled"):
                continue
            remaining = row.get("remaining_fraction")
            amount = row.get("remaining_amount")
            if _fraction(remaining):
                if resets is not None:
                    resets[f"{key}:fraction"] = reset_seconds(row.get("reset_time"))
                readings[f"{key}:fraction"] = (observed, round(remaining, 4))
            elif type(amount) is int and amount >= 0:
                readings[f"{key}:amount"] = (observed, amount)
    return readings


def claude_readings(data: dict, observed: float = 0, resets=None) -> dict:
    readings = {}
    for key, row in (data.get("unifiedWindows") or {}).items():
        at = observed or _timestamp(row.get("at") or data.get("at"))
        if resets is not None:
            resets[key] = reset_seconds(row.get("resetsAt"))
        used = row.get("utilization")
        if at and row.get("status") == "rejected":
            readings[key] = (at, 0)
        elif at and _fraction(used):
            readings[key] = (at, round(1 - used, 4))
    return readings


def cloud_readings(allowance: dict, observed: float) -> dict:
    # The included balance can fluctuate within a period as requests settle.
    # Compare the renewal date and grant, and track additions to the purchased balance.
    readings = {}
    for key in ("period_end", "included_microusd", "purchased_remaining_microusd"):
        value = allowance.get(key)
        if type(value) is int and value >= 0:
            readings[key] = (observed, value)
    return readings


class Watch:
    def __init__(self, workspace, folder, load_profile, claude_file, claude_refresh):
        self.workspace = workspace
        self.folder = folder
        self.load_profile = load_profile
        self.claude_file = claude_file
        self.claude_refresh = claude_refresh
        self.claude_attempts = {}
        self.retry_after = {}
        self.results = {}
        self.beat = self.next_check = 0
        self.saved = False

    def _save(self, provider, label, identity, readings, resets):
        if readings and self._enabled():
            account = hashlib.sha256(identity.casefold().encode()).hexdigest()
            history.record_allowance(self.folder, provider, label, account, readings, resets=resets)
            self.saved = True

    def _enabled(self):
        return (self.load_profile().get("preferences") or {}).get(PREFERENCE) is True

    def codex(self):
        import codex_connection
        import codex_setup

        if executable := codex_setup.find_bin():
            identity, data = codex_connection.subscription_allowance(executable, Path.home())
            resets = {}
            self._save("codex", "Codex", identity, codex_readings(data, time.time(), resets), resets)

    def antigravity(self):
        import agy_stats
        from secrets_vault import agent_env

        if executable := agy_stats.find_bin():
            env = agent_env()
            login = _run([executable, "login", "--status"], 10, env=env)
            identity = re.search(r"(?im)^Signed in as (\S+@\S+) \(", login)
            if identity:
                data = json.loads(_run([executable, "usage", "--json"], 40, env=env))
                resets = {}
                self._save("antigravity", "Antigravity", identity[1], antigravity_readings(data, time.time(), resets), resets)

    def claude(self, *, allow_probe=True):
        import claude_setup
        from secrets_vault import agent_env

        executable = claude_setup.find_bin()
        if not executable:
            return
        auth = json.loads(_run([executable, "auth", "status"], 10, env=agent_env()))
        if auth.get("loggedIn") is not True or auth.get("authMethod") != "claude.ai" or not auth.get("email"):
            return
        identity = auth["email"] + "\n" + str(auth.get("orgId") or "")
        cached = self.claude_file()
        if cached.get("billing") == "api":
            return
        resets = {}
        self._save("claude", "Claude Code", identity, claude_readings(cached, resets=resets), resets)

        # A usage check uses Haiku. Only verify a known reset once the window
        # expires, and never use a probe reading to schedule another probe.
        now = time.time()
        due = set()
        for name in ("five_hour", "seven_day"):
            row = (cached.get("unifiedWindows") or {}).get(name) or {}
            reset = reset_seconds(row.get("resetsAt"))
            at = _timestamp(row.get("at") or cached.get("at"))
            if 0 < at <= reset <= now < reset + 1800 and (
                    row.get("status") == "rejected" or _fraction(row.get("utilization")) and row["utilization"] > 0):
                due.add((identity, name, reset))
        self.claude_attempts = {key: count for key, count in self.claude_attempts.items() if key in due}
        pending = [key for key in due if self.claude_attempts.get(key, 0) < 2]
        if allow_probe and pending and self._enabled():
            for key in pending:
                self.claude_attempts[key] = self.claude_attempts.get(key, 0) + 1
            data = self.claude_refresh(store=False)
            resets = {}
            fresh = claude_readings(data, time.time(), resets)
            windows = data.get("unifiedWindows") or {}
            for key in pending:
                _, name, reset = key
                if name in fresh and reset_seconds(windows[name].get("resetsAt")) != reset:
                    self.claude_attempts[key] = 2
            self._save("claude", "Claude Code", identity, fresh, resets)

    def cloud(self):
        import account
        import cloud_link

        if conf := cloud_link.load(self.workspace):
            if (conf.get("key_expires") or math.inf) <= time.time():
                return
            me = cloud_link.me(conf)
            allowance = account._ai_balance(me, conf["url"])["allowance"]
            if me.get("ai") is True and allowance:
                identity = conf["url"] + "\n" + (me.get("email") or conf["token"])
                now = time.time()
                values = cloud_readings(allowance, now)
                total = allowance.get("included_microusd")
                remaining = allowance.get("included_remaining_microusd")
                if type(total) is int and total > 0 and type(remaining) is int and 0 <= remaining <= total:
                    values["included_fraction"] = (now, remaining / total)
                self._save("bridge-ai", "DayShirube AI", identity, values,
                           {"included_fraction": reset_seconds(allowance.get("period_end"))})

    def _read(self, provider, read):
        self.saved = False
        try:
            read()
            result = "received" if self.saved else "empty"
        except (OSError, ValueError, RuntimeError, subprocess.SubprocessError, TypeError,
                AttributeError, KeyError, sqlite3.Error) as error:
            # Never log account names, provider responses or tokens.
            sys.stderr.write(f"AI allowance {provider}: {type(error).__name__}\n")

            result = "storage" if isinstance(error, sqlite3.Error) else (
                "timeout" if isinstance(error, (TimeoutError, subprocess.TimeoutExpired)) else "failed")
        self.results[provider] = {"at": time.time(), "result": result}

    def tick(self):
        for provider, read in self._providers().items():
            if not self._enabled():
                return
            self._read(provider, read)

    def _providers(self):
        return {"codex": self.codex, "antigravity": self.antigravity,
                "bridge-ai": self.cloud, "claude": self.claude}

    def reconcile(self, now):
        """Refresh only windows superseded by a balance-only writer. Never copy a reset."""
        path = self.folder / "notifications.sqlite3"
        if not path.is_file() or not self._enabled():
            return
        with closing(sqlite3.connect(path.resolve().as_uri()+"?mode=ro", uri=True, timeout=.3)) as db:
            if not db.execute("SELECT 1 FROM sqlite_master WHERE name='ai_allowance_window'").fetchone():
                return
            # Older cloud clients wrote the period, but not its included fraction.
            wall = time.time()
            changed = {p for p, in db.execute("""
                SELECT DISTINCT a.provider FROM ai_allowance a
                LEFT JOIN ai_allowance_window w ON a.provider=w.provider AND a.account=w.account
                  AND (a.bucket=w.bucket OR (a.provider='bridge-ai' AND a.bucket='period_end'
                                             AND w.bucket='included_fraction'))
                WHERE (a.observed > w.observed OR (w.observed IS NULL AND
                    (a.bucket IN ('five_hour','seven_day','included_fraction','period_end')
                     OR a.bucket LIKE 'codex:primary:%' OR a.bucket LIKE 'codex:secondary:%'
                     OR a.bucket LIKE '%:fraction'))) AND a.observed BETWEEN ? AND ?
            """, (wall-3600, wall+60))}
        for provider, read in self._providers().items():
            if provider in changed and now >= self.retry_after.get(provider, 0) and self._enabled():
                self.retry_after[provider] = now + 90
                self._read(provider, (lambda: self.claude(allow_probe=False)) if provider == "claude" else read)

    def run(self):
        global _active
        _active = self
        while True:
            try:
                now = time.monotonic()
                self.beat = now
                if not self._enabled():
                    self.next_check = 0
                    self.results.clear()
                    self.retry_after.clear()
                elif now >= self.next_check:
                    self.next_check = now + POLL_SECONDS
                    self.tick()
                else:
                    self.reconcile(now)
            except Exception as error:
                sys.stderr.write(f"AI allowance watch failed: {type(error).__name__}\n")
            time.sleep(15)
