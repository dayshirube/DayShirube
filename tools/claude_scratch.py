"""Let a chat read back what it wrote itself, without an approval card.

A command in Claude Code's sandbox writes temporary files (screenshots, logs) under /tmp/claude-<uid>, and Claude Code
keeps long command output under ~/.claude/projects/*/tool-results. Both are outside the folders of the chat, so
opening them with Read (to look at a screenshot, say) asked the person every time. These are read-only rules for
the chat's own output: nothing is written, and the protected paths (protected_files.py) are denied before allows.
"""
from __future__ import annotations

import os
import sys
from pathlib import Path


def _rule(path: Path) -> str:
    return f"Read(/{path.as_posix()}/**)"   # "//" starts an absolute path in Claude Code rules


def read_rules(env: dict | None = None) -> list[str]:
    env = os.environ if env is None else env
    if not hasattr(os, "getuid"):
        return []
    scratch = [Path(f"/tmp/claude-{os.getuid()}")]
    if sys.platform == "darwin":
        scratch.append(Path(f"/private/tmp/claude-{os.getuid()}"))   # /tmp is a link on macOS
    config = Path(env.get("CLAUDE_CONFIG_DIR") or Path.home() / ".claude")
    return [*map(_rule, scratch), f"Read(/{(config / 'projects').as_posix()}/**/tool-results/**)"]


def add(settings: dict, env: dict | None = None) -> None:
    """Add the rules to the settings a chat passes with --settings."""
    allow = settings.setdefault("permissions", {}).setdefault("allow", [])
    allow.extend(r for r in read_rules(env) if r not in allow)
