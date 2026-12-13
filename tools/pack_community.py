"""Workspace discussions and opt-in exchanges in a trusted shared folder.

Every writer in a shared folder is trusted. Separate immutable event files let
two participants reply offline without overwriting each other's contributions.
"""
from __future__ import annotations

import hashlib
import json
import os
from pathlib import Path
import re
import tempfile
import time
import uuid

import pack_customize
import pack_fork
import packs


KEY = re.compile("[0-9a-f]{32}")
STATES = {"new", "working", "test", "released", "done"}
KINDS = {"idea", "bug", "question", "tip"}
FLAGS = {"support", "trial", "thanks", "adopt"}
LIMIT = 24000


def _id():
    return uuid.uuid4().hex


def _text(value, length, optional=False):
    if not isinstance(value, str) or len(value) > length or (not optional and not value.strip()):
        raise ValueError("入力内容と文字数を確認してください")
    if any(ord(c) < 32 and c != "\n" or 0xD800 <= ord(c) <= 0xDFFF for c in value):
        raise ValueError("入力できない文字があります")
    return value.strip()


def _read(path, limit=LIMIT):
    if path.is_symlink() or not path.is_file():
        raise ValueError("共有のファイルを確認してください")
    with path.open("rb") as stream:
        raw = stream.read(limit + 1)
        if len(raw) > limit:
            raise ValueError("内容が長すぎます")
        data = json.loads(raw)
    if not isinstance(data, dict):
        raise ValueError("共有のファイルを確認してください")
    return data


def _put(path, obj, limit=LIMIT):
    data = json.dumps(obj, ensure_ascii=False, separators=(",", ":"))
    if len(data.encode()) > limit:
        raise ValueError("内容が長すぎます")
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False, mode="w", encoding="utf-8") as tmp:
        tmp.write(data)
    try:
        os.replace(tmp.name, path)
    finally:
        Path(tmp.name).unlink(missing_ok=True)


def _key(p):
    origin = "author:" + p["author_id"] if p.get("author_id") else p.get("source_catalog") or p.get("source") or "local"
    if p["official"]:
        origin = "official"
    return p["id"] + "-" + hashlib.sha256(origin.encode()).hexdigest()[:12]


def _config(ws, key):
    path = ws / ".bridge" / "pack-community" / (key + ".json")
    if not path.exists():
        _put(path, {"user": _id(), "name": ""})
    return path, _read(path, 2**20)


def _room(ws, key, cfg):
    if not cfg.get("path"):
        return ws / "data" / "pack-community" / key, {"id": "local", "owner": cfg["user"]}
    root = Path(cfg["path"])
    if root.is_symlink() or not root.is_dir() or root.resolve() != root:
        raise ValueError("共有フォルダに接続できません")
    meta = _read(root / "room.json")
    if (meta.get("key") != key or meta.get("id") != cfg["room"] or
            not isinstance(meta.get("owner"), str) or not KEY.fullmatch(meta["owner"])):
        raise ValueError("共有先が変わりました。選び直してください")
    return root, meta


def _connect(ws, key, cfg, req):
    base = Path(_text(req.get("path"), 2048)).expanduser()
    if not base.is_absolute() or not base.is_dir():
        raise ValueError("共有フォルダを選んでください")
    # Sync clients may expose their folder through a link; the checks below use the real path.
    base = base.resolve()
    root = base / ("DayShirube-" + key)
    if root.is_relative_to(ws.resolve()) or root.is_relative_to(packs.APP.resolve()):
        raise ValueError("ワークスペースと本体の外の共有フォルダを選んでください")
    name = _text(req.get("name"), 32)
    if req["action"] == "create":
        if root.exists():
            raise ValueError("この場所にはすでにグループがあります。参加を選んでください")
        root.mkdir()
        _put(root / "room.json", {"key": key, "id": _id(), "owner": cfg["user"]})
    if root.is_symlink() or not (root / "room.json").is_file():
        raise ValueError("このパックのグループが見つかりません")
    room_id = _read(root / "room.json").get("id")
    if not isinstance(room_id, str) or not KEY.fullmatch(room_id):
        raise ValueError("グループの情報を確認してください")
    cfg.update(path=str(root), name=name, room=room_id)
    _room(ws, key, cfg)


