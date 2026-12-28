"""The person's name, work hours and look, kept with their account so that the setup of their next PC starts filled in.

Nothing is kept until they turn it on (Settings > Account). It is one unit of its own kind next to the shared projects
(task_sync_gate.py), but it is not kept the same afterwards: a new PC copies the values once, during its setup, and the
person presses Continue on each screen. No plan is needed. What is never kept: recurring meetings, folders, AI sign-ins.
"""
from __future__ import annotations

import json
import re
import secrets
from pathlib import Path

import task_sync
from task_sync import PROJECT, Refused
from task_sync_gate import Gate, Shared, looks_secret

KIND = ID = "settings"
FORMAT = 1
TIME = r"(?:[01]\d|2[0-3]):[0-5]\d"
TEXT = r"[^\x00-\x1f<>]{0,60}"
# What travels, and the only shapes accepted from outside. An empty value means "not chosen".
FIELDS = {"name": TEXT, "work_start": TIME, "work_end": TIME, "lunch_start": f"(?:{TIME})?", "lunch_end": f"(?:{TIME})?",
          "focus_time": TEXT, "language": r"[A-Za-z-]{0,10}", "skin": r"[a-z0-9-]{0,40}", "accent": r"[a-z0-9-]{0,20}",
          "accent_scope": r"[a-z]{0,20}", "theme": r"(?:light|dark)?"}
FILES = ("data/profile.yaml", "data/people.yaml", "data/ui.yaml")


def _valid(values: dict) -> dict:
    return {k: v for k, v in values.items() if k in FIELDS and isinstance(v, str) and re.fullmatch(FIELDS[k], v)}


def here(workspace: Path) -> dict:
    """The values of this PC. One that cannot be read, or looks like a secret, is left out."""
    import yaml

    def load(name):
        try:
            found = yaml.safe_load((Path(workspace) / name).read_text(encoding="utf-8"))
        except (OSError, UnicodeDecodeError, yaml.YAMLError):
            found = None
        return found if isinstance(found, dict) else {}

    def part(found, key):
        return found.get(key) if isinstance(found.get(key), dict) else {}
    profile, people, ui = (load(name) for name in FILES)
    work, lunch = part(profile, "work_hours"), part(profile, "lunch")
    values = {"name": part(people, "me").get("name"), "work_start": work.get("start"), "work_end": work.get("end"),
              "lunch_start": lunch.get("start", ""), "lunch_end": lunch.get("end", ""),
              "focus_time": part(profile, "preferences").get("focus_time"),
              **{k: ui.get(k) for k in ("language", "skin", "accent", "accent_scope", "theme")}}
    return _valid({k: "" if v is None else v for k, v in values.items() if not (isinstance(v, str) and looks_secret(v))})


def _marker(shared: Shared) -> Path:
    return shared.folder / "settings-kept"      # not .json: those are the shared projects


def kept(workspace: Path) -> dict | None:
    """What this PC last sent, while it keeps its settings with the account."""
    try:
        found = json.loads((Path(workspace) / ".bridge/task-sync/settings-kept").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    return found if isinstance(found, dict) and "unit" in found else None


def _ask(gate: Gate) -> tuple[bool, str | None]:
    """(whether the gateway takes settings, the unit that holds them)."""
    got = gate.ask({"do": "units", "kind": KIND})
    found = [unit for unit, v in got["units"].items() if v["kind"] == KIND and v["format"] <= FORMAT]
    return KIND in (got.get("kinds") or {}), found[0] if found else None


def _read(gate: Gate, unit: str) -> dict:
    """{field: {"v": value, "r": change number}}"""
    return next((item["fields"] for item in gate.pull(unit, 0)["tasks"] if item["task"] == PROJECT), {})


def look_up(shared: Shared) -> dict:
    """For the setup and Settings > Account. `can`: the gateway takes settings. `values`: None when nothing is kept."""
    can, unit = _ask(shared.gate)
    mine = kept(shared.workspace)
    if mine and can and mine["unit"] != unit:       # turned off, or started over, on another PC
        _marker(shared).unlink(missing_ok=True)
        mine = None
    values = _valid({k: f["v"] for k, f in _read(shared.gate, unit).items()}) if unit else None
    return {"can": can, "on": bool(mine), "values": values or None}


def keep(shared: Shared) -> None:
    """Send the values of this PC. They replace what another PC of the same person sent."""
    values, mine = here(shared.workspace), kept(shared.workspace)
    with shared.locked():
        can, unit = _ask(shared.gate)
        if not can:
            raise Refused("unknown_kind")
        gate, device = shared.gate, (mine or {}).get("device") or secrets.token_hex(8)
        made = not unit
        if made:
            unit = gate.ask({"do": "open", "kind": KIND, "format": FORMAT, "id": ID, "prefix": "S", "name": ID, "number": 1})["unit"]
        now = {} if made else _read(gate, unit)
        done = gate.commit(unit, device, {
            "op": secrets.token_hex(8), "kind": "update" if now else "create", "task": PROJECT, "logs": [],
            "set": {**{k: "" for k in now if k in FIELDS}, **values}, "base": {k: f["r"] for k, f in now.items()}})
        if done["status"] != "ok" or done.get("conflicts"):
            raise Refused("busy")                   # another PC wrote at the same moment; pressing again, or the next round, settles it
        shared.folder.mkdir(parents=True, exist_ok=True)
        task_sync.write(_marker(shared), json.dumps({"unit": unit, "device": device, "sent": values}, ensure_ascii=False))
        gate.fresh()


def forget(shared: Shared) -> None:
    """Take the values back out of the account, whichever PC sent them."""
    with shared.locked():
        _, unit = _ask(shared.gate)
        if unit:
            shared.gate.close(unit)
        _marker(shared).unlink(missing_ok=True)


def follow(shared: Shared) -> None:
    """In the background: send again after the person changed something here. Asks the gateway only then."""
    mine = kept(shared.workspace)
    if not mine or mine.get("sent") == here(shared.workspace):
        return
    _, unit = _ask(shared.gate)
    if unit == mine["unit"]:
        keep(shared)
    else:
        _marker(shared).unlink(missing_ok=True)
