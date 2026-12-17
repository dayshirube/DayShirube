"""この PC で作った公式パックのコード派生。作成、3者マージ、取り込む前の版への復帰。"""
from __future__ import annotations

from difflib import unified_diff
from hashlib import sha256
import json
from pathlib import Path
import sys
import tempfile
from threading import RLock
import uuid

import yaml

from contained_paths import child, linked
import pack_code_merge
import pack_fork
import packs


IGNORED = {".base", ".prev", ".git", ".DS_Store", "__pycache__"}
ACCESS = pack_code_merge.ACCESS
_SERVER_LOCK = RLock()
_SERVERS = {}


def _receipt(ws: Path, pack_id: str) -> Path:
    return packs.pack_path(child(ws, ".bridge/code-forks"), pack_id)


def trusted(ws: Path, path: Path, parent_id: str, state: dict) -> bool:
    """同期される記録と、この PC だけの控えが一致した実フォルダに限って使う。"""
    records = state.get("forks")
    record = records.get(path.name) if isinstance(records, dict) else None
    if not isinstance(record, dict) or record.get("parent") != parent_id:
        return False
    token = record.get("token")
    if not isinstance(token, str) or not token:
        return False
    if path.parent not in (packs.local_root(ws), packs.shelf_root(ws)):
        return False
    try:
        receipt = _receipt(ws, path.name)
        return (path.resolve() == ws.resolve() / path.relative_to(ws)
                and not receipt.is_symlink() and receipt.read_text(encoding="utf-8") == token)
    except (OSError, RuntimeError, ValueError):
        return False


def _files(root: Path) -> dict[str, bytes]:
    """実ファイルだけを読む。スナップショットや作業用ファイルは版に含めない。"""
    files = {}

    def visit(directory: Path):
        for path in directory.iterdir():
            if path.name in IGNORED:
                continue
            if linked(path):
                raise ValueError(f"コード派生ではシンボリックリンクを使えません: {path.relative_to(root)}")
            if path.is_dir():
                visit(path)
            elif path.is_file():
                files[path.relative_to(root).as_posix()] = path.read_bytes()
            else:
                raise ValueError(f"通常のファイルが必要です: {path.relative_to(root)}")

    if linked(root) or not root.is_dir():
        raise ValueError(f"必要なフォルダがありません: {root.name}")
    visit(root)
    return files


def _hash(files: dict[str, bytes]) -> str:
    digest = sha256()
    for name, body in sorted(files.items()):
        digest.update(name.encode("utf-8") + b"\0" + body + b"\0")
    return digest.hexdigest()


def upstream_hash(root: Path) -> str:
    return _hash(_files(root))


def server_hooks(pack: dict, core: dict) -> dict:
    """有効な派生の登録内容を読み込み、同じコードの間は再利用する。"""
    if not pack["server"]:
        return {}
    path = Path(pack["dir"]) / "server.py"
    key = (path, core["ROOT"])
    with _SERVER_LOCK:
        try:
            with packs.state_lock(core["ROOT"]):
                state = packs._state(core["ROOT"])
                if (pack["id"] not in (state.get("enabled") or [])
                        or not trusted(core["ROOT"], path.parent, pack["based_on"]["id"], state)):
                    return {}
                if linked(path):
                    raise ValueError("server.py は実ファイルで指定してください")
                body = path.read_bytes()
            digest = sha256(body).digest()
            if key in _SERVERS and _SERVERS[key][0] == digest:
                return _SERVERS[key][1]
            hooks = {}

            def register(pack_id, **entries):
                if pack_id not in (pack["id"], pack["based_on"]["id"]):
                    raise ValueError("派生元または派生の id で処理を登録してください")
                hooks.update(entries)

            scope = {**core, "__file__": str(path), "pack_register": register}
            exec(compile(body, str(path), "exec"), scope)
        except Exception as ex:
            print(f"コード派生 {pack['id']} の server.py を読めませんでした: {ex}", file=sys.stderr)
            return {}
        _SERVERS[key] = (digest, hooks)
        return hooks


def _populate(root: Path, files: dict[str, bytes]) -> None:
    root.mkdir()
    for name, body in files.items():
        path = child(root, name)
        path.parent.mkdir(parents=True, exist_ok=True)
        with path.open("xb") as stream:
            stream.write(body)


