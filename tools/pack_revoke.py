"""Packs withdrawn from a catalog (docs/pack-safety.md ③).

A catalog may carry `revoked: [{id, versions ("*" or a list), sha256: [...], action: stop|warn, reason, note, date}]`.
The official catalog is signed, so its entries can stop a pack; entries of other catalogs only warn.

- pack_catalog.listing() keeps the entries of every catalog it read in .bridge/pack-revoked.json (remember()).
- apply() matches them against the packs in the workspace, writes data/packs.yaml `revoked: {id: record}`
  and turns off packs whose entry says stop. Records go away when their catalog no longer lists them.
- blocked() is asked before a pack is enabled or added from a catalog; a pack under `stop` cannot come back.
- loop() checks once after serve starts and then once a day, only while a pack from outside the app is present.

A pack matches when it came from the same catalog with the same id and a listed version, or when its content hash
(the one recorded at install, or the folder's tree_hash) is listed. Hashes from the official catalog match packs
from any source (a ZIP or a GitHub folder with the same content).
"""
from __future__ import annotations

import json
import re
import sys
import time
from pathlib import Path

ACTIONS = ("stop", "warn")
REASONS = ("data-exfiltration", "malicious-instruction", "inappropriate", "license", "author-request")
SHA_RE = re.compile(r"^[0-9a-f]{64}$")
ID_RE = re.compile(r"^[a-z0-9][a-z0-9-]{0,40}$")
DAY = 24 * 60 * 60


def _file(ws: Path) -> Path:
    return ws / ".bridge" / "pack-revoked.json"


def clean(raw, catalog: str, official: bool) -> list[dict]:
    """Entries of one catalog in a known shape. Other catalogs cannot stop a pack, only warn."""
    out = []
    for e in raw if isinstance(raw, list) else []:
        if not isinstance(e, dict) or not ID_RE.match(str(e.get("id") or "")):
            continue
        versions = "*" if e.get("versions") == "*" else [str(v) for v in e.get("versions") or [] if isinstance(v, (str, int, float))]
        hashes = [str(h) for h in e.get("sha256") or [] if SHA_RE.match(str(h))]
        if not versions and not hashes:
            continue
        action = e.get("action") if e.get("action") in ACTIONS else "warn"
        out.append({"id": str(e["id"]), "versions": versions, "sha256": hashes,
                    "action": action if official else "warn",
                    "reason": e.get("reason") if e.get("reason") in REASONS else "",
                    "note": str(e.get("note") or "")[:200], "date": str(e.get("date") or "")[:10],
                    "catalog": catalog, "official": official})
    return out


def remember(ws: Path, entries: list[dict], read: list[str]) -> None:
    """Called by pack_catalog.listing with the entries of the catalogs it could read (the official one only when verified)."""
    import pack_fork
    f = _file(ws)
    f.parent.mkdir(parents=True, exist_ok=True)
    try:
        old = json.loads(f.read_text(encoding="utf-8")) if f.exists() else {}
    except (OSError, ValueError):
        old = {}
    # a catalog that could not be read this time keeps its last entries
    kept = [e for e in old.get("entries") or [] if isinstance(e, dict) and e.get("catalog") not in read]
    pack_fork._write(f, json.dumps({"entries": kept + entries, "read": sorted(set(read) | set(old.get("read") or []))},
                                   ensure_ascii=False))


def entries(ws: Path) -> list[dict]:
    try:
        return json.loads(_file(ws).read_text(encoding="utf-8")).get("entries") or []
    except (OSError, ValueError, AttributeError):
        return []


def _hashes(ws: Path, p: dict) -> set[str]:
    import packs
    out = set()
    m = packs._local_manifest(ws, p["id"])
    if m.get("source_sha256"):
        out.add(str(m["source_sha256"]))
    if p.get("dir") and Path(p["dir"]).is_dir():
        out.add(packs.tree_hash(Path(p["dir"])))
    return out


def match(p: dict, items: list[dict], hashes: set[str]) -> dict | None:
    """The entry that applies to this pack: stop before warn."""
    hits = []
    for e in items:
        same_origin = p.get("source_catalog") and p["source_catalog"] == e["catalog"] and p["id"] == e["id"]
        version_hit = same_origin and (e["versions"] == "*" or str(p.get("version") or "") in e["versions"])
        hash_hit = bool(hashes.intersection(e["sha256"])) and (e["official"] or same_origin)
        if version_hit or hash_hit:
            hits.append(e)
    return min(hits, key=lambda e: ACTIONS.index(e["action"])) if hits else None


