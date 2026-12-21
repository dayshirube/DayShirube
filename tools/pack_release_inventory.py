"""Enumerate bundled files without loading the workspace or candidate code."""
from __future__ import annotations

import hashlib
import json
from pathlib import Path
import subprocess

from contained_paths import check_tree, child, linked
import packs


def group(paths):
    result = {}
    for name in paths:
        if not name.startswith("packs/"):
            continue
        _, pid, tail = name.split("/", 2)
        if not packs.ID_RE.fullmatch(pid) or not tail or "\\" in tail or Path(tail).as_posix() != tail:
            raise ValueError("invalid bundled path")
        result.setdefault(pid, []).append(tail)
    if not result:
        raise ValueError("no packs")
    return {pid: sorted(names) for pid, names in result.items()}


def sources(app, pid=None):
    if pid is not None and not packs.ID_RE.fullmatch(pid):
        raise ValueError("invalid id")
    prefix = f"packs/{pid}/" if pid else "packs/"
    command = ["git", "-C", str(app), "ls-files", "-z", "--cached", "--others",
               "--exclude-standard", "--", prefix]
    raw = subprocess.run(command, capture_output=True, check=True).stdout.decode()
    names = set(raw.split("\0")) - {""}
    # Deleted tracked files are not in release.build. Reject links before following them.
    return group(n for n in sorted(names) if child(app, n).is_file())


class Distribution:
    """Read the index once. Verify each selected pack against the same index."""

    def __init__(self, root, *, assembled=False):
        if linked(root):
            raise ValueError("linked distribution")
        self.root = root
        raw = child(root, "VERSION").read_bytes()
        self.version = raw.decode().strip()
        build = json.loads(child(root, "BUILD.json").read_bytes())
        listing = child(root, "MANIFEST.txt").read_text(encoding="utf-8").splitlines()
        if (not isinstance(build, dict) or build.get("version") != self.version or "VERSION" not in listing
                or not any(n.startswith("packs/") and n.endswith("/pack.yaml") for n in listing)):
            raise ValueError("incomplete distribution")
        self.files = group(listing)
        hashes = child(root, "HASHES.json")
        self.hashes = None
        if hashes.exists() or "HASHES.json" in listing or assembled:
            self.hashes = json.loads(hashes.read_bytes())
            if (not isinstance(self.hashes, dict) or self.hashes.get("VERSION") != hashlib.sha256(raw).hexdigest()
                    or group(self.hashes) != self.files):
                raise ValueError("distribution indexes disagree")
        if assembled:
            base = child(root, "packs")
            check_tree(base)
            if group(p.relative_to(root).as_posix() for p in base.rglob("*") if p.is_file()) != self.files:
                raise ValueError("unlisted or missing file")

    def read(self, pid, snapshot):
        folder = child(self.root, f"packs/{pid}")
        if pid not in self.files and not folder.exists():
            return None
        if self.hashes is None or pid not in self.files:
            raise ValueError("missing release digests")
        data = snapshot(folder, self.files[pid])
        if any(self.hashes[f"packs/{pid}/{n}"] != f[0] for n, f in data["files"].items()):
            raise ValueError("modified release")
        return data