def _settings(files: dict[str, bytes]) -> dict:
    result = yaml.safe_load(files.get("pack.yaml", b""))
    if not isinstance(result, dict) or any(not isinstance(key, str) for key in result):
        raise ValueError("pack.yaml を読み込めません")
    for key in ACCESS + ("skills",):
        if key in result and (not isinstance(result[key], list) or any(not isinstance(x, str) for x in result[key])):
            raise ValueError(f"{key} は文字列の一覧で指定してください")
    return result


def _set_version(manifest: dict, parent_id: str, upstream: dict[str, bytes]) -> None:
    manifest["based_on"] = {"id": parent_id, "source": "official", "mode": "code", "data": "shared",
                           "version": str(_settings(upstream).get("version") or ""), "sha256": _hash(upstream)}


def _set_manifest(files: dict[str, bytes], manifest: dict) -> None:
    files["pack.yaml"] = yaml.safe_dump(manifest, allow_unicode=True, sort_keys=False).encode("utf-8")


def _check(root: Path, parent: str) -> str | None:
    """候補はコードを実行せず、配置・定義・Python の構文を点検する。"""
    try:
        record = packs._record(root, False, False, {p.name for p in (packs.APP / "packs").iterdir()},
                               code_parent=parent, check_updates=False)
        return packs.check_problem(record)
    except (OSError, ValueError, yaml.YAMLError) as ex:
        return str(ex)


def create(ws: Path, parent_id: str, new_id: str, name: str = "") -> Path:
    if ws.resolve() == packs.APP.resolve():
        raise ValueError("自分のワークスペースでコード派生を作ってください")
    if not packs.ID_RE.fullmatch(new_id):
        raise ValueError("id は英小文字・数字・ハイフンで指定してください")
    name = name.strip()
    if len(name) > 80 or "\n" in name or "\r" in name:
        raise ValueError("名前は1行、80文字以内で指定してください")
    with packs.state_lock(ws):
        records = packs.packs_by_id(ws)
        parent = records.get(parent_id, {})
        if not parent.get("forkable") or parent.get("error"):
            raise ValueError("コード派生を作れるのは、コードを持つ公式パックです")
        root = packs.local_root(ws)
        dest = packs.pack_path(root, new_id)
        state = packs._state(ws)
        forks = state.get("forks") or {}
        if not isinstance(forks, dict):
            raise ValueError("data/packs.yaml の forks を確認してください")
        if (new_id in records or new_id in forks or dest.exists() or dest.is_symlink()
                or packs.pack_path(packs.shelf_root(ws), new_id).exists()
                or packs.pack_path(child(ws, "extensions"), new_id).exists()):
            raise ValueError(f"id {new_id} は既に使われています")
        upstream = _files(Path(parent["dir"]))
        manifest = _settings(upstream)
        manifest.update(id=new_id, name=name or f"{parent['name']}（自分用）", version="0.1.0")
        _set_version(manifest, parent_id, upstream)
        current = upstream.copy()
        _set_manifest(current, manifest)
        root.mkdir(parents=True, exist_ok=True)
        receipt = _receipt(ws, new_id)
        if receipt.exists() or receipt.is_symlink():
            raise ValueError(f"id {new_id} の作成記録が残っています")
        token = uuid.uuid4().hex
        with tempfile.TemporaryDirectory(prefix=".fork-", dir=root) as temp:
            stage = packs.pack_path(Path(temp), new_id)
            _populate(stage, current)
            _populate(stage / ".base", upstream)
            if problem := _check(stage, parent_id):
                raise ValueError(problem)
            receipt.parent.mkdir(parents=True, exist_ok=True)
            pack_fork._write(receipt, token)
            moved = False
            try:
                stage.rename(dest)
                moved = True
                state["forks"] = {**forks, new_id: {"parent": parent_id, "token": token}}
                packs._save_state(ws, state)
            except OSError:
                if moved:
                    dest.rename(stage)
                receipt.unlink()
                raise
        return dest


def _location(ws: Path, pack_id: str, state: dict) -> tuple[Path, dict]:
    path = packs.pack_path(packs.local_root(ws), pack_id)
    meta = pack_fork.based_on(pack_fork._manifest(path))
    if not meta or meta["mode"] != "code" or not trusted(ws, path, meta["id"], state):
        raise ValueError("この PC で作ったコード派生を指定してください")
    return path, meta


