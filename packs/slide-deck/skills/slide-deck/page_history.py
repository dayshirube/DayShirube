"""What a page was like before it was changed, so the person can go back to it on the screen.

One file per deck next to the deck record: group-history/<deck>.json
  {"v": 1, "pages": {"<page id>": [{"at": ISO time, "by": "ai" | "edit" | "restore", "picture": thumbs revision, "page": {...}}]}}
Oldest first. The screen writes the same file (history.js): keep the limits and the skipped fields the same there.
"picture" is set when the stored thumbnail showed exactly this version.
"""
import json
import os
import tempfile
from pathlib import Path

PER_PAGE = 20
MAX_BYTES = 200 * 1024          # the store refuses records over 256 KB
SKIPPED = {"id", "comments", "appendixFor"}   # not part of the contents: they stay as they are when a version comes back


def contents(page: dict) -> dict:
    return {k: v for k, v in page.items() if k not in SKIPPED}


def _shown(page: dict) -> dict:
    """Without refs: they only say where the numbers come from."""
    return {k: v for k, v in page.items() if k != "refs"}


def size(record: dict) -> int:
    return len(json.dumps(record, ensure_ascii=False, indent=1).encode("utf-8"))


def trim(record: dict) -> dict:
    """Drop the oldest versions, whichever page they belong to, until the record is small enough."""
    pages = record["pages"]
    for page_id in list(pages):
        pages[page_id] = pages[page_id][-PER_PAGE:]
    while pages and size(record) > MAX_BYTES:
        oldest = min(pages, key=lambda k: pages[k][0]["at"] if pages[k] else "")
        pages[oldest] = pages[oldest][1:]
        if not pages[oldest]:
            del pages[oldest]
    return record


def keep(folder: Path, deck_id: str, page: dict, *, by: str, at: str, picture: str = "") -> None:
    """Add the page as it is now. Called right before it is overwritten."""
    path = folder / f"{deck_id}.json"
    try:
        record = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        record = {}
    pages = record.get("pages") if isinstance(record.get("pages"), dict) else {}
    entry = {"at": at, "by": by, "page": contents(page)}
    if picture:
        entry["picture"] = picture
    versions = pages.get(page["id"]) or []
    if versions and _shown(versions[-1].get("page") or {}) == _shown(entry["page"]):
        return
    pages[page["id"]] = [*versions, entry]
    folder.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=folder, suffix=".tmp")
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        f.write(json.dumps(trim({"v": 1, "pages": pages}), ensure_ascii=False, indent=1) + "\n")
    os.replace(tmp, path)
