"""Shared, opt-in preparation. Only application code supplies jobs and publishers."""
from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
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


def read(path):
    if path.is_symlink():
        raise ValueError(STALE)
    return json.loads(path.read_text(encoding="utf-8")) if path.exists() else {"rules": {}, "attempts": {}}


def generate(agent, payload, prompt, *, max_chars=3000):
    """Use a tool-free subscriber session. Never fall back to a paid API or a different agent."""
    from secrets_vault import redact
    import chat_suggest
    text = json.dumps(payload, ensure_ascii=False)
    if len(text) > max_chars or redact(text) != text:
        return None
    login = subscription_cli(agent)
    if not login:
        return None
    exe, env = login
    if agent == "codex":
        return chat_suggest._codex(exe, text, prompt, isolated=True)
    return chat_suggest._claude(exe, text, prompt, env)


def subscription_cli(agent):
    """Check the same subscription-only requirement for preparation and one-shot follow-ups."""
    from secrets_vault import agent_env
    env = agent_env()
    if agent == "codex":
        import codex_connection
        import codex_setup
        exe = codex_setup.find_bin()
        if (not exe or env.get("OPENAI_API_KEY") or env.get("CODEX_API_KEY")
                or codex_connection.billing(exe, Path.home(), env=env) != "subscription"):
            return None
        return exe, env
    if agent == "claude":
        import claude_billing
        import claude_setup
        exe = claude_setup.find_bin()
        if not exe or any(env.get(k) for k in ("ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_BASE_URL")):
            return None
        auth = claude_billing.auth_status(exe, env)
        if claude_billing.from_auth(auth) != "subscription" or auth.get("apiProvider", "firstParty") != "firstParty":
            return None
        return exe, env
    return None


@dataclass(frozen=True)
class Job:
    key: str
    day: str
    rule: dict
    source: dict


def execute(path, lock, ready, enabled, *, due, jobs, prepare, publish, clock=datetime.now):
    """Claim one eligible job and validate its exact inputs again before publishing.

    jobs() yields current candidates regardless of prior attempts. The runner owns
    deduplication. prepare() runs outside the lock and cannot publish anything.
    publish() can return False to record an intentional skip without a draft.
    """
    if not path.is_file() or not due(read(path), clock()) or not enabled():
        return False
    with lock():
        data, now = read(path), clock()
        if not due(data, now) or not enabled():
            return False
        for job in jobs(data, now):
            if job.key not in data["attempts"] and ready(job.rule["agent"]):
                break
        else:
            return False
        claim = dict(grant=job.rule["grant"], day=job.day, status="running", at=now.isoformat())
        data["attempts"][job.key] = claim
        save(path, data)

    result = None
    try:
        if enabled():
            result = prepare(job)
            outcome = "prepared" if result is not None else "unavailable"
        else:
            outcome = "cancelled"
    except Exception:
        outcome = "failed"

    with lock():
        data, now = read(path), clock()
        if data["attempts"].get(job.key) != claim:
            return False
        if not enabled() or not any(rule == job.rule for rule in data["rules"].values()):
            outcome = "cancelled"
        elif outcome == "prepared":
            try:
                if job not in jobs(data, now):
                    outcome = "changed"
                elif publish(job, result, data, now) is False:
                    outcome = "skipped"
            except Exception:
                outcome = "failed"
        data["attempts"][job.key]["status"] = outcome
        save(path, data)
        return outcome == "prepared"
