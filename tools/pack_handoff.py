"""Hand a pack over to its user when it stops shipping with the app.

A pack that leaves packs/ for the community catalog is kept for a few versions in moved-packs/<id>/, with the same files as
the catalog has. Nothing there runs or is listed. On the first start after the update, a workspace that uses such a pack gets
its own copy in <workspace>/packs/, recorded as added from the official catalog, so it keeps working and is updated from
there. No connection is needed, and the records under data/pack-store/<id>/ stay where they are (docs/packs/installation.md).
"""
from __future__ import annotations

import shutil
import tempfile
from pathlib import Path

import yaml

import packs
from pack_catalog import OFFICIAL, SOURCE_FIELDS, _keep_original

SOURCE = "https://github.com/dayshirube/packs/tree/HEAD/packs/"


def moved_root() -> Path:
    return packs.APP / "moved-packs"


def moved_ids() -> set[str]:
    """Packs that left the app. One that is still (or again) in packs/ is not moved."""
    root = moved_root()
    if not root.is_dir():
        return set()
    return {d.name for d in root.iterdir() if packs.ID_RE.fullmatch(d.name) and (d / "pack.yaml").is_file()
            and not (packs.APP / "packs" / d.name).is_dir()}


def _selected_skin(ws: Path) -> str:
    try:
        ui = yaml.safe_load((ws / "data" / "ui.yaml").read_text(encoding="utf-8"))
    except (OSError, UnicodeError, yaml.YAMLError):
        return ""
    return str(ui.get("skin") or "") if isinstance(ui, dict) else ""


def _parents(ws: Path) -> set[str]:
    """Bundled skins that the user's own skins are laid over."""
    out = set()
    root = packs.local_root(ws)
    for d in root.iterdir() if root.is_dir() else []:
        based = packs._local_manifest(ws, d.name).get("based_on")
        if isinstance(based, dict) and based.get("source", "official") == "official" and based.get("mode", "values") == "values":
            out.add(str(based.get("id")))
    return out


def _copy(ws: Path, pid: str) -> None:
    root = packs.local_root(ws)
    root.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix=".handoff-", dir=root) as tmp:
        staged = Path(tmp) / pid
        shutil.copytree(moved_root() / pid, staged, ignore=shutil.ignore_patterns("__pycache__", ".DS_Store", ".base", ".prev"))
        packs.check_tree(staged)
        manifest = staged / "pack.yaml"
        fields = {k: v for k, v in yaml.safe_load(manifest.read_text(encoding="utf-8")).items() if k not in SOURCE_FIELDS}
        fields.update(source=SOURCE + pid, source_catalog=OFFICIAL)
        manifest.write_text(yaml.safe_dump(fields, allow_unicode=True, sort_keys=False), encoding="utf-8")
        _keep_original(staged)
        staged.rename(root / pid)


def run(ws: Path) -> list[str]:
    """Hand over what this workspace uses. Returns the ids now in the workspace; one that failed is tried again next time."""
    moved = moved_ids()
    if not moved:
        return []
    with packs.state_lock(ws):
        state = packs._state(ws)
        if state.get("_invalid"):
            return []
        if "installed_official" in state:
            owned = moved & set(state.get("installed_official") or [])
        else:   # older workspaces had every pack on without choosing: keep only the skin in use
            owned = moved & {_selected_skin(ws)} - set(state.get("disabled") or [])
        paused, enabled = set(state.get("paused") or []), set(state.get("enabled") or [])
        done = []
        for pid in sorted(owned | (moved & _parents(ws))):
            dest = packs.local_root(ws) / pid
            mine = dest.exists() or dest.is_symlink()   # the user's own folder with this id is never replaced or turned on
            if not mine:
                try:
                    _copy(ws, pid)
                except (OSError, ValueError, yaml.YAMLError) as ex:
                    print(f"[pack handoff] {pid}: {ex}")
                    continue
                done.append(pid)
            if pid in owned:
                if not mine and pid not in paused:
                    enabled.add(pid)
                paused.discard(pid)
                if "installed_official" in state:
                    state["installed_official"] = [x for x in state["installed_official"] if x != pid]
        if state != packs._state(ws) or enabled != set(state.get("enabled") or []):
            state["enabled"] = sorted(enabled)
            if "paused" in state:
                state["paused"] = sorted(paused)
            packs._save_state(ws, state)
        if done:
            packs._redeploy(ws)
    return done
