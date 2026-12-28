"""Documents in the registered work folders that a person may pick for comparing records (tools/work_compare.py).

Read only. A document is named by its absolute path inside this PC, and by "folder name/relative path" for the AI, so that
the place on the disk is never sent. Every read checks again that the folder is still registered.
"""
from __future__ import annotations

from dataclasses import dataclass
import os
from pathlib import Path
from typing import Callable

import codenotes
from work_files import EXTENSIONS, INVALID

SKIP = {"node_modules", "__pycache__", "archive", "dist", "build", "vendor"}   # generated, borrowed or put away
INSTRUCTIONS = {"agents", "claude", "skill", "gemini"}
GENERATED = ("TASKS.md",)   # written from the tasks themselves (sync_folders)
LIST_LIMIT = 5000


def is_path(name):
    """A document of a work folder. The documents of the workspace keep their names relative to data/docs."""
    return isinstance(name, str) and os.path.isabs(name)


@dataclass
class WorkFolders:
    rows: Callable      # the registered work folders of projects that may be watched: [{path, name, project}]
    private: Callable   # () -> test of a path the person keeps from every AI. Its settings are read once per listing

    def roots(self):
        found = []
        for row in self.rows():
            root = Path(row["path"])
            if root.is_dir():
                skip = SKIP | {str(x) for x in row.get("exclude") or []}
                found.append(dict(root=root.resolve(), name=str(row.get("name") or root.name), project=row.get("project"), skip=skip))
        return found

    def folders(self, project):
        """The project's own folders come first."""
        rows = sorted(self.roots(), key=lambda r: r["project"] != project)
        return [dict(path=str(r["root"]), name=r["name"]) for r in rows]

    @staticmethod
    def _may(p, row, private):
        """p is below row, visible, and a document that may be read."""
        parts = p.relative_to(row["root"]).parts
        return (p.suffix.lower() in EXTENSIONS and p.stem.lower() not in INSTRUCTIONS and parts != GENERATED
                and not any(x.startswith(".") for x in parts) and not row["skip"].intersection(parts[:-1])
                and str(p).isprintable() and not codenotes.is_secret(p) and not private(p))

    def _find(self, name):
        p = Path(name)
        rows = [r for r in self.roots() if p.is_relative_to(r["root"])]
        # In nested folders the nearest one decides.
        row = max(rows, key=lambda r: len(r["root"].parts), default=None)
        if not row or str(p) != name or p.resolve() != p or not self._may(p, row, self.private()) or not p.is_file() or p.stat().st_nlink != 1:
            raise ValueError(INVALID)
        return p, row

    def target(self, name):
        return self._find(name)[0]

    def label(self, name):
        p, row = self._find(name)
        return f"{row['name']}/{p.relative_to(row['root']).as_posix()}"

    def listing(self, folder):
        """The newest documents of one folder first. A folder registered inside it is listed on its own."""
        roots = self.roots()
        row = next((r for r in roots if str(r["root"]) == folder), None)
        if not row:
            raise ValueError(INVALID)
        others = {str(r["root"]) for r in roots if r is not row}
        found, private = [], self.private()
        for top, dirs, names in os.walk(row["root"]):
            dirs[:] = [d for d in dirs if not d.startswith(".") and d not in row["skip"] and os.path.join(top, d) not in others]
            for name in names:
                p = Path(top, name)
                try:
                    if self._may(p, row, private) and not p.is_symlink():
                        found.append((p.stat().st_mtime, p))
                except (OSError, ValueError):
                    continue
        found.sort(key=lambda x: (-x[0], str(x[1])))
        return dict(files=[dict(path=str(p), label=p.relative_to(row["root"]).as_posix()) for _, p in found[:LIST_LIMIT]], total=len(found))