def _settings(p, items):
    """Validate only declared, enumerable options. No free text or executable files."""
    if not isinstance(items, list) or len(items) > 40:
        raise ValueError("共有する設定を確認してください")
    if items and (not p["official"] or p.get("sharing") != "open"):
        raise ValueError("このパックの設定は共有できません")
    seen, result = set(), []
    for item in items:
        if not isinstance(item, dict):
            raise ValueError("変更項目を確認してください")
        key, part, value = item.get("key"), item.get("part"), item.get("value")
        if not isinstance(key, str) or not isinstance(part, str) or (key, part) in seen:
            raise ValueError("変更項目を確認してください")
        field = p.get("customize", {}).get(key, {})
        ids = dict(field.get("items", []))
        valid = (field.get("type") == "choice" and part == "choice" and isinstance(value, str) and value in ids)
        if field.get("type") == "layout":
            if part == "order":
                valid = isinstance(value, list) and all(isinstance(x, str) for x in value) and sorted(value) == sorted(ids)
            elif part.startswith("hide:"):
                valid = part[5:] in ids and type(value) is bool
        if not valid:
            raise ValueError("この版で使える設定を選び直してください")
        seen.add((key, part))
        result.append({"key": key, "part": part, "value": value})
    return result


def _board(root, owner):
    topics, skipped = {}, 0
    events = []
    for file in root.glob("*.json"):
        if not KEY.fullmatch(file.stem):
            continue
        try:
            e = _read(file)
            if not isinstance(e["user"], str) or not KEY.fullmatch(e["user"]) or type(e["at"]) is not int or not 0 < e["at"] < 10**14:
                raise ValueError
            e["id"] = file.stem
            events.append(e)
        except (KeyError, ValueError, OSError, RecursionError):
            skipped += 1
    for e in sorted(events, key=lambda row: (row.get("action") != "post", row["at"], row["id"])):
        try:
            _fold(topics, e, owner)
        except (KeyError, TypeError, ValueError, AttributeError):
            skipped += 1
    for topic in topics.values():
        # Rebuild the summary from visible entries, including after withdrawals.
        for msg in topic["entries"]:
            if msg.get("removed"):
                continue
            if msg["action"] == "status":
                topic["state"] = msg["state"]
                if msg.get("release"):
                    topic.update(release=msg["release"], releaseId=msg["id"], results={})
            if msg["action"] == "result" and msg["ref"] == topic.get("releaseId"):
                topic["results"][msg["user"] + msg["device"]] = msg["outcome"]
                if topic["state"] != "done" and msg["outcome"] == "still":
                    topic["state"] = "working"
                elif topic["state"] == "working" and "still" not in topic["results"].values():
                    topic["state"] = "released"
    return sorted(topics.values(), key=lambda row: -row["updated"]), skipped


def _fold(topics, e, owner):
    action, uid = e["action"], e["user"]
    msg = {k: e[k] for k in ("id", "user", "at", "action")}
    msg.update(name=_text(e["name"], 32, True), version=_text(e["version"], 64, True))
    if action in ("post", "reply", "status", "result"):
        msg["body"] = _text(e["body"], 1400, action == "result")
        msg["changes"] = e.get("changes", [])
        if not isinstance(msg["changes"], list):
            raise ValueError
    if action == "post":
        if e["kind"] not in KINDS:
            raise ValueError
        topics[e["id"]] = dict(msg, title=_text(e["title"], 84), kind=e["kind"],
            target=_text(e["target"], 72), state="new", updated=e["at"], entries=[], flags={}, results={}, featured=False)
        return
    topic = topics[e["topic"]]
    if action in FLAGS:
        ref = e.get("ref") if action in {"thanks", "adopt"} else ""
        if action in {"thanks", "adopt"} and not any(
                m["id"] == ref and m["changes"] for m in [topic, *topic["entries"]]):
            raise ValueError
        flag = topic["flags"].setdefault(action + (ref or ""), [])
        if e["on"] and uid not in flag:
            flag.append(uid)
        if not e["on"] and uid in flag:
            flag.remove(uid)
        return
    if action in ("status", "feature") and uid != owner:
        raise ValueError
    if action == "feature":
        topic["featured"] = bool(e["on"])
        return
    if action == "status":
        state = e["state"]
        if state not in STATES:
            raise ValueError
        msg["state"] = state
        if state == "released":
            msg["release"] = _text(e["release"], 64)

    elif action == "result":
        if e["outcome"] not in ("ok", "still") or e["device"] not in ("pc", "phone"):
            raise ValueError
        msg.update(outcome=e["outcome"], device=e["device"], ref=e["ref"])
        if not KEY.fullmatch(msg["ref"]):
            raise ValueError
    elif action == "remove":
        origin = next((r for r in [topic, *topic["entries"]] if r["id"] == e["ref"]), None)
        if not origin or uid not in (origin["user"], owner):
            raise ValueError
        if origin is topic:
            del topics[topic["id"]]
        else:
            origin.update(body="", changes=[], removed=True)
        return
    elif action != "reply":
        raise ValueError
    topic["entries"].append(msg)
    topic["updated"] = max(topic["updated"], e["at"])


