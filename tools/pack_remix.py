"""Remixes: an independent, shareable copy of a pack whose screens run inside the frame.

A code fork (pack_code_fork.py) runs with the app's own permissions, shares the original's records and never leaves this PC.
A remix stays inside the frame like the pack it came from, so it can be published. It has its own id, records, screens and
skills, remembers who made the original (pack.yaml based_on, mode: remix) and can still merge the original's updates.

adopt() rewrites the places where a pack names itself, the same way for every version, so later merges only show real changes.
docs/packs.md "改造して自分の版を作る"
"""
from __future__ import annotations

from datetime import date
import json
from pathlib import Path
import re
import shutil
import tempfile
import uuid

import yaml

from contained_paths import check_tree, child, linked
import developer_profile
import pack_code_fork
import pack_fork
import pack_lineage
import packs

BLOCKED = {"bookkeeping"}                       # its records are sealed under a fixed id (tools/journal_store.py)
RECORD_ROOTS = ("pack-store", "pack-reports")   # data/<root>/<pack id>.json and data/<root>/<pack id>/
TEXT = {".md", ".js", ".mjs", ".html", ".css", ".json", ".yaml", ".yml", ".txt", ".svg"}
# The author's own facts: the original's values never flow into a remix
PERSONAL = ("author", "author_id", "author_icon", "sharing", "listed", "source", "source_ref", "source_sha256", "source_catalog", "based_on")
MAX_ID = 36


def _rename(name: str, old: str, new: str) -> str:
    """A screen or skill name that belongs to the new id, so both packs can be on at once."""
    if name == old:
        return new
    return (new + name[len(old):] if name.startswith(old + "-") else f"{new}-{name}")[:40].rstrip("-")


def adopt(files: dict[str, bytes], old: str, new: str) -> dict[str, bytes]:
    fields = pack_code_fork._settings(files)
    for key in PERSONAL:
        fields.pop(key, None)
    routes, screens = {}, []
    for screen in fields.get("screens") or []:
        if isinstance(screen, dict) and isinstance(screen.get("route"), str):
            routes[screen["route"]] = _rename(screen["route"], old, new)
            screen = {**screen, "route": routes[screen["route"]]}
        screens.append(screen)
    if screens:
        fields["screens"] = screens
    skills = {Path(name).parts[1]: "" for name in files if name.startswith("skills/") and len(Path(name).parts) > 2}
    skills = {name: _rename(name, old, new) for name in skills}
    if len(set(routes.values())) != len(routes) or len(set(skills.values())) != len(skills):
        raise ValueError("画面かスキルの名前が長すぎるため、改造版の名前を決められません")

    rules = [(re.compile(rf"(\b(?:{'|'.join(RECORD_ROOTS)})/){re.escape(old)}(?![a-z0-9])"), rf"\g<1>{new}"),
             (re.compile(rf"(\bpacks/){re.escape(old)}(?![a-z0-9-])"), rf"\g<1>{new}")]
    rules.append((re.compile(rf"(`){re.escape(old)}(?=\.(?:json|file)`)"), rf"\g<1>{new}"))
    for a, b in skills.items():
        rules += [(re.compile(rf"(\bskills/){re.escape(a)}(?![a-z0-9_-])"), rf"\g<1>{b}"),
                  (re.compile(rf"(?<![\w-]){re.escape(a)}(?=`? ?スキル|`? skill\b)"), b)]
    for a, b in routes.items():
        rules += [(re.compile(rf"(\broute[\"']?\s*[:=]\s*[\"']){re.escape(a)}(?=[\"'])"), rf"\g<1>{b}"),
                  (re.compile(rf"(#/){re.escape(a)}(?![a-z0-9_-])"), rf"\g<1>{b}")]

    out = {}
    for name, body in files.items():
        if name in ("pack.yaml", "CHANGELOG.md"):
            continue
        parts = Path(name).parts
        if len(parts) > 2 and parts[0] == "skills":
            name = "/".join(("skills", skills[parts[1]], *parts[2:]))
        if Path(name).suffix.lower() in TEXT:
            try:
                text = body.decode("utf-8")
            except UnicodeDecodeError:
                text = None
            if text is not None:
                for pattern, value in rules:
                    text = pattern.sub(value, text)
                if len(parts) == 3 and parts[2] == "SKILL.md" and parts[0] == "skills":
                    text = re.sub(rf"\A(---\n(?:.*\n)*?name:[ \t]*[\"']?){re.escape(parts[1])}(?=[\"']?[ \t]*\n)",
                                  rf"\g<1>{skills[parts[1]]}", text, count=1)
                body = text.encode("utf-8")
        out[name] = body
    pack_code_fork._set_manifest(out, fields)
    return out


