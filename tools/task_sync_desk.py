"""Settings > Account > "Kept the same on your PCs": what the screen shows about shared projects, and what its buttons do.

Only the person's own press sends anything (18_serve.py refuses an AI and a phone). The syncing itself is task_sync*.py.
Reasons travel as the same short words the command line uses; the screen has a sentence for each (task-sync.js).
"""
from __future__ import annotations

import account_settings
import task_sync
from task_sync_file import ABSENT, decode
from task_sync_gate import Offline, Shared, Stopped

ACTIONS = ("preview", "start", "join", "now", "choose", "leave", "end", "settings-keep", "settings-forget")


def text(value) -> str:
    """One side of a difference, as a person reads it. Empty when there is nothing."""
    if value is None or value == ABSENT:
        return ""
    value = decode(value)
    if isinstance(value, list):
        return "\n".join(filter(None, map(text, value)))
    if isinstance(value, dict):
        return " · ".join(str(v) for v in value.values() if v not in (None, ""))
    return str(value)


def waiting(shared: Shared) -> int:
    """How many differences wait for the person, as of the last round."""
    here = shared.names()
    return sum(len(fields) for p, r in shared.status().get("projects", {}).items() if p in here for fields in r.get("held", {}).values())


def here(shared: Shared) -> dict:
    """What this PC knows by itself, without asking the gateway."""
    last, rows = shared.status(), []
    for project in shared.names():
        done = last.get("projects", {}).get(project)
        held = [{"task": task, "field": field, "mine": text(both["mine"]), "theirs": text(both["theirs"]), "code": both["code"]}
                for task, fields in (done or {}).get("held", {}).items() for field, both in fields.items()]
        rows.append({"id": project, "ok": bool(done and done["ok"]), "why": (done or {}).get("why", "" if done else "not_yet"),
                     "held": held, "blocked": [{"task": t, "why": w} for t, w in (done or {}).get("blocked", {}).items()]})
    return {"git": task_sync.uses_git(shared.workspace), "at": last.get("at"), "here": rows}


def settings(shared: Shared) -> dict:
    """The name, hours and look kept with the account (account_settings.py). They need no plan, so they are asked for apart."""
    try:
        return account_settings.look_up(shared)
    except (Stopped, Offline, task_sync.Refused, KeyError, TypeError):
        return {"can": False, "on": bool(account_settings.kept(shared.workspace)), "values": None}


def there(shared: Shared) -> dict:
    """What the account holds and this PC does not have yet."""
    return {**projects(shared), "settings": settings(shared)}


def projects(shared: Shared) -> dict:
    try:
        found, mine = shared.gate.projects(), shared.names()
    except (Stopped, Offline, task_sync.Refused) as exc:
        # An older gateway does not know the question: for the person that is the same as not being offered.
        return {"there": [], "newer": 0, "cloud": str(exc) if isinstance(exc, Stopped) else "offline" if isinstance(exc, Offline) else "off"}
    return {"there": [{"id": p, "name": v["name"], "prefix": v["prefix"]} for p, v in sorted(found.items()) if p not in mine],
            "newer": len(shared.gate.beyond()), "cloud": "ok"}


def act(shared: Shared, request: dict) -> dict:
    """One press. Raises Paused, Refused, Stopped or Offline with the reason."""
    do, project = request.get("action"), str(request.get("project") or "")
    if do not in ACTIONS:
        raise ValueError("action が不明です")
    if do == "preview":
        return shared.client(project).preview()
    if do.startswith("settings-"):
        (account_settings.keep if do == "settings-keep" else account_settings.forget)(shared)
        return {}
    if do == "now":
        shared.round()
        return {}
    if do == "choose":
        if request.get("side") not in ("mine", "theirs"):
            raise ValueError("action が不明です")
        done = shared.choose(project, str(request.get("task")), str(request.get("field")), request["side"], str(request.get("code")))
        return {"again": done["again"]}
    getattr(shared, do)(project)
    return {}
