"""Files the app manages that an AI chat must not change on its own (docs/agents.md).

NEVER: records that decide who or what is trusted. Claude's edits are refused.
ASK:   rules and settings the person may ask the AI to change. Claude's edits go to the approval card.
Shell commands in the sandbox cannot write to either, so such a command needs approval to run outside it.
The approval record of extensions is outside the workspace (extension_approval.py), so every chat's sandbox covers it.
"""
from __future__ import annotations

from pathlib import Path
import re
import sys

NEVER = (".bridge/remote", ".bridge/code-forks",   # paired phones, code forks trusted on this PC
         ".bridge/code-tests.json")                # folders where DayShirube AI may run tests
ASK = ("data/harness.yaml", "data/packs.yaml")     # promises the AI keeps, packs that are on


def never(ws: Path) -> list[Path]:
    import extension_approval
    return [*(ws.resolve() / p for p in NEVER), extension_approval.record_file(ws).parent]


def ask(ws: Path) -> list[Path]:
    return [ws.resolve() / p for p in ASK]


def rules(path: Path) -> list[str]:
    """Claude Code permission rules for a path and everything under it."""
    text = path.as_posix()
    text = f"//{text[0].lower()}{text[2:]}" if re.match(r"[A-Za-z]:/", text) else f"/{text}"
    return [f"Edit({text})", f"Edit({text}/**)"]


def add_claude(settings: dict, ws: Path) -> None:
    """Add the protection to the settings a chat passes with --settings, keeping what is already there."""
    permissions = settings.setdefault("permissions", {})
    for key, paths in (("deny", never(ws)), ("ask", ask(ws))):
        permissions.setdefault(key, []).extend(r for p in paths for r in rules(p))
    paths = [p for p in [*never(ws), *ask(ws)] if sys.platform == "darwin" or p.exists()]   # bubblewrap needs existing paths
    box = settings.setdefault("sandbox", {}).setdefault("filesystem", {})
    box.setdefault("denyWrite", []).extend(str(p) for p in paths)


def codex_access(ws: Path) -> dict[str, str]:
    """Entries for a Codex permission profile. An approved command still runs outside that profile."""
    return {str(p): "read" for p in [*never(ws), *ask(ws)] if p.exists()}
