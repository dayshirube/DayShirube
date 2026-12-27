"""Named, immutable chat views in the workspace. Only the local screen can manage them."""
from __future__ import annotations

import datetime as dt
import json
import math
import os
import re
import tempfile
import uuid
from pathlib import Path

import secrets_vault

MAX_BYTES = 1024 * 1024
KINDS = {"table", "csv", "tsv", "widget", "diagram", "mermaid", "svg", "map",
         "stats", "compare", "timeline", "refs", "gallery"}
VALUE = {
    "range": r"-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?",
    "number": r"(?:-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)?",
    "date": r"(?:\d{4,}-\d\d-\d\d)?",
    "month": r"(?:\d{4,}-\d\d)?",
    "time": r"(?:\d\d:\d\d(?::\d\d(?:\.\d+)?)?)?",
    "color": r"#[0-9a-fA-F]{6}",
}


def _control(pair):
    if not isinstance(pair, list) or len(pair) != 2 or not isinstance(pair[0], str):
        return False
    kind, value = pair
    if kind in ("checkbox", "radio"):
        return type(value) is bool
    if kind == "select-one":
        return type(value) is int and -1 <= value <= 100000
    return kind in VALUE and isinstance(value, str) and len(value) <= 64 and re.fullmatch(VALUE[kind], value)


def _snapshot(req):
    title, kind = req.get("title"), req.get("lang")
    if not isinstance(title, str) or not title.strip() or len(title) > 100 or not isinstance(kind, str) or kind not in KINDS:
        raise ValueError("invalid")
    item = {"title": " ".join(title.split()), "lang": kind, **_content(req, kind)}
    if "versions" in req or "revision" in req:
        versions, revision = req.get("versions"), req.get("revision")
        if (not isinstance(versions, list) or len(versions) < 2 or
                type(revision) is not int or not 0 <= revision < len(versions)):
            raise ValueError("invalid")
        history = []
        for index, row in enumerate(versions):
            if not isinstance(row, dict) or "versions" in row or row.get("lang", kind) != kind:
                raise ValueError("invalid")
            parent = row.get("parent")
            if index == 0:
                if parent is not None:
                    raise ValueError("invalid")
            elif type(parent) is not int or not 0 <= parent < index:
                raise ValueError("invalid")
            # The current view stays at the top level so old readers can still display it.
            if index == revision and row.keys() - {"parent", "versionName", "changeReason"}:
                raise ValueError("invalid")
            content = {} if index == revision else _content(row, kind)
            for field, limit in (("versionName", 60), ("changeReason", 300)):
                text = row.get(field, "")
                if not isinstance(text, str) or len(text) > limit:
                    raise ValueError("invalid")
                if text.strip():
                    content[field] = " ".join(text.splitlines()).strip() if field == "versionName" else text.strip()
            history.append(dict(content, parent=parent))
        item.update(versions=history, revision=revision)
    if item != secrets_vault.redact_record(item):
        raise ValueError("sensitive")
    return item


def _content(req, kind):
    item = {}
    if kind == "table":
        rows = req.get("rows")
        if not isinstance(rows, list) or not rows or not all(
            isinstance(row, list) and row and all(isinstance(cell, str) for cell in row) for row in rows
        ):
            raise ValueError("invalid")
        item["rows"] = rows
    else:
        src = req.get("src")
        if not isinstance(src, str) or not src.strip():
            raise ValueError("invalid")
        item["src"] = src
    if kind == "widget" and "fields" in req:
        fields = req["fields"]
        if not isinstance(fields, list) or len(fields) > 100 or not all(map(_control, fields)):
            raise ValueError("invalid")
        item["fields"] = fields
    if kind == "map" and "view" in req:
        view = req["view"]
        if not isinstance(view, list) or len(view) != 3 or not all(
            type(n) in (float, int) and abs(n) < 1e7 and math.isfinite(n) for n in view
        ) or abs(view[0]) > 90 or not 0 <= view[2] <= 30:
            raise ValueError("invalid")
        item["view"] = view
    return item


def _path(folder, key):
    if not isinstance(key, str) or not re.fullmatch("[0-9a-f]{32}", key):
        raise ValueError("invalid")
    path = folder / (key + ".json")
    if path.is_symlink():
        raise ValueError("invalid")
    return path


def _read(folder, key):
    path = _path(folder, key)
    with path.open("rb") as f:
        raw = f.read(MAX_BYTES + 1)
    if len(raw) > MAX_BYTES:
        raise ValueError("too_large")
    doc = json.loads(raw)
    if not isinstance(doc, dict) or doc.get("version") != 1:
        raise ValueError("invalid")
    stamp = dt.datetime.fromisoformat(str(doc.get("saved")))
    return dict(_snapshot(doc), id=key, saved=stamp.isoformat())


def manage(data: Path, req: dict) -> dict:
    folder = data / "chat_visuals"
    if folder.is_symlink() or not isinstance(req, dict):
        raise ValueError("invalid")
    action = req.get("action")
    if action == "list":
        items = []
        for path in folder.glob("*.json"):
            try:
                item = _read(folder, path.stem)
            except (OSError, ValueError, RecursionError):
                continue
            entry = {k: item[k] for k in ("id", "title", "lang", "saved")}
            if "versions" in item:
                entry["count"] = len(item["versions"])
            items.append(entry)
        return {"items": sorted(items, key=lambda row: row["saved"], reverse=True)}
    if action == "get":
        return _read(folder, req.get("id"))
    if action == "delete":
        _path(folder, req.get("id")).unlink()
        return {"ok": True}
    if action != "save":
        raise ValueError("invalid")
    doc = dict(_snapshot(req), version=1, saved=dt.datetime.now(dt.timezone.utc).isoformat())
    raw = json.dumps(doc, ensure_ascii=False, allow_nan=False).encode()
    if len(raw) > MAX_BYTES:
        raise ValueError("too_large")
    key = uuid.uuid4().hex
    folder.mkdir(parents=True, exist_ok=True)
    f = tempfile.NamedTemporaryFile(dir=folder, delete=False)
    tmp = Path(f.name)
    try:
        with f:
            f.write(raw)
        os.replace(tmp, _path(folder, key))
    finally:
        tmp.unlink(missing_ok=True)
    return {"id": key}
