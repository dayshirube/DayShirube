"""Which files the document viewer may show besides the plain contents of registered folders.

- A git worktree kept inside a registered folder (.worktrees/<name>/ or .claude/worktrees/<name>/) is a working copy
  of the same project, so it follows the rules of the place it copies.
- A file outside every registered folder can be read, never edited, from the screen of this PC. It must sit under the
  home folder, outside hidden folders and app data, and its name must not suggest that it holds secrets.
"""
from __future__ import annotations

import re
from pathlib import Path

import codenotes

_WORKTREES = ((".worktrees",), (".claude", "worktrees"))
_APP_DATA = {"library", "appdata"}
_SECRET_NAME = re.compile(r"secret|credential|passw|private|token|service[-_]?account", re.I)
_DATA = {".json", ".yaml", ".yml", ".toml", ".ini", ".cfg", ".txt", ".csv", ".xml"}   # hold values, unlike code or prose


def without_worktree(parts: tuple[str, ...]) -> tuple[str, ...]:
    """Path parts with the worktree folder removed: ('.worktrees', 'fix', 'docs', 'a.md') -> ('docs', 'a.md')."""
    for i in range(len(parts)):
        for mark in _WORKTREES:
            end = i + len(mark)
            if parts[i:end] == mark and len(parts) > end + 1 and not parts[end].startswith("."):
                return parts[:i] + parts[end + 1:]
    return parts


def hidden(parts: tuple[str, ...]) -> bool:
    return any(p.startswith(".") for p in without_worktree(parts))


def readable_outside(q: Path, home: Path) -> bool:
    """q (already resolved) may be shown read-only although no registered folder contains it."""
    if not q.is_relative_to(home) or codenotes.is_secret(q):
        return False
    parts = q.relative_to(home).parts
    if hidden(parts) or parts[0].lower() in _APP_DATA:
        return False
    return not (q.suffix.lower() in _DATA and _SECRET_NAME.search(q.name))