def _outside(ws: Path) -> list[dict]:
    import packs
    return [p for p in packs.list_packs(ws, check_updates=False)
            if not p["official"] and not p.get("code_fork") and p.get("dir")]


def blocked(ws: Path, p: dict) -> dict | None:
    """The stop entry that keeps this workspace pack from being enabled, if any."""
    if p.get("official") or p.get("code_fork"):
        return None
    e = match(p, [x for x in entries(ws) if x["action"] == "stop"], _hashes(ws, p))
    return e


def blocked_item(ws: Path, item: dict) -> dict | None:
    """The stop entry for a catalog item about to be added (same catalog and version, or its listed hash)."""
    probe = {"id": item["id"], "version": item.get("version"), "source_catalog": item.get("catalog_url")}
    return match(probe, [x for x in entries(ws) if x["action"] == "stop"], {str(item.get("sha256") or "")})


def _record(e: dict, p: dict) -> dict:
    return {k: e[k] for k in ("action", "reason", "note", "date", "catalog")} | {"version": str(p.get("version") or "")}


def apply(ws: Path) -> dict:
    """Match the remembered entries against the workspace. Returns {"stopped": [...], "warned": [...], "cleared": [...]}."""
    import packs
    try:
        read = set(json.loads(_file(ws).read_text(encoding="utf-8")).get("read") or [])
    except (OSError, ValueError, AttributeError):
        read = set()
    items = entries(ws)
    found, stop = {}, []
    present = _outside(ws)
    for p in present:
        e = match(p, items, _hashes(ws, p))
        if e:
            found[p["id"]] = _record(e, p)
            if e["action"] == "stop" and p["enabled"]:
                stop.append(p["id"])
    out = {"stopped": stop, "warned": [], "cleared": []}
    with packs.state_lock(ws):
        state = packs._state(ws)
        old = state.get("revoked") or {}
        new = {}
        ids = {p["id"] for p in present}
        for pid, rec in old.items():
            if pid in found or pid not in ids:
                continue
            if isinstance(rec, dict) and rec.get("catalog") not in read:
                new[pid] = rec   # its catalog was not read: keep it until we know
            else:
                out["cleared"].append(pid)
        for pid, rec in found.items():
            prev = old.get(pid) if isinstance(old.get(pid), dict) else {}
            if rec["action"] == "warn" and prev.get("kept") and prev.get("date") == rec["date"]:
                rec["kept"] = True
            if rec["action"] == "warn" and not prev:
                out["warned"].append(pid)
            new[pid] = rec
        if new != old:
            if new:
                state["revoked"] = new
            else:
                state.pop("revoked", None)
            packs._save_state(ws, state)
    for pid in stop:
        packs.set_enabled(ws, pid, False)
    out["changed"] = bool(stop or out["warned"] or out["cleared"] or new != old)
    return out


def keep(ws: Path, pack_id: str) -> dict:
    """Keep using a pack whose entry only warns (the person read the note)."""
    import packs
    with packs.state_lock(ws):
        state = packs._state(ws)
        rec = (state.get("revoked") or {}).get(pack_id)
        if not isinstance(rec, dict):
            raise ValueError(f"取り下げの知らせがありません: {pack_id}")
        if rec.get("action") == "stop":
            raise PermissionError("置き場が止めたパックは使い続けられません。外してください")
        rec["kept"] = True
        packs._save_state(ws, state)
    return rec


def check(ws: Path) -> dict:
    """Fetch the catalogs (pack_catalog.listing remembers their entries) and apply them."""
    import pack_catalog
    pack_catalog.listing(ws)
    return apply(ws)


def loop(ws: Path, lock, on_change, quiet=lambda: False, first_wait: int = 120):
    """serve: once after start, then once a day. Nothing is fetched while no pack from outside the app is present."""
    time.sleep(first_wait)
    while True:
        try:
            if _outside(ws) and not quiet():
                res = check(ws)
                if res.get("changed"):
                    with lock:
                        on_change(res)
        except Exception as exc:
            print("パックの取り下げの確認:", type(exc).__name__, file=sys.stderr)
        time.sleep(DAY)