def _event(p, root, room, cfg, req, rows):
    uid, action = cfg["user"], req["action"]
    target = next((r for r in rows if r["id"] == req.get("topic")), None)
    if action != "post" and not target:
        raise ValueError("相談を開き直してください")
    if cfg.get("path") and not cfg["name"]:
        raise ValueError("表示名を設定してください")
    e = dict(id=_id(), action=action, user=uid, name=cfg["name"] if cfg.get("path") else "", version=p["version"],
             at=max(int(time.time()*1000), (target["updated"] + 1) if target else 0))
    if target:
        e["topic"] = target["id"]
    if action == "post":
        e.update(title=req.get("title"), kind=req.get("kind"), target=req.get("target"))
    if action in ("post", "reply", "status", "result"):
        e["body"] = req.get("body", "")
    if action in ("post", "reply"):
        e["changes"] = _settings(p, req.get("changes", []))
    if action == "status":
        e["state"] = req.get("state")
        if req.get("updated") is not None and req["updated"] != target["updated"]:
            raise ValueError("新しい投稿があります。更新してからもう一度お試しください")
        if e["state"] == "released":
            if req.get("release") != p["version"] or not p["version"]:
                raise ValueError("対応した版を確認してください")
            e["release"] = p["version"]
    if action in FLAGS or action == "feature":
        e["on"] = req.get("on") is True
    if action in {"remove", "result", "thanks", "adopt"}:
        e["ref"] = _text(req.get("ref"), 32)
    if action == "result":
        if (not target.get("releaseId") or req.get("ref") != target["releaseId"] or
                p["version"] != target["release"] or target["state"] == "done"):
            raise ValueError("対応した版を開いて確認してください")
        e.update(outcome=req.get("outcome"), device=req.get("device"))
    _fold({target["id"]: target} if target else {}, e, room["owner"])
    _put(root / (e["id"] + ".json"), e)
    return e["id"]


def _sheet(ws, p):
    if not p.get("customize") or p.get("sharing") != "open" or not p["official"]:
        return None
    fields = {k: f for k, f in p["customize"].items() if f["type"] != "text"}
    if not fields:
        return None
    parent = p.get("customized_by") or p["id"]
    if parent == p["id"]:
        raw = {"values": pack_customize._apply(p["customize"], [])[0],
               "token": pack_customize._token(p["customize"], [])}
    else:
        raw = pack_customize.editor(ws, parent, derive=True)
    return {"fields": fields, "values": {k: raw["values"][k] for k in fields},
            "token": parent + ":" + raw["token"], "enabled": p["enabled"] and not p.get("replaced_by")}


def _apply(ws, pid, req, cfg):
    with packs.state_lock(ws):
        all_packs = packs.packs_by_id(ws)
        p = all_packs[pid]
        sheet = _sheet(ws, p)
        if not sheet or not sheet["enabled"] or sheet["token"] != req.get("token") or any(
                v.get("code_fork") and v["enabled"] and v["based_on"]["id"] == pid for v in all_packs.values()):
            raise ValueError("表示設定が変わりました。開き直して確認してください")
        old = p.get("customized_by")
        state = packs._state(ws)
        enabled = set(state.get("enabled") or [])
        if req["action"] == "undo":
            undo = cfg.get("undo") or {}
            if not old or old != undo.get("id") or sheet["token"] != undo.get("token"):
                raise ValueError("設定が変わったため戻せません")
            before = undo.get("previous")
            if before:
                prev = all_packs.get(before, {})
                if prev.get("error") or prev.get("customization", {}).get("token") != undo.get("previousToken"):
                    raise ValueError("元の設定が変わったため戻せません")
                enabled.add(before)
            cfg.pop("undo", None)
        else:
            changes = _settings(p, req.get("changes"))
            overrides = {}
            for row in changes:
                key, part, value = row["key"], row["part"], row["value"]
                if part == "choice":
                    overrides[key] = value
                elif part == "order":
                    overrides.setdefault(key, {})["order"] = value
                else:
                    hidden = overrides.setdefault(key, {}).setdefault("hidden", list(sheet["values"][key]["hidden"]))
                    item = part[5:]
                    if value and item not in hidden:
                        hidden.append(item)
                    if not value and item in hidden:
                        hidden.remove(item)
            if not overrides:
                raise ValueError("変更項目を選んでください")
            created = "style-" + _id()[:12]
            parent = old or pid
            if old:
                prior = all_packs[old]["customization"]
                if old == cfg.get("undo", {}).get("id") or len(prior["ancestors"]) >= pack_fork.MAX_DEPTH:
                    # Flatten successive trials locally, retaining private text and untouched layout parts.
                    parent = pid
                    defaults = pack_customize.editor(ws, pid, derive=True)["values"]
                    values, _ = pack_customize._apply(prior["fields"], [prior["values"], overrides])
                    overrides = {key: val for key, val in values.items() if val != defaults[key]}
            pack_customize.create(ws, parent, created, _text(req["name"], 80), overrides)
            enabled.add(created)
            token = pack_customize.editor(ws, created, derive=True)["token"]
            cfg["undo"] = {"id": created, "token": created + ":" + token, "previous": old,
                           "previousToken": all_packs[old]["customization"]["token"] if old else ""}
        enabled.discard(old)
        state["enabled"] = sorted(enabled)
        packs._save_state(ws, state)


