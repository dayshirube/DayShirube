"""Switch a personal copy of a pack that became a standard pack to the standard version.

Some packs (bookkeeping, cloud-costs, trend-watch) were first made in the workspace and later shipped with the app.
While the workspace copy exists, packs.py keeps using it (_legacy_builtins). Switching moves the copy to the shelf of
uninstalled packs (packs/_uninstalled/, kept, not deleted) and installs the standard pack. The data under
data/pack-store/<id>/ is keyed by the pack ID, so both versions read the same records.
"""
from __future__ import annotations

from pathlib import Path

import yaml

import packs


def standard_version(pack_id: str) -> str | None:
    try:
        m = yaml.safe_load((packs.APP / "packs" / pack_id / "pack.yaml").read_text(encoding="utf-8"))
    except (OSError, yaml.YAMLError):
        return None
    return str(m.get("version") or "") if isinstance(m, dict) else None


def offers(ws: Path) -> dict[str, str]:
    """{pack ID: standard version} for personal copies that a standard pack can replace."""
    legacy = packs._legacy_builtins(ws, packs._state(ws))
    return {pid: v for pid in sorted(legacy) if (v := standard_version(pid)) is not None}


def switch(ws: Path, pack_id: str) -> dict:
    with packs.state_lock(ws):
        d = packs._state(ws)
        if pack_id not in packs._legacy_builtins(ws, d) or standard_version(pack_id) is None:
            raise ValueError(f"パック {pack_id} は標準版に切り替えられません")
        src = packs.local_root(ws) / pack_id
        dst = packs.pack_path(packs.shelf_root(ws), pack_id)
        if dst.exists():
            raise ValueError(f"以前の個人版が packs/_uninstalled/{pack_id} にあるため、上書きせず切替を止めました")
        dst.parent.mkdir(parents=True, exist_ok=True)
        src.rename(dst)
        d["installed_official"] = sorted(set(d.get("installed_official") or []) | {pack_id})
        d["enabled"] = sorted(set(d.get("enabled") or []) - {pack_id})
        d["paused"] = sorted(set(d.get("paused") or []) - {pack_id})
        packs._save_state(ws, d)
        packs._redeploy(ws)
    return {"packs": packs.list_packs(ws, with_welcome=True)}
