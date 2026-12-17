"""公式パックの宣言に従って、配布できる値の差分を読む・保存する。"""
from __future__ import annotations

import hashlib
from pathlib import Path
import tempfile

import yaml

from contained_paths import child, linked
import developer_profile
import pack_fork
import packs


KIND = "customization"
MAX_BYTES = 32 * 1024
MANIFEST_KEYS = {"id", "name", "description", "version", "kind", "icon", "author", "author_id", "author_icon",
                 "based_on", "source", "source_catalog", "source_ref", "source_sha256"}


def schema(manifest: dict) -> dict:
    fields = manifest.get("customize", {})
    if not isinstance(fields, dict):
        raise ValueError("customize は変更できる項目の一覧にしてください")
    result = {}
    for key, spec in fields.items():
        if not isinstance(key, str) or not packs.ID_RE.fullmatch(key):
            raise ValueError(f"customize の項目 ID が不正です: {key}")
        if key in ("name", "description") and spec is True:
            result[key] = {"type": "text", "label": "表示名" if key == "name" else "パックの説明",
                           "default": str(manifest.get(key) or "")}
            continue
        if not isinstance(spec, dict) or not isinstance(spec.get("label"), str) or not spec["label"].strip():
            raise ValueError(f"customize.{key} のラベルを指定してください")
        kind = spec.get("type")
        if kind == "text" and isinstance(spec.get("default"), str):
            result[key] = {field: spec[field] for field in ("type", "label", "default")}
            continue
        items = spec.get("items")
        if not isinstance(items, dict) or not items or any(not isinstance(k, str) or not packs.ID_RE.fullmatch(k)
                                                            or not isinstance(v, str) for k, v in items.items()):
            raise ValueError(f"customize.{key} に項目 ID と表示名を指定してください")
        # 項目一覧そのものを既定の順序とする。画面へは順序付きの配列で渡す。
        default = spec.get("default") if kind == "choice" else list(items)
        if kind not in ("choice", "layout") or (kind == "choice" and (not isinstance(default, str) or default not in items)):
            raise ValueError(f"customize.{key} の種類または既定値が不正です")
        result[key] = {"type": kind, "label": spec["label"], "default": default, "items": list(items.items())}
    return result


def _read(folder: Path, manifest: dict) -> dict:
    files = [f for f in folder.iterdir() if f.name not in (".base", ".prev")]   # kept by updates (pack_catalog.py)
    if (linked(folder) or set(manifest) - MANIFEST_KEYS or any(f.name not in {"pack.yaml", "overrides.yaml", "README.md"}
                                                               or linked(f) or not f.is_file() for f in files)):
        raise ValueError("値の派生には pack.yaml・overrides.yaml・README.md だけを入れられます")
    with (folder / "overrides.yaml").open("rb") as stream:
        body = stream.read(MAX_BYTES + 1)
    if len(body) > MAX_BYTES:
        raise ValueError("overrides.yaml が大きすぎます")
    data = yaml.safe_load(body)
    if not isinstance(data, dict):
        raise ValueError("overrides.yaml は項目名と値の一覧にしてください")
    return data


def _values(fields: dict, overrides: dict, *, strict: bool = False) -> tuple[dict, list[str]]:
    active, skipped = {}, []
    for key, val in overrides.items():
        field = fields.get(key)
        if field:
            kind = field["type"]
            if kind == "text" and isinstance(val, str) and 0 < len(val.strip()) <= 240 and not any(ord(c) < 32 for c in val):
                active[key] = val.strip()
                continue
            ids = dict(field.get("items", []))
            if kind == "choice" and isinstance(val, str) and val in ids:
                active[key] = val
                continue
            if (kind == "layout" and isinstance(val, dict) and set(val) <= {"order", "hidden"}
                    and all(isinstance(row, list) and all(isinstance(k, str) for k in row) for row in val.values())):
                active[key] = {part: list(dict.fromkeys(k for k in row if k in ids)) for part, row in val.items()}
                if active[key] == val:
                    continue
        skipped.append(str(key))
    if strict and skipped:
        raise ValueError("変更できる値を確認してください: " + "・".join(skipped))
    return active, skipped


def _apply(fields: dict, layers: list[dict]) -> tuple[dict, list[str]]:
    values = {key: spec["default"] for key, spec in fields.items() if spec["type"] != "layout"}
    layouts = {key: {"order": spec["default"], "hidden": []} for key, spec in fields.items() if spec["type"] == "layout"}
    skipped = []
    for layer in layers:
        clean, unused = _values(fields, layer)
        skipped.extend(unused)
        for key, value in clean.items():
            if key not in layouts:
                values[key] = value
                continue
            current = layouts[key]
            if "order" in value:
                order = value["order"]
                placed = iter(order)
                current["order"] = [next(placed) if item in order else item for item in current["order"]]
            if "hidden" in value:
                current["hidden"] = value["hidden"]
    return {**values, **layouts}, list(dict.fromkeys(skipped))