# ---------- the original ----------

def _local_parent(ws: Path, b: dict) -> Path | None:
    """The original when it is installed here and really is the one named by based_on."""
    try:
        d = packs.pack_path(packs.APP / "packs" if b["source"] == "official" else packs.local_root(ws), b["id"])
        if not child(d, "pack.yaml").is_file():
            return None
        origin = str(pack_fork._manifest(d).get("source_catalog") or "")
    except (OSError, ValueError, yaml.YAMLError):
        return None
    return d if b["source"] == "official" or origin == b.get("catalog", "") else None


def parent_info(pack_dir: Path, b: dict, ws: Path | None, check_updates: bool = True) -> dict:
    """What the screens show about the original. A missing original is fine: a remix stands on its own."""
    info = {key: b.get(key, "") for key in ("id", "source", "mode", "version", "author", "author_id", "sharing")}
    info.update(name=b.get("name") or b["id"], current=b["version"], updated=False,
                mergeable=(Path(pack_dir) / ".base" / "pack.yaml").is_file())
    if b.get("catalog"):
        info["catalog"] = b["catalog"]
    parent = _local_parent(ws, b) if ws is not None else None
    if parent:
        m = pack_fork._manifest(parent)
        official = b["source"] == "official" or pack_lineage.official_catalog(m)
        base = parent / ".base"
        version = str((pack_fork._manifest(base) if (base / "pack.yaml").is_file() else m).get("version") or "")
        info.update(name=str(m.get("name") or info["name"]), sharing=pack_lineage.sharing(m, official), current=version,
                    updated=bool(check_updates and info["mergeable"] and version and version != b["version"]))
    return info


def _upstream(ws: Path, b: dict) -> dict[str, bytes]:
    """The newest original: the catalog's version, or the one installed here when the catalog cannot be reached."""
    import pack_catalog
    parent = _local_parent(ws, b)
    if b["source"] != "catalog":
        if not parent:
            raise ValueError(f"元のパック「{b.get('name') or b['id']}」が手元にありません")
        return pack_code_fork._files(parent)
    installed = pack_catalog.pristine(parent) if parent else None
    try:
        item = pack_catalog._entry(pack_catalog.listing(ws), b["id"], b["catalog"])
        if installed and str(pack_code_fork._settings(installed).get("version") or "") == item["version"]:
            return installed
        pack_catalog._check_entry(item)
        with packs.Fetched(item["source"], item["ref"], item["sha256"]) as fx, tempfile.TemporaryDirectory() as tmp:
            fx.copy_to(Path(tmp) / fx.id, catalog=b["catalog"])
            return pack_code_fork._files(Path(tmp) / fx.id)
    except (OSError, ValueError):
        if installed:
            return installed
        raise


# ---------- make one ----------

def _free_id(ws: Path, parent_id: str, records: dict) -> str:
    mine = developer_profile.read(ws).get("id") or "my"
    stem = f"{mine}-{parent_id}"[:MAX_ID - 3].rstrip("-")
    for n in range(1, 100):
        candidate = stem if n == 1 else f"{stem}-{n}"
        if candidate not in records and not _used(ws, candidate):
            return candidate
    raise ValueError("改造版の ID を決められません")


