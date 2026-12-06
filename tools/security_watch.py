"""登録された公開部品の固定版をOSVで定期照会する。結果と利用者の判断は別レコードに保存する。"""
from __future__ import annotations

import datetime as dt
import json
import re
import sys
import time
import urllib.request

import packs

PACK = "security-watch"
GROUP = "osv-watch"
ORIGIN = "https://api.osv.dev"
ECOSYSTEMS = {"npm", "PyPI", "Go", "Maven", "crates.io", "NuGet", "RubyGems", "Packagist"}


def _stamp(value):
    return value.astimezone(dt.timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def _watches(ws):
    if not (ws / "data" / "pack-store" / f"{PACK}.json").is_file():
        return {}
    pack = next((p for p in packs.enabled_packs(ws) if p["id"] == PACK), {})
    if not {"network", "records", "osv-watch"}.issubset(pack.get("permissions", [])) or ORIGIN not in pack.get("network", []):
        return {}
    state = packs.store(ws, PACK)
    if not isinstance(state, dict) or state.get("schema") != 1:
        return {}
    assets = {a["id"] for a in state.get("assets", []) if isinstance(a, dict) and isinstance(a.get("id"), str)}
    jobs = {}
    for w in state.get("watches") or []:
        if not isinstance(w, dict) or w.get("enabled") is not True or not isinstance(w.get("assetId"), str) or w["assetId"] not in assets:
            continue
        wid, eco, name, version = (w.get(k) for k in ("id", "eco", "name", "version"))
        if not all(isinstance(v, str) for v in (wid, eco, name, version)) or not packs.NAME_RE.fullmatch(wid):
            continue
        if eco not in ECOSYSTEMS or w.get("hours") not in (24, 168) or "//" in name:
            continue
        if not re.fullmatch(r"[a-z0-9@][a-z0-9./_@:+-]{0,179}", name, re.I | re.ASCII):
            continue
        if not re.fullmatch(r"v?\d[0-9a-z.!+_:-]{0,79}", version, re.I | re.ASCII) or re.search(r"(?:^|\.)x(?:\.|$)", version, re.I):
            continue
        jobs[wid] = w
        if len(jobs) >= 24:
            break
    return jobs


class _FixedOrigin(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def _fetch_page(request):
    req = urllib.request.Request(ORIGIN + "/v1/query", data=json.dumps(request).encode(),
                                 headers={"Content-Type": "application/json", "User-Agent": "DayShirube security-watch"})
    with urllib.request.build_opener(_FixedOrigin()).open(req, timeout=15) as response:
        data = response.read(6 * 1024 * 1024 + 1)
    if len(data) > 6 * 1024 * 1024:
        raise ValueError("OSVの応答がサイズ上限を超えました")
    return json.loads(data)


def _short_list(items, limit, size):
    return [x[:size] for x in items if isinstance(x, str)][:limit] if isinstance(items, list) else []


def _compact(row, eco, name):
    """説明・評価に使う公開メタデータだけを取る。詳細本文やコード例は保存しない。"""
    def metrics(obj):
        return [{"type": x.get("type"), "score": x["score"][:360]} for x in obj.get("severity") or []
                if isinstance(x, dict) and isinstance(x.get("score"), str)][:6]

    def canonical(value):
        return re.sub(r"[-_.]+", "-", value.lower()) if eco == "PyPI" else value

    db = row.get("database_specific") or {}
    item = {"id": row["id"], "summary": str(row.get("summary") or "")[:180],
            "aliases": _short_list(row.get("aliases"), 12, 85), "modified": row.get("modified"), "published": row.get("published"),
            "database_specific": {"severity": str(db.get("severity") or "")[:40], "cwe_ids": _short_list(db.get("cwe_ids"), 8, 16)},
            "severity": metrics(row), "references": [], "affected": []}
    for ref in row.get("references") or []:
        if ref.get("type") == "ADVISORY" and isinstance(ref.get("url"), str) and ref["url"].startswith("https://"):
            item["references"].append({"type": "ADVISORY", "url": ref["url"][:650]})
            break
    for affected in row.get("affected") or []:
        pkg = affected.get("package") or {}
        if pkg.get("ecosystem") != eco or canonical(str(pkg.get("name", ""))) != canonical(name):
            continue
        fixed = [e["fixed"] for r in affected.get("ranges") or [] if r.get("type") in ("SEMVER", "ECOSYSTEM")
                 for e in r.get("events") or [] if isinstance(e.get("fixed"), str)]
        scope_db = affected.get("database_specific") or {}
        item["affected"].append({"package": {"ecosystem": eco, "name": name}, "severity": metrics(affected),
                                 "database_specific": {"cwe_ids": _short_list(scope_db.get("cwe_ids"), 8, 16),
                                                       "severity": str(scope_db.get("severity") or "")[:40]},
                                 "ranges": [{"type": "ECOSYSTEM", "events": [{"fixed": v} for v in _short_list(fixed, 8, 80)]}] if fixed else []})
    return item


def query(watch, fetch_page=_fetch_page):
    request = {"package": {"ecosystem": watch["eco"], "name": watch["name"]}, "version": watch["version"]}
    rows, tokens = {}, set()
    try:
        for _ in range(12):
            page = fetch_page(request)
            if not isinstance(page, dict) or page.get("error") or not isinstance(page.get("vulns", []), list):
                raise ValueError("OSVの応答形式を確認できません")
            for row in page.get("vulns", []):
                if not isinstance(row, dict) or not isinstance(row.get("id"), str) or not row["id"]:
                    raise ValueError("告知の番号を確認できません")
                if not row.get("withdrawn"):
                    rows[row["id"]] = _compact(row, watch["eco"], watch["name"])
            token = page.get("next_page_token", "")
            if not isinstance(token, str):
                raise ValueError("OSVの次のページを判別できません")
            if not token:
                return rows, []
            if token in tokens:
                break
            tokens.add(token)
            request["page_token"] = token
    except (OSError, ValueError, TypeError, AttributeError) as exc:
        return rows, ["OSVの照会が途中で終了しました（" + type(exc).__name__ + "）。"]
    return rows, ["OSVの残りのページを取得できませんでした。"]


def _identity(watch):
    return [watch[k] for k in ("assetId", "eco", "name", "version")]


def tick(ws, lock, *, now=None, lookup=query):
    now = now or dt.datetime.now(dt.timezone.utc)
    at = _stamp(now)
    written = 0
    with lock:
        watches = _watches(ws)
        if not watches:
            return 0
        indices = packs.store_records(ws, PACK, GROUP)
    for wid, w in watches.items():
        slot = {"group": GROUP, "key": wid}
        index = indices.get(wid) or {}
        if index.get("identity") == _identity(w) and index.get("revision") == w.get("revision") and index.get("next", "") > at:
            continue
        with lock:
            if _watches(ws).get(wid) != w:
                continue
            before = packs.store(ws, PACK, **slot) or {}
            if before.get("index", {}) != index:
                continue
        rows, notes = lookup(w)
        with lock:
            current = _watches(ws).get(wid)
            if not current or _identity(current) != _identity(w) or current.get("revision") != w.get("revision"):
                continue
            if (packs.store(ws, PACK, **slot) or {}) != before:
                continue
            ack = current.get("appliedAt") or ""
            prior = before if index.get("identity") == _identity(w) else {}
            waiting = {k: v for k, v in prior.get("pending", {}).items() if v["at"] > ack}
            result = {"index": {"identity": _identity(w), "revision": current.get("revision"), "at": at,
                                "next": _stamp(now + dt.timedelta(hours=1 if notes else current["hours"])),
                                "lastGood": prior.get("index", {}).get("lastGood", "") if notes else at,
                                "status": ("partial" if rows else "failed") if notes else "ok",
                                "count": len(rows) if rows or not notes else None},
                      "notes": notes, "pending": {**waiting, **{k: {"at": at, "advisory": v} for k, v in rows.items()}}}
            if len(json.dumps(result, ensure_ascii=False, indent=1).encode()) > packs.STORE_MAX:
                result["pending"] = waiting
                result["notes"] = ["照会結果が保存上限を超えました。手動照会で結果を確認してください。"]
                result["index"].update(status="failed", count=None, lastGood=prior.get("index", {}).get("lastGood", ""),
                                       next=_stamp(now + dt.timedelta(hours=1)))
            packs.store(ws, PACK, value=result, write=True, **slot)
            written += 1
    return written


def loop(ws, lock, backup):
    while True:
        try:
            if tick(ws, lock):
                with lock:
                    backup("セキュリティ確認の定期取得")
        except Exception as exc:
            print("セキュリティ確認の定期取得:", type(exc).__name__, file=sys.stderr)
        time.sleep(60)