def profile(folder: Path, manifest: dict, ws: Path | None) -> dict:
    """義務やコードは継承せず、元の公式パックまで値の差分をたどる。"""
    layers, ancestors = [], []
    current, fields = folder, manifest
    seen = {folder.resolve()}
    for _ in range(pack_fork.MAX_DEPTH):
        based = pack_fork.based_on(fields)
        if fields.get("kind") != KIND or not based or based["mode"] != "values":
            raise ValueError("値の派生には公式パックか、その値の派生を指定してください")
        layers.append(_read(current, fields))
        current = pack_fork.parent_dir(current, based, ws=ws, staged=folder.parent, feature_values=True)
        path = current.resolve()
        if path in seen:
            raise ValueError("based_on が輪になっています")
        seen.add(path)
        ancestors.append(based["id"])
        fields = pack_fork._manifest(current)
        if based["source"] == "official":
            spec = schema(fields)
            if not spec:
                raise ValueError(f"元のパック {current.name} に変更できる項目がありません")
            inherited, _ = _apply(spec, list(reversed(layers[1:])))
            current_values, skipped = _apply(spec, list(reversed(layers)))
            return {"root": current.name, "ancestors": ancestors, "fields": spec, "inherited": inherited,
                    "overrides": _values(spec, layers[0])[0], "values": current_values, "skipped": skipped,
                    "token": _token(spec, layers)}
    raise ValueError(f"派生の派生は {pack_fork.MAX_DEPTH} 段までです")


def _token(fields: dict, layers: list) -> str:
    return hashlib.sha256(yaml.safe_dump([fields, layers], sort_keys=False, allow_unicode=True).encode()).hexdigest()


def _target(ws: Path, pid: str) -> dict:
    p = packs.packs_by_id(ws).get(pid)
    if not p or p["error"] or not (p.get("customize") or p.get("customization")):
        raise ValueError("値を変更できるパックを選んでください")
    return p


def editor(ws: Path, pid: str, *, derive: bool = False) -> dict:
    p = _target(ws, pid)
    if p.get("customization"):
        info = p["customization"]
        if not derive and not p.get("source"):
            return {**info, "id": pid, "parent": p["based_on"]["id"], "name": p["name"]}
        spec, values, token = info["fields"], info["values"], info["token"]
    else:
        spec = p["customize"]
        values, _ = _apply(spec, [])
        token = _token(spec, [])
    return {"parent": pid, "name": p["name"], "fields": spec, "values": values, "inherited": values,
            "overrides": {}, "token": token}


def _write_values(path: Path, values: dict) -> None:
    body = yaml.safe_dump(values, allow_unicode=True, sort_keys=False)
    if len(body.encode()) > MAX_BYTES:
        raise ValueError("変更した値が多すぎます")
    pack_fork._write(path, body)


def create(ws: Path, parent: str, pid: str, name: str, overrides: dict | None = None) -> Path:
    p = _target(ws, parent)
    if not packs.ID_RE.fullmatch(pid) or not name.strip() or len(name.strip()) > 80 or any(ord(c) < 32 for c in name):
        raise ValueError("パックの ID と名前を確認してください")
    folder = packs.pack_path(packs.local_root(ws), pid)
    for path in (folder, packs.shelf_root(ws) / pid, packs.APP / "packs" / pid, ws / "extensions" / pid):
        if path.exists() or path.is_symlink():
            raise ValueError(f"同じ ID の {pid} が既にあります")
    developer = developer_profile.read(ws)
    source = "official" if p["official"] else "catalog" if p.get("source_catalog") else "local"
    based = {"id": parent, "source": source, "version": p["version"], "mode": "values"}
    if source == "catalog":
        based["catalog"] = p["source_catalog"]
    manifest = {"id": pid, "name": name.strip(), "version": "0.1.0", "kind": KIND, "icon": p["icon"],
                "author": developer.get("author", ""), "author_id": developer.get("id", ""),
                "author_icon": developer.get("pack_icon", ""), "based_on": based}
    folder.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix=".values-", dir=folder.parent) as tmp:
        staged = packs.pack_path(Path(tmp), pid)
        staged.mkdir()
        (staged / "pack.yaml").write_text(yaml.safe_dump(manifest, allow_unicode=True, sort_keys=False), encoding="utf-8")
        spec = p.get("customize") or p["customization"]["fields"]
        _write_values(staged / "overrides.yaml", _values(spec, overrides or {}, strict=True)[0])
        profile(staged, manifest, ws)
        staged.rename(folder)
    return folder


def save(ws: Path, request: dict) -> str:
    pid = str(request.get("id") or "")
    changes = request.get("overrides")
    if not isinstance(changes, dict):
        raise ValueError("変更した値を指定してください")
    creating = not bool(request.get("edit"))
    parent = str(request.get("parent") or "")
    with packs.state_lock(ws):
        sheet = editor(ws, parent if creating else pid, derive=creating)
        if sheet["token"] != request.get("token"):
            raise ValueError("変更内容か元のパックが更新されました。開き直してください")
        values, _ = _values(sheet["fields"], changes, strict=True)
        if creating:
            create(ws, parent, pid, str(request.get("name") or ""), values)
        elif sheet.get("id") == pid:
            _write_values(child(packs.pack_path(packs.local_root(ws), pid), "overrides.yaml"), values)
        else:
            raise ValueError("受け取った値の派生は、もとにして新しく作ってください")
    return pid