def _used(ws: Path, pack_id: str) -> bool:
    places = [packs.local_root(ws), packs.shelf_root(ws), child(ws, "extensions"), packs.APP / "packs"]
    places += [child(ws, f"data/{root}") for root in RECORD_ROOTS]
    return any(p.exists() or p.is_symlink() for place in places for p in (place / pack_id, place / f"{pack_id}.json"))


def _copy_records(ws: Path, old: str, new: str) -> bool:
    copied = False
    store, reports = (child(ws, f"data/{root}") for root in RECORD_ROOTS)
    file, folder = store / f"{old}.json", store / old
    if file.is_file() and not linked(file):
        shutil.copyfile(file, store / f"{new}.json")
        copied = True
    if folder.is_dir():
        check_tree(folder)
        shutil.copytree(folder, store / new)
        copied = True
    report = reports / f"{old}.json"
    if report.is_file() and not linked(report):   # keyed by screen name
        try:
            index = json.loads(report.read_text(encoding="utf-8"))
        except ValueError:
            index = None
        if isinstance(index, dict):
            index = {_rename(key, old, new) if key.startswith(old) else key: value for key, value in index.items()}
            pack_fork._write(reports / f"{new}.json", json.dumps(index, ensure_ascii=False, indent=1) + "\n")
    return copied


def _mark(b: dict, upstream: dict[str, bytes]) -> dict:
    return {**b, "version": str(pack_code_fork._settings(upstream).get("version") or ""), "sha256": pack_code_fork._hash(upstream)}


def _check(ws: Path, stage: Path) -> str | None:
    return packs.check_problem(packs.list_packs_in(stage, ws))


def create(ws: Path, parent_id: str, name: str = "", new_id: str = "", *, records: bool = True) -> dict:
    """Copy the pack as it is here (your own edits included), with its records, and switch over to the copy."""
    import pack_catalog
    if ws.resolve() == packs.APP.resolve():
        raise ValueError("自分のワークスペースで改造版を作ってください")
    name = name.strip()
    if len(name) > 80 or "\n" in name or "\r" in name:
        raise ValueError("名前は1行、80文字以内で指定してください")
    with packs.state_lock(ws):
        known = packs.packs_by_id(ws)
        parent = known.get(parent_id)
        if not parent:
            raise ValueError(f"パック {parent_id} はありません")
        if not parent.get("remixable") or parent.get("error") or parent.get("revoked"):
            raise ValueError("改造版を作れるのは、枠の中で動く画面を持つ、使えるパックです")
        if new_id:
            if not packs.ID_RE.fullmatch(new_id) or len(new_id) > MAX_ID:
                raise ValueError(f"id は英小文字・数字・ハイフンで、{MAX_ID}文字までにしてください")
            if new_id in known or _used(ws, new_id):
                raise ValueError(f"id {new_id} は既に使われています")
        new_id = new_id or _free_id(ws, parent_id, known)
        source = Path(parent["dir"])
        files = pack_code_fork._files(source)
        files.pop("server.py", None)   # never runs outside the built-in packs, and the catalog refuses Python
        original = (None if parent["official"] else pack_catalog.pristine(source)) or files
        original.pop("server.py", None)
        own, base = adopt(files, parent_id, new_id), adopt(original, parent_id, new_id)
        profile = developer_profile.read(ws)
        origin = "official" if parent["official"] else "catalog" if parent["source_catalog"] else "local"
        based = _mark({"id": parent_id, "source": origin, "mode": "remix",
                       **({"catalog": parent["source_catalog"]} if origin == "catalog" else {}),
                       "name": parent["name"], "author": parent["author"], "author_id": parent["author_id"],
                       "sharing": parent["sharing"]}, base)
        fields = pack_code_fork._settings(own)
        fields = {"id": new_id, "name": name or f"{parent['name']}（改造版）", **{k: v for k, v in fields.items() if k not in ("id", "name")},
                  "version": "0.1.0", "author": profile.get("author", ""), "author_id": profile.get("id", ""),
                  "author_icon": profile.get("pack_icon", ""), "based_on": based}
        screens = fields.get("screens") or []
        if len(screens) == 1 and screens[0].get("title") == parent["name"]:   # the sidebar shows the new name too
            fields["screens"] = [{**screens[0], "title": fields["name"]}]
        pack_code_fork._set_manifest(own, fields)
        by = f"（{parent['author']}）" if parent["author"] else ""
        own["CHANGELOG.md"] = (f"# 変更履歴\n\n## 0.1.0 — {date.today().isoformat()}\n"
                               f"- 「{parent['name']}」{by} v{based['version'] or '?'} をもとに作成\n").encode("utf-8")
        root = packs.local_root(ws)
        root.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(prefix=".remix-", dir=root) as tmp:
            stage = packs.pack_path(Path(tmp), new_id)
            pack_code_fork._populate(stage, own)
            pack_code_fork._populate(stage / ".base", base)
            if problem := _check(ws, stage):
                raise ValueError(problem)
            copied = _copy_records(ws, parent_id, new_id) if records else False
            stage.rename(packs.pack_path(root, new_id))
        state = packs._state(ws)   # the first-use guide was already done (or skipped) with the original
        welcome = state.setdefault("welcome", {})
        welcome[new_id] = {"installation": uuid.uuid4().hex, "ready": True}
        packs._save_state(ws, state)
    switched = bool(parent["enabled"])
    if switched:   # same files and permissions the user already approved
        packs.set_enabled(ws, new_id, True, confirm=True)
        packs.set_enabled(ws, parent_id, False)
    return {"id": new_id, "name": fields["name"], "parent": parent["name"], "enabled": switched, "records": copied,
            "publishable": parent["sharing"] == "open"}


