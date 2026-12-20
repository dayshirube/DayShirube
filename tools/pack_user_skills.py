"""Skills of official packs that work in every folder (`skills_scope: user` in pack.yaml).

A pack's skills are normally linked into the workspace only. A pack for developers is used inside code folders,
so while it is on its skills are also linked into ~/.claude/skills and ~/.agents/skills, like skills-global/.
A skill the user placed there, or keeps in the workspace's skills-user/, always wins over the pack's.
"""
from __future__ import annotations

import os
import sys
from pathlib import Path

DEFAULT_HOME = Path.home() / ".config" / "bridge" / "home"


def is_default(ws: Path) -> bool:
    """Only the default workspace may change the user's home; test and sample workspaces must not."""
    try:
        return Path(DEFAULT_HOME.read_text(encoding="utf-8").strip()).expanduser().resolve() == ws.resolve()
    except (OSError, ValueError):
        return False


def _ours(link: Path, names: dict[str, set[str]]) -> bool:
    """A link to <any DayShirube copy>/packs/<user-scope pack>/skills/<name>. Covers a switch between app copies."""
    if not link.is_symlink():
        return False
    parts = Path(os.readlink(link)).parts
    return (len(parts) > 4 and parts[-4] == "packs" and parts[-2] == "skills"
            and parts[-1] == link.name and link.name in names.get(parts[-3], set()))


def link(ws: Path) -> list[str]:
    """Match the links with the packs that are on. Returns the changes."""
    if sys.platform == "win32":
        return []
    import packs
    import skill_import
    scoped = [p for p in packs.list_packs(ws, check_updates=False) if p["official"] and p.get("skills_scope") == "user"]
    names = {p["id"]: set(p["own_skills"]) for p in scoped}
    mine = ws / "skills-user"
    want = {s: Path(p["dir"]) / "skills" / s for p in scoped if p["enabled"] and not p["error"]
            for s in p["own_skills"] if not (mine / s / "SKILL.md").is_file()}
    made = []
    for root in skill_import.USER_LINKS:
        for old in sorted(root.iterdir()) if root.is_dir() else []:
            if _ours(old, names) and Path(os.readlink(old)) != want.get(old.name):
                old.unlink()
                if old.name not in want:
                    made.append(f"{old} を外しました")
        for name, src in sorted(want.items()):
            dst = root / name
            if dst.is_symlink() or dst.exists():
                continue   # already ours, or the user's own skill
            root.mkdir(parents=True, exist_ok=True)
            dst.symlink_to(src, target_is_directory=True)
            made.append(f"{dst} → {src}")
    return made
