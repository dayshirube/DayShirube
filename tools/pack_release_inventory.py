"""Enumerate bundled files without loading the workspace or candidate code."""
from __future__ import annotations

import hashlib
import json
import os
from pathlib import Path
import re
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
        self.raw_version = raw = child(root, "VERSION").read_bytes()
        self.version = raw.decode().strip()
        build = json.loads(child(root, "BUILD.json").read_bytes())
        listing = child(root, "MANIFEST.txt").read_text(encoding="utf-8").splitlines()
        if (not isinstance(build, dict) or build.get("version") != self.version or "VERSION" not in listing
                or not any(n.startswith("packs/") and n.endswith("/pack.yaml") for n in listing)):
            raise ValueError("incomplete distribution")
        self.files = group(listing)
        self.build_commit = build.get("commit")
        self.verified_commit = None
        self.modes = {}
        hashes = child(root, "HASHES.json")
        self.hashes = None
        if hashes.exists() or "HASHES.json" in listing or assembled:
            self.hashes = json.loads(hashes.read_bytes())
            if (not isinstance(self.hashes, dict) or self.hashes.get("VERSION") != hashlib.sha256(raw).hexdigest()
                    or group(self.hashes) != self.files):
                raise ValueError("distribution indexes disagree")
        if assembled:
            self._check_tree()

    def _check_tree(self):
        base = child(self.root, "packs")
        check_tree(base)
        if group(p.relative_to(self.root).as_posix() for p in base.rglob("*") if p.is_file()) != self.files:
            raise ValueError("unlisted or missing file")

    def verify_legacy(self, app):
        """Reconstruct an in-memory index only from a matching local release tag."""
        def git(*args):
            return subprocess.run(
                ["git", "--no-replace-objects", "-C", str(app), *args],
                env=dict(os.environ, GIT_NO_LAZY_FETCH="1"), capture_output=True, check=True,
            ).stdout.decode("utf-8")

        # The caller has validated the numeric version. Never resolve refs in the supplied artifact.
        short = self.build_commit
        if not isinstance(short, str) or not re.fullmatch(r"[0-9a-f]{7,64}", short):
            raise ValueError("missing or dirty build commit")
        commit = git("rev-parse", "--verify", f"refs/tags/v{self.version}^{{commit}}").strip()
        if not commit.startswith(short):
            raise ValueError("build commit differs from release tag")
        self._check_tree()
        tree = git("ls-tree", "-rz", commit, "--", "VERSION", "packs/")
        entries = {}
        for item in tree.split("\0"):
            if not item:
                continue
            meta, name = item.split("\t", 1)
            mode, kind, oid = meta.split()
            if kind != "blob" or mode not in ("100644", "100755") or name in entries:
                raise ValueError("invalid release tree entry")
            entries[name] = (mode, oid)
        if "VERSION" not in entries or group(entries) != self.files:
            raise ValueError("manifest differs from release tag")
        hashes, modes = {}, {}
        for name, (mode, oid) in entries.items():
            path = child(self.root, name)
            data = self.raw_version if name == "VERSION" else path.read_bytes()
            blob = hashlib.new("sha1" if len(oid) == 40 else "sha256", usedforsecurity=False)
            blob.update(b"blob %d\0" % len(data))
            blob.update(data)
            modes[name] = path.stat().st_mode & 0o111
            if blob.hexdigest() != oid or (os.name != "nt" and bool(modes[name]) != (mode == "100755")):
                raise ValueError("file differs from release tag")
            hashes[name] = hashlib.sha256(data).hexdigest()
        self.hashes, self.modes, self.verified_commit = hashes, modes, commit

    def read(self, pid, snapshot):
        folder = child(self.root, f"packs/{pid}")
        if pid not in self.files and not folder.exists():
            return None
        if self.hashes is None or pid not in self.files:
            raise ValueError("missing release digests")
        data = snapshot(folder, self.files[pid])
        for n, f in data["files"].items():
            key = f"packs/{pid}/{n}"
            if self.hashes[key] != f[0] or (self.verified_commit and self.modes[key] != f[2]):
                raise ValueError("modified release")
        return data