def describe_created(result: dict) -> str:
    lines = [f"改造版「{result['name']}」を作りました: packs/{result['id']}"]
    if result["records"]:
        lines.append("  記録を写しました（元の記録はそのまま）")
    lines.append(f"  「{result['parent']}」から切り替えました" if result["enabled"]
                 else f"  入れるときは tasks.py pack on {result['id']} --yes")
    if not result["publishable"]:
        lines.append("  元の作者の希望で、公開やファイル渡しはできません（自分用）")
    return "\n".join(lines)


# ---------- the original's updates ----------

def _location(ws: Path, pack_id: str) -> tuple[Path, dict]:
    path = packs.pack_path(packs.local_root(ws), pack_id)
    b = pack_fork.based_on(pack_fork._manifest(path))
    if not b or b["mode"] != "remix" or not (path / ".base" / "pack.yaml").is_file():
        raise ValueError("この改造版には、元の更新と比べるための控えがありません")
    return path, b


def rebase(ws: Path, pack_id: str, *, apply: bool = False, expected: str = "", source: str = "",
           choices: dict | None = None) -> dict:
    with packs.state_lock(ws):
        path, b = _location(ws, pack_id)
        own, base = pack_code_fork._files(path), pack_code_fork._files(path / ".base")
        raw = _upstream(ws, b)
        raw.pop("server.py", None)
        upstream = adopt(raw, b["id"], pack_id)
        info = parent_info(path, b, ws)

        def mark(fields):
            fields["based_on"] = _mark({**b, "name": info["name"], "sharing": info["sharing"]}, upstream)
        return pack_code_fork.advance(ws, packs._state(ws), path, (base, own, upstream), mark, lambda stage: _check(ws, stage),
                                      apply=apply, expected=expected, source=source, choices=choices)


def _mode(ws: Path, pack_id: str) -> str:
    """Which kind of update this pack takes: code (fork), remix, or received (from a catalog or GitHub)."""
    m = packs._local_manifest(ws, pack_id)
    if m.get("source"):
        return "received"
    b = pack_fork.based_on(m)
    return b["mode"] if b else ""


