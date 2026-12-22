"""Turn on Claude Code's command sandbox for chats whose user has not chosen a setting.

Claude Code leaves the sandbox off by default. DayShirube passes it through --settings, so the user's
files are never changed, and an explicit `sandbox.enabled` (true or false) in them always wins.
Where the sandbox cannot run (for example Linux without bubblewrap), Claude Code runs commands as before.
"""
from __future__ import annotations

import json
from pathlib import Path
import sys

SHELL_PREFIX = "CLAUDE_CODE_SHELL_PREFIX"
MANAGED = {"darwin": Path("/Library/Application Support/ClaudeCode/managed-settings.json"),
           "linux": Path("/etc/claude-code/managed-settings.json")}


def _repo_root(cwd: Path) -> Path | None:
    """Root of the main checkout, where Claude Code keeps settings.local.json for subfolders and worktrees."""
    for folder in (cwd, *cwd.parents):
        git = folder / ".git"
        if git.is_dir():
            return folder
        if git.is_file():
            target = git.read_text(encoding="utf-8").strip().removeprefix("gitdir:").strip()
            common = (folder / target).resolve().parent.parent   # <main>/.git/worktrees/<name>
            return common.parent if common.name == ".git" else folder
    return None


def files(cwd, env) -> list[Path]:
    """Settings files Claude Code reads, lowest precedence first."""
    home = Path(env.get("HOME") or Path.home())
    cwd = Path(cwd)
    out = [Path(env.get("CLAUDE_CONFIG_DIR") or home / ".claude") / "settings.json",
           cwd / ".claude/settings.json", cwd / ".claude/settings.local.json"]
    root = _repo_root(cwd.resolve())
    if root and root != home.resolve():
        out.append(root / ".claude/settings.local.json")
    if sys.platform in MANAGED:
        out.append(MANAGED[sys.platform])
    return list(dict.fromkeys(out))


def own_prefix(cwd, env) -> bool:
    """True when commands already go through a wrapper that is not DayShirube's (output_guard.py), or it is unclear."""
    import output_guard
    if env.get(SHELL_PREFIX) not in (None, "", str(output_guard.SHELL)):
        return True
    try:
        return any(SHELL_PREFIX in (json.loads(p.read_text(encoding="utf-8")).get("env") or {}) for p in files(cwd, env) if p.exists())
    except (OSError, ValueError, AttributeError, TypeError):
        return True


def read(cwd, env) -> dict | None:
    """The user's merged top-level sandbox keys ({} when unset). None when the settings are unclear."""
    if own_prefix(cwd, env):
        return None
    merged: dict = {}
    try:
        for path in files(cwd, env):
            data = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}
            merged.update(data.get("sandbox") or {})
    except (OSError, ValueError, AttributeError, TypeError):
        return None
    return merged


def defaults(cwd, env) -> dict:
    """Sandbox settings to add at launch: {} when the user has chosen, the settings are unclear, or on Windows."""
    if sys.platform not in MANAGED:
        return {}
    chosen = read(cwd, env)
    if chosen is None or "enabled" in chosen:
        return {}
    # Older versions approve every sandboxed command by default; the sandbox must not widen what runs unasked.
    return {"enabled": True, **({} if "autoAllowBashIfSandboxed" in chosen else {"autoAllowBashIfSandboxed": False})}