def _ai_instructions(files: dict, manifest: dict) -> tuple[list, dict]:
    return manifest.get("skills") or [], {key: body for key, body in files.items()
                                           if key in ("rules.md", "harness.yaml") or key.startswith("skills/")}


def _approval_changes(own: dict, new: dict) -> tuple[dict, bool]:
    before, after = _settings(own), _settings(new)
    more = {key: sorted(set(after.get(key) or []) - set(before.get(key) or [])) for key in ACCESS}
    return more, _ai_instructions(own, before) != _ai_instructions(new, after)


def _diffs(own: dict, merged: dict, names: list[str]) -> dict[str, str]:
    patches = {}
    budget = 72_000
    for name in names:
        if Path(name).suffix.lower() not in {".js", ".css", ".py", ".html", ".md", ".yaml", ".yml", ".json", ".txt"}:
            continue
        try:
            before = own.get(name, b"").decode("utf-8").splitlines(keepends=True)
            after = merged.get(name, b"").decode("utf-8").splitlines(keepends=True)
        except UnicodeError:
            continue
        lines = unified_diff(before, after, fromfile=f"a/{name}", tofile=f"b/{name}")
        patch = "".join(lines)
        if patch:
            limit = min(12_000, budget)
            patches[name] = patch[:limit] + ("\n…" if len(patch) > limit else "")
            budget -= min(len(patch), limit)
        if not budget:
            break
    return patches


def preview_merge(base: dict, own: dict, upstream: dict, choices, expected_source: str, mark) -> tuple[dict, dict]:
    """Three-way merge without touching the folder. mark(fields) records the new upstream in the merged pack.yaml."""
    source = sha256(f"{_hash(base)}:{_hash(own)}:{_hash(upstream)}".encode()).hexdigest()
    if expected_source and expected_source != source:
        raise ValueError("確認後に内容が変わりました。もう一度差分を確認してください")
    manifest = _settings(own)
    fields, field_conflicts = pack_code_merge.merge_manifest(_settings(base), manifest, _settings(upstream))
    merged, file_conflicts = pack_code_merge.merge_files(base, own, upstream)
    pending, selected = pack_code_merge.resolve(fields, merged, file_conflicts + field_conflicts, choices)
    mark(fields)
    _set_manifest(merged, fields)
    changes = packs.file_changes(own, merged)
    pending_files = {item.key for item in pending if item.kind == "file"}
    for name in changes:
        changes[name] = [item for item in changes[name] if item not in pending_files]
    more, ai_changed = _approval_changes(own, merged)
    token = source if not selected else sha256((source + json.dumps(selected, sort_keys=True)).encode()).hexdigest()
    patches = _diffs(own, merged, changes["changed"] + changes["added"] + changes["removed"])
    overlaps = pack_code_merge.collisions(merged)
    error = ("ファイルとフォルダが同じパスになります: " + "・".join(sorted(overlaps))) if overlaps else ""
    return merged, {**changes, "conflicts": [item.label for item in pending], "diffs": patches,
                    "items": pack_code_merge.describe_conflicts(file_conflicts + field_conflicts),
                    "from": str(_settings(base).get("version") or ""), "to": str(_settings(upstream).get("version") or ""),
                    "available": _hash(base) != _hash(upstream),
                    "source_token": source, "token": token, "error": error,
                    "disable": bool(any(more.values()) or ai_changed), "access": more, "ai_changed": ai_changed}


def _swap(path: Path, stage: Path, ws: Path, state: dict | None = None) -> None:
    """検査済みのフォルダに入れ替える。書き込みに失敗すれば直前のフォルダを戻す。"""
    if path != packs.pack_path(packs.local_root(ws), path.name) or linked(stage):
        raise ValueError("派生の保存先を確認してください")
    previous = child(stage.parent, "previous")
    previous_state = None
    if state is not None:
        previous_state = packs._state(ws)
        packs._save_state(ws, state)   # 権限が増える版を置く前に停止する。
    try:
        path.rename(previous)
        try:
            stage.rename(path)
        except OSError:
            previous.rename(path)
            raise
    except OSError:
        if previous_state is not None:
            packs._save_state(ws, previous_state)
        raise