def _decorate(rows, cfg, room):
    prefs = cfg.get("prefs", {}).get(room["id"], {})
    for row in rows:
        flag = prefs.get(row["id"], {})
        active = (row["user"] == cfg["user"] or room["owner"] == cfg["user"]
                  or any(cfg["user"] in ids for ids in row["flags"].values())
                  or any(x["user"] == cfg["user"] for x in row["entries"]))
        row["muted"] = bool(flag.get("muted"))
        row["unread"] = bool(active and not row["muted"] and any(
            m["at"] > flag.get("read", 0) and m["user"] != cfg["user"] for m in [row, *row["entries"]]))


def _summary(ws):
    counts = {}
    if not (ws / ".bridge" / "pack-community").is_dir():
        return {"counts": counts}
    for p in packs.list_packs(ws, check_updates=False):
        key = _key(p)
        if p.get("error") or not (ws / ".bridge" / "pack-community" / (key + ".json")).is_file():
            continue
        try:
            _, cfg = _config(ws, key)
            root, room = _room(ws, key, cfg)
            rows, _ = _board(root, room["owner"])
            _decorate(rows, cfg, room)
            counts[p["id"]] = {"count": len(rows), "unread": sum(r["unread"] for r in rows),
                               "owner": room["owner"] == cfg["user"]}
        except (ValueError, TypeError, OSError, KeyError, RecursionError):
            continue
    return {"counts": counts}


def handle(ws: Path, req: dict):
    action = req["action"]
    if action == "summary":
        return _summary(ws)
    p = next((item for item in packs.list_packs(ws, check_updates=False)
              if item["id"] == req["id"] and not item.get("error")), None)
    if not p or p.get("error") or p.get("code_fork") or p.get("customization") or p["kind"] == "skin":
        raise ValueError("パックを確認してください")
    key = _key(p)
    where, cfg = _config(ws, key)
    created = None
    if action == "leave":
        if cfg.get("room") and req.get("room") not in (None, cfg["room"]):
            raise ValueError("共有先が変わりました。開き直してください")
        cfg.pop("room", None)
        cfg.pop("path", None)
        _put(where, cfg, 2**20)
    elif action in ("create", "join"):
        if cfg.get("path") or not (p["official"] or p.get("source_catalog") or p.get("author_id")):
            raise ValueError("共有先を確認してください")
        _connect(ws, key, cfg, req)
        _put(where, cfg, 2**20)
    root, room = _room(ws, key, cfg)
    rows, skipped = _board(root, room["owner"])
    if action not in ("load", "leave", "join", "create"):
        if req.get("room") != room["id"]:
            raise ValueError("共有先が変わりました。開き直してください")
        if action in ("apply", "undo"):
            _apply(ws, p["id"], req, cfg)
            _put(where, cfg, 2**20)
            p = packs.packs_by_id(ws)[p["id"]]
        elif action in ("read", "mute"):
            topic = next(r for r in rows if r["id"] == req["topic"])
            pref = cfg.setdefault("prefs", {}).setdefault(room["id"], {}).setdefault(topic["id"], {})
            if action == "read":
                pref["read"] = max(pref.get("read", 0), min(int(req["at"]), topic["updated"]))
            else:
                pref["muted"] = bool(req["on"])
            _put(where, cfg, 2**20)
            if action == "read":
                return {"ok": True}
        else:
            created = _event(p, root, room, cfg, req, rows)
            rows, skipped = _board(root, room["owner"])
    _decorate(rows, cfg, room)
    for row in rows:
        for msg in [row, *row["entries"]]:
            if msg["changes"]:
                try:
                    msg["changes"] = _settings(p, msg["changes"])
                except (ValueError, TypeError):
                    msg.update(changes=[], incompatible=True)
    sheet = _sheet(ws, p)
    return {"topics": rows, "user": cfg["user"], "name": cfg["name"], "owner": room["owner"],
            "path": str(root.parent) if cfg.get("path") else "", "room": room["id"], "version": p["version"],
            "sheet": sheet, "created": created, "skipped": skipped,
            "undo": bool(sheet and cfg.get("undo", {}).get("token") == sheet["token"])}
