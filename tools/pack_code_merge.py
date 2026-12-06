"""コード派生の3者マージと、競合ごとの選択。ここでは実ファイルを変更しない。"""
from __future__ import annotations

from dataclasses import dataclass
import json
from pathlib import Path
import subprocess
import tempfile

import yaml


IDENTITY = {"id", "name", "version", "based_on"}
ACCESS = ("permissions", "optional_permissions", "network")
MISSING = object()
CONFLICT = object()
SIDES = ("base", "own", "upstream")
MAX_TEXT = 16_000
MAX_CHOICES_TEXT = 72_000


class ChoiceError(ValueError):
    """選んだ案を直してから、同じ版で再点検できる。"""


def _text(value):
    if value is MISSING:
        return None
    if isinstance(value, bytes):
        if b"\0" in value:
            return None
        try:
            return value.decode("utf-8")
        except UnicodeError:
            return None
    return yaml.safe_dump(value, allow_unicode=True, sort_keys=False).removesuffix("...\n")


@dataclass(frozen=True)
class Conflict:
    key: str
    kind: str
    versions: tuple

    @property
    def id(self) -> str:
        return f"{self.kind}:{self.key}"

    @property
    def label(self) -> str:
        return f"pack.yaml · {self.key}" if self.kind == "field" else self.key

    def values(self):
        return tuple(_text(value) for value in self.versions)

    def can_edit(self, values: tuple) -> bool:
        return all(value is MISSING or (text is not None and len(text) <= MAX_TEXT)
                   for value, text in zip(self.versions, values))


def _same_change(base, own, upstream):
    if own == upstream or upstream == base:
        return own
    if own == base:
        return upstream
    return CONFLICT


def merge_manifest(base: dict, own: dict, upstream: dict) -> tuple[dict, list[Conflict]]:
    fields, conflicts = {}, []
    for key in dict.fromkeys((*own, *upstream, *base)):
        mine, theirs = own.get(key, MISSING), upstream.get(key, MISSING)
        if key in IDENTITY:
            value = mine
        elif key in ACCESS and (isinstance(mine, list) or isinstance(theirs, list)):
            value = list(dict.fromkeys((mine if isinstance(mine, list) else []) +
                                       (theirs if isinstance(theirs, list) else [])))
        else:
            old = base.get(key, MISSING)
            value = _same_change(old, mine, theirs)
            if value is CONFLICT:
                conflicts.append(Conflict(key, "field", (old, mine, theirs)))
                continue
        if value is not MISSING:
            fields[key] = value
    return fields, conflicts


def _merge_text(base: bytes, own: bytes, upstream: bytes) -> bytes | None:
    if any(_text(body) is None for body in (base, own, upstream)):
        return None
    with tempfile.TemporaryDirectory(prefix="bridge-fork-merge-") as tmp:
        files = [Path(tmp) / name for name in ("own", "base", "upstream")]
        for path, body in zip(files, (own, base, upstream)):
            path.write_bytes(body)
        try:
            result = subprocess.run(["git", "merge-file", "--stdout", *map(str, files)],
                                    capture_output=True, timeout=30)
        except subprocess.TimeoutExpired as ex:
            raise ValueError("3者マージが時間内に終わりませんでした") from ex
    if result.returncode < 0 or result.returncode >= 128 or result.stderr:
        raise ValueError("3者マージに失敗しました: " + result.stderr.decode(errors="replace").strip())
    return result.stdout if not result.returncode else None


def collisions(files) -> set[str]:
    paths = set()
    for name in files:
        for parent in Path(name).parents:
            if parent.as_posix() in files:
                paths.update((name, parent.as_posix()))
    return paths


def merge_files(base: dict, own: dict, upstream: dict) -> tuple[dict, list[Conflict]]:
    merged, pending = {}, set()
    for name in sorted((base.keys() | own.keys() | upstream.keys()) - {"pack.yaml"}):
        versions = tuple(tree.get(name, MISSING) for tree in (base, own, upstream))
        value = _same_change(*versions)
        if value is CONFLICT:
            value = _merge_text(*versions) if MISSING not in versions else None
            if value is None:
                pending.add(name)
                continue
        if value is not MISSING:
            merged[name] = value
    pending.update(collisions(merged.keys() | pending))
    conflicts = []
    for name in sorted(pending):
        merged.pop(name, None)
        conflicts.append(Conflict(name, "file", tuple(tree.get(name, MISSING) for tree in (base, own, upstream))))
    return merged, conflicts


def describe_conflicts(conflicts: list[Conflict]) -> list[dict]:
    remaining = MAX_CHOICES_TEXT
    descriptions = []
    for item in conflicts:
        variants = {}
        values = item.values()
        for side, value, full in zip(SIDES, item.versions, values):
            limit = min(MAX_TEXT, remaining)
            text = full[:limit] if full is not None and limit else None
            remaining -= len(text or "")
            variants[side] = {"present": value is not MISSING, "text": text,
                              "binary": isinstance(value, bytes) and full is None,
                              "truncated": full is not None and text != full}
        descriptions.append({"key": item.id, "label": item.label, "kind": item.kind, "variants": variants,
                             "editable": item.can_edit(values) and not any(v["truncated"] for v in variants.values())})
    return descriptions


def resolve(fields: dict, merged: dict, conflicts: list[Conflict], choices) -> tuple[list[Conflict], dict]:
    if choices is None:
        return conflicts, {}
    if not isinstance(choices, dict):
        raise ValueError("競合の選択は項目ごとに指定してください")
    if set(choices) - {item.id for item in conflicts}:
        raise ValueError("この更新にない競合が指定されました")
    previews = {item["key"]: item for item in describe_conflicts(conflicts)} if choices else {}
    pending, accepted = [], {}
    remaining = MAX_CHOICES_TEXT
    for item in conflicts:
        if item.id not in choices:
            pending.append(item)
            continue
        decision = choices[item.id]
        if not isinstance(decision, dict):
            raise ValueError("競合の選択形式が違います")
        pick = decision.get("pick")
        target = fields if item.kind == "field" else merged
        if pick in ("own", "upstream") and decision.keys() == {"pick"}:
            value = item.versions[SIDES.index(pick)]
        elif pick == "custom" and decision.keys() == {"pick", "text"}:
            text = decision["text"]
            if (not isinstance(text, str) or len(text) > min(MAX_TEXT, remaining) or "\0" in text
                    or not previews[item.id]["editable"]):
                raise ChoiceError(f"この競合はテキスト案として取り込めません: {item.label}")
            remaining -= len(text)
            if item.kind == "field":
                try:
                    value = yaml.safe_load(text)
                    # 普通の設定値として扱えることを確認する。循環する別名などは受け付けない。
                    json.dumps(value, allow_nan=False)
                except (yaml.YAMLError, ValueError, TypeError, RecursionError) as ex:
                    raise ChoiceError(f"{item.label} の YAML の値を確認してください") from ex
            else:
                value = text.encode("utf-8")
        else:
            raise ValueError(f"元の版、自分の版、または解消案を指定してください: {item.label}")
        if value is not MISSING:
            target[item.key] = value
        accepted[item.id] = decision
    return pending, accepted