def rebase(ws: Path, pack_id: str, *, apply: bool = False, expected: str = "",
           source: str = "", choices: dict | None = None) -> dict:
    if choices is not None and (not source or (apply and not expected)):
        raise ValueError("元の更新と競合の解消案を先に確認してください")
    with packs.state_lock(ws):
        state = packs._state(ws)
        path, meta = _location(ws, pack_id, state)
        own, base = _files(path), _files(path / ".base")
        if _hash(base) != meta["sha256"]:
            raise ValueError("元の控え（.base）が作成時の内容と一致しません")
        upstream = _files(pack_fork.parent_dir(path, meta))
        return advance(ws, state, path, (base, own, upstream), lambda fields: _set_version(fields, meta["id"], upstream),
                       lambda stage: _check(stage, meta["id"]), apply=apply, expected=expected, source=source, choices=choices)


def advance(ws: Path, state: dict, path: Path, trees: tuple[dict, dict, dict], mark, check, *,
            apply: bool, expected: str, source: str, choices: dict | None) -> dict:
    """Merge (base, own, upstream) and, when applying, swap the folder in and keep the previous version in .prev."""
    base, own, upstream = trees
    merged, change = preview_merge(base, own, upstream, choices, source, mark)
    if expected and change["token"] != expected:
        raise ValueError("確認後に内容が変わりました。もう一度差分を確認してください")
    change["applied"] = False
    if not change["available"] or change["conflicts"] or change["error"]:
        return change
    with tempfile.TemporaryDirectory(prefix=".rebase-", dir=path.parent) as tmp:
        stage = Path(tmp) / path.name
        _populate(stage, merged)
        change["error"] = check(stage) or ""
        if change["error"] or not apply:
            return change
        _populate(stage / ".base", upstream)
        keep_previous(stage, own, base)
        if change["disable"]:
            state["enabled"] = sorted(set(state.get("enabled") or []) - {path.name})
        _swap(path, stage, ws, state if change["disable"] else None)
        change["applied"] = True
    packs._redeploy(ws)
    return change


def keep_previous(stage: Path, own: dict, base: dict | None) -> None:
    _populate(stage / ".prev", own)
    if base is not None:
        _populate(stage / ".prev" / ".base", base)


def undo(ws: Path, pack_id: str) -> None:
    with packs.state_lock(ws):
        state = packs._state(ws)
        path, meta = _location(ws, pack_id, state)
        previous = path / ".prev"
        if not previous.is_dir():
            raise ValueError("取り込む前の版がありません")
        prior, base = _files(previous), _files(previous / ".base")
        marker = pack_fork.based_on(_settings(prior))
        if not marker or marker["mode"] != "code" or marker["id"] != meta["id"] or marker["sha256"] != _hash(base):
            raise ValueError("取り込む前の版の控えが一致しません")
        restore_previous(ws, state, path, prior, base, lambda stage: _check(stage, meta["id"]))


def restore_previous(ws: Path, state: dict, path: Path, prior: dict, base: dict | None, check) -> None:
    """Swap .prev back in. The version being left is kept too, so the switch can be reversed."""
    with tempfile.TemporaryDirectory(prefix=".undo-", dir=path.parent) as tmp:
        stage = Path(tmp) / path.name
        _populate(stage, prior)
        if base is not None:
            _populate(stage / ".base", base)
        if problem := check(stage):
            raise ValueError(problem)
        own = _files(path)
        keep_previous(stage, own, _files(path / ".base") if (path / ".base").is_dir() else None)
        more, ai_changed = _approval_changes(own, prior)
        disable = any(more.values()) or ai_changed
        if disable:
            state["enabled"] = sorted(set(state.get("enabled") or []) - {path.name})
        _swap(path, stage, ws, state if disable else None)
    packs._redeploy(ws)


def describe(change: dict) -> list[str]:
    if not change["available"]:
        return ["元の更新はありません"]
    lines = [f"元の版: {change['from']} → {change['to']}"]
    for key, label in (("added", "追加"), ("removed", "削除"), ("changed", "変更"), ("conflicts", "競合")):
        lines += [f"  {label}: {name}" for name in change[key]]
    if change["conflicts"]:
        lines.append("競合があるため、派生のファイルは変更していません")
    if change["error"]:
        lines.append(f"点検: {change['error']}")
    if change["disable"]:
        lines.append("権限・通信先・AIへの指示に変更があります。取り込み後は停止し、確認してから入れ直します")
    if change["available"] and not change["applied"]:
        lines.extend(change["diffs"].values())
    if change["applied"]:
        lines.append("元の更新を取り込みました")
    return lines