def merge_any(ws: Path, pack_id: str, *, apply: bool = False, expected: str = "", source: str = "",
              choices: dict | None = None) -> dict:
    """One entry for the review dialog and the CLI."""
    if choices is not None and (not source or (apply and not expected)):
        raise ValueError("元の更新と競合の解消案を先に確認してください")
    options = {"apply": apply, "expected": expected, "source": source, "choices": choices}
    mode = _mode(ws, pack_id)
    if mode == "received":
        import pack_catalog
        return pack_catalog.merge_update(ws, pack_id, **options)
    return (rebase if mode == "remix" else pack_code_fork.rebase)(ws, pack_id, **options)


def undo_any(ws: Path, pack_id: str) -> None:
    if _mode(ws, pack_id) not in ("received", "remix"):
        return pack_code_fork.undo(ws, pack_id)
    with packs.state_lock(ws):
        path = packs.pack_path(packs.local_root(ws), pack_id)
        previous = path / ".prev"
        if not (previous / "pack.yaml").is_file():
            raise ValueError("取り込む前の版がありません")
        base = pack_code_fork._files(previous / ".base") if (previous / ".base").is_dir() else None
        pack_code_fork.restore_previous(ws, packs._state(ws), path, pack_code_fork._files(previous), base,
                                        lambda stage: _check(ws, stage))


# ---------- sharing ----------

def sign(ws: Path, pack_id: str) -> bool:
    """Fill in the author of a remix made here before the developer ID was chosen.

    Called when the pack is about to be proposed or handed over, not when the profile is saved: the ID field saves on
    every change, and a mistyped one must not stay in the pack. Only a remix made here has .base, so a pack received
    without an author never gets this user's name."""
    folder = packs.pack_path(packs.local_root(ws), pack_id)
    file = child(folder, "pack.yaml")
    m = (yaml.safe_load(file.read_text(encoding="utf-8")) or {}) if file.is_file() else {}
    based = pack_fork.based_on(m)
    if not based or based["mode"] != "remix" or m.get("source") or m.get("author_id") or not (folder / ".base" / "pack.yaml").is_file():
        return False
    profile = developer_profile.read(ws)
    if not profile.get("id"):
        return False
    m["author_id"] = profile["id"]
    m["author"] = m.get("author") or profile.get("author") or ""
    m["author_icon"] = m.get("author_icon") or profile.get("pack_icon") or ""
    pack_fork._write(file, yaml.safe_dump(m, allow_unicode=True, sort_keys=False, width=1000))
    return True


def check_share(ws: Path, pack_dir: Path, manifest: dict) -> None:
    """The original's author decides whether a remix may leave this workspace."""
    b = pack_fork.based_on(manifest)
    if b and b["mode"] == "remix" and not _same_author(b, manifest):
        info = parent_info(pack_dir, b, ws)
        pack_lineage.check_publish({"sharing": info["sharing"]}, False, info["name"])


def _same_author(b: dict, manifest: dict) -> bool:
    return bool(b.get("author_id")) and b["author_id"] == manifest.get("author_id")


def publish_fields(ws: Path, pack_dir: Path, fields: dict) -> dict:
    """pack.yaml for the candidate: the credit stays, this PC's bookkeeping does not."""
    check_share(ws, pack_dir, fields)
    b = pack_fork.based_on(fields)
    if b["source"] == "local":
        if not _same_author(b, fields):
            raise ValueError("元のパックが公開の置き場に無いため、改造版を置き場に出せません（ファイルで渡すことはできます）")
        return {k: v for k, v in fields.items() if k != "based_on"}   # made from your own unpublished pack
    keep = ("id", "source", "catalog", "version", "mode", "name", "author", "author_id")
    return {**fields, "based_on": {k: b[k] for k in keep if b.get(k)}}
