"""Report a pack to the official catalog (docs/pack-safety.md ④).

The "…" menu of a pack from outside the app opens a dialog; the screen (app/js/features/pack-flag.js) fills a GitHub issue form of dayshirube/packs
(.github/ISSUE_TEMPLATE/report.yml) with what identifies the pack, and the person sends it from their GitHub account.
Nothing about the person (tasks, names, paths) goes into the URL; the source is shown as a kind, not a local path.
"""
from __future__ import annotations

from pathlib import Path

KINDS = ("危ない動き", "不適切な内容", "権利の侵害", "動かない")
MAX_DETAILS = 500   # keeps the URL well under what GitHub accepts


def _source(p: dict) -> str:
    """Where the pack came from, without local paths."""
    cat, src = str(p.get("source_catalog") or ""), str(p.get("source") or "")
    if cat:
        return f"一覧 {cat}" if cat.startswith("https://") else "手元の一覧"
    return src if src.startswith("https://github.com/") else "ファイル"


def info(ws: Path, pack_id: str) -> dict:
    """What identifies a pack in a report: id, name, version, content hashes and where it came from."""
    import packs
    p = packs.packs_by_id(ws).get(pack_id)
    if not p or p["official"] or p.get("code_fork") or not p.get("dir"):
        raise ValueError("知らせられるのは、置き場・GitHub・ファイルから入れたパックだけです")
    if not (p.get("source") or p.get("source_catalog")):
        raise ValueError("自分で作ったパックです。直すときは「作る」から")
    m = packs._local_manifest(ws, pack_id)
    return {"id": pack_id, "name": p["name"], "version": str(p.get("version") or ""),
            "sha256": str(m.get("source_sha256") or packs.tree_hash(Path(p["dir"]))),
            "source": _source(p), "enabled": bool(p["enabled"])}
