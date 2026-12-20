"""Tamper-evident log of posted journal rows, month closings and opening balances.

Every audited save appends the digests it changed to a hash chain. A row edited or
removed outside that path no longer matches the chain. This detects changes; it cannot
prevent someone with the same OS account from rewriting both the books and this log.

The bookkeeping pack ships a byte-identical copy next to ledger.py: the server never
imports code from a workspace pack. Change both files together.
"""
from datetime import datetime, timezone
import getpass
import hashlib
import json
import os
from pathlib import Path
import tempfile

LOG = "data/pack-store/bookkeeping/group-seal/log.json"
FIELDS = ("date", "dr", "cr", "amount", "status")


def digest(value):
    text = json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(text.encode("utf-8", "surrogatepass")).hexdigest()


def load(path, overlay):
    if path in overlay:
        return overlay[path] or {}
    return json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}


def state(ws, overlay=None):
    """Digest of everything that may only change through an audited save."""
    overlay, items = overlay or {}, {}
    base = Path(ws) / "data/pack-store"
    journal = base / "bookkeeping/group-journal"
    for path in sorted(set(journal.glob("*.json")) | {p for p in overlay if p.parent == journal}):
        book = load(path, overlay)
        for row in book.get("entries") or []:
            if row.get("status") == "pending":
                continue
            name, copy = f"entry:{path.stem}:{row.get('id')}", 1
            while name in items:
                copy += 1
                name = f"entry:{path.stem}:{row.get('id')}#{copy}"
            items[name] = {"h": digest(row), "v": {k: row.get(k) for k in FIELDS}}
        if book.get("period_history"):
            events = book["period_history"]
            items[f"period:{path.stem}"] = {"h": digest(events), "v": {"events": len(events)}}
    settings = load(base / "bookkeeping.json", overlay)
    opening, history = settings.get("opening") or {}, settings.get("opening_history") or []
    for year in sorted(set(opening) | {str(e.get("year")) for e in history}):
        events = [e for e in history if str(e.get("year")) == year]
        if opening.get(year) or events:
            items[f"opening:{year}"] = {"h": digest([opening.get(year) or {}, events]), "v": opening.get(year) or {}}
    return items


def read_log(ws):
    """Return (records, sealed items, intact). A missing log has no records."""
    path = Path(ws) / LOG
    if not path.exists():
        return [], {}, True
    records, sealed, prev = [], {}, ""
    try:
        records = json.loads(path.read_text(encoding="utf-8"))["records"]
        for seq, record in enumerate(records, 1):
            body = {k: v for k, v in record.items() if k != "hash"}
            if record["seq"] != seq or record["prev"] != prev or record["hash"] != digest(body):
                return records, sealed, False
            for name in record["drop"]:
                sealed.pop(name, None)
            sealed.update(record["set"])
            prev = record["hash"]
        return records, sealed, bool(records)
    except (ValueError, KeyError, TypeError, AttributeError):
        return [], {}, False


def compare(sealed, items):
    issues = []
    for name in sorted(sealed.keys() | items.keys()):
        old, new = sealed.get(name), items.get(name)
        if (old or {}).get("h") != (new or {}).get("h"):
            kind = "missing" if new is None else "added" if old is None else "changed"
            issues.append({"item": name, "kind": kind, "before": (old or {}).get("v"), "after": (new or {}).get("v")})
    return issues


def status(ws):
    items = state(ws)
    records, sealed, intact = read_log(ws)
    if not intact:
        result, issues = "broken", []
    elif not records:
        result, issues = "unstarted" if items else "empty", []
    else:
        issues = compare(sealed, items)
        result = "mismatch" if issues else "ok"
    return {"state": result, "items": len(items), "issues": issues,
            "since": records[0].get("at") if records else None,
            "last": records[-1].get("at") if records else None,
            # Ties a review to exactly what was on screen.
            "token": digest([records[-1].get("hash") if records else "", intact, {k: v["h"] for k, v in items.items()}]),
            "events": [{k: r.get(k) for k in ("at", "actor", "action", "reason", "issues")}
                       for r in records if r.get("action") != "save"]}


MESSAGES = {
    "unstarted": "確定した仕訳の点検をまだ始めていません。会計帳簿の「決算・消費税」→「帳簿の点検」で始めてください",
    "mismatch": "確定した仕訳か期首残高が、画面の操作を通さずに変わっています。会計帳簿の「決算・消費税」→「帳簿の点検」で確かめてください",
    "broken": "帳簿の点検の記録が壊れています。会計帳簿の「決算・消費税」→「帳簿の点検」で確かめてください",
}


def put(path, text):
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile("wb", dir=path.parent, delete=False, suffix=".tmp") as stream:
        tmp = Path(stream.name)
        try:
            stream.write(text if isinstance(text, bytes) else text.encode("utf-8"))
            stream.flush()
            os.fsync(stream.fileno())
            stream.close()
            tmp.replace(path)
        finally:
            tmp.unlink(missing_ok=True)


def append(ws, records, sealed, items, action, **extra):
    changed = {k: v for k, v in items.items() if (sealed.get(k) or {}).get("h") != v["h"]}
    record = {"seq": len(records) + 1, "at": datetime.now(timezone.utc).isoformat(), "actor": getpass.getuser(),
              "action": action, **extra, "set": changed, "drop": sorted(sealed.keys() - items.keys()),
              "prev": records[-1]["hash"] if records else ""}
    record["hash"] = digest(record)
    path = Path(ws) / LOG
    if path.is_symlink() or path.parent.is_symlink():
        raise PermissionError("保存先を確認してください")
    put(path, json.dumps({"v": 1, "records": [*records, record]}, ensure_ascii=False, indent=1) + "\n")


def protect(ws, path, value, write):
    """Run write() for an already validated change of one store file, and extend the chain with it."""
    before, after = state(ws), state(ws, {path: value})
    if before == after:
        return write()
    records, sealed, intact = read_log(ws)
    if before or records or not intact:
        found = status(ws)["state"]
        if found != "ok":
            raise PermissionError(MESSAGES[found])
    previous = path.read_bytes() if path.exists() else None
    result = write()
    try:
        append(ws, records, sealed, after, "save")
    except BaseException:
        if previous is None:
            path.unlink(missing_ok=True)
        else:
            put(path, previous)
        raise
    return result


def accept(ws, token, reason):
    """Start the log, or record that the owner reviewed a difference. Earlier records stay."""
    now = status(ws)
    if token != now["token"]:
        raise PermissionError("帳簿が変わりました。開き直して確かめてください")
    if now["state"] not in MESSAGES:
        raise PermissionError("確かめる食い違いはありません")
    reason = str(reason or "").strip()
    if now["state"] != "unstarted" and not reason:
        raise PermissionError("理由を記入してください")
    records, sealed, intact = read_log(ws)
    if intact:
        append(ws, records, sealed, state(ws), "accept" if records else "start", reason=reason, issues=now["issues"])
    else:
        path = Path(ws) / LOG
        # Keep the unreadable log beside the new one, and name it in the first record.
        kept = path.with_name("broken-" + datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%S%f") + ".json")
        old = path.read_bytes()
        put(kept, json.dumps({"v": 1, "sha256": hashlib.sha256(old).hexdigest(),
                              "text": old.decode("utf-8", "replace")}, ensure_ascii=False) + "\n")
        append(ws, [], {}, state(ws), "restart", reason=reason, issues=[], kept=kept.name)
    return status(ws)
