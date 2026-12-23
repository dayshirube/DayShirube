"""Update project display settings without rewriting its tasks or links."""
from __future__ import annotations

import json
import tempfile
from pathlib import Path

import yaml


def _edit_yaml(text: str, changes: dict) -> str:
    if not changes:
        return text
    root = yaml.compose(text, Loader=yaml.SafeLoader)
    if not isinstance(root, yaml.MappingNode):
        raise ValueError("プロジェクトの設定を読み込めませんでした")
    fields = {key.value: value for key, value in root.value if isinstance(key, yaml.ScalarNode)}
    edits = []
    missing = []
    for key, value in changes.items():
        encoded = json.dumps(value, ensure_ascii=False)
        if key not in fields:
            missing.append(f"{key}: {encoded}")
            continue
        node = fields[key]
        start, end = node.start_mark.index, node.end_mark.index
        # Block strings end at the next key. Keep the line break before it.
        old = text[start:end]
        if start == end:
            encoded = " " + encoded
        if old.endswith("\n"):
            encoded += "\r\n" if old.endswith("\r\n") else "\n"
        edits.append((start, end, encoded))
    if missing:
        end = root.end_mark.index
        if root.flow_style:
            end -= 1   # Insert before the closing brace.
            separator = " " if text[:end].rstrip().endswith(",") else ", "
            addition = separator + ", ".join(missing)
        else:
            newline = "\r\n" if "\r\n" in text else "\n"
            addition = ("" if text[:end].endswith("\n") else newline) + newline.join(missing) + newline
        edits.append((end, end, addition))
    edited = text
    for start, end, value in sorted(edits, reverse=True):
        edited = edited[:start] + value + edited[end:]
    if yaml.safe_load(edited) != {**yaml.safe_load(text), **changes}:
        raise ValueError("プロジェクトの設定を安全に変更できませんでした")
    return edited


def update(folder: Path, projects: list[dict], req: dict) -> str:
    project = next((p for p in projects if p["id"] == req.get("id")), None)
    if project is None:
        raise ValueError("プロジェクトが見つかりません")
    changes = {}
    if "name" in req:
        name = req["name"].strip() if isinstance(req["name"], str) else ""
        if not name or len(name) > 40 or any(ord(c) < 32 for c in name):
            raise ValueError("プロジェクト名を40文字以内で入力してください")
        if name != project.get("name"):
            if any(p.get("name") == name for p in projects if p["id"] != project["id"]):
                raise ValueError(f"「{name}」はもうあります")
            changes["name"] = name
            old_name = str(project.get("name") or "")
            if project.get("short") in (None, "", old_name, old_name[:8]):
                changes["short"] = name[:8]
    if "color" in req:
        color = req["color"]
        if type(color) is not int or not 1 <= color <= 8:
            raise ValueError("プロジェクトの色を選んでください")
        changes["color"] = color
    if changes:
        path = folder / project["_file"]
        with path.open(encoding="utf-8", newline="") as source:
            text = source.read()
        updated = _edit_yaml(text, changes)
        output = tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", newline="", dir=folder, delete=False)
        temp = Path(output.name)
        try:
            with output:
                output.write(updated)
            temp.chmod(path.stat().st_mode & 0o777)
            temp.replace(path)
        finally:
            temp.unlink(missing_ok=True)
    return project["id"]
