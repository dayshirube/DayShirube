"""Read existing Dependabot and CodeQL alerts for repositories explicitly linked on this PC."""
from __future__ import annotations

import datetime as dt
import json
import os
import re
import subprocess
import sys
import tempfile
import threading
import time
import uuid

import packs

PACK = "security-watch"
REPO = re.compile(r"[A-Za-z0-9][A-Za-z0-9-]{0,38}/[A-Za-z0-9_.-]{1,100}")
LIMIT = 80
_lock = threading.RLock()
_active = set()


def _stamp(now):
    return now.astimezone(dt.timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def _valid(repo):
    return isinstance(repo, str) and REPO.fullmatch(repo) and repo.split("/")[1] not in {".", ".."}


def _file(ws):
    return ws / ".bridge" / "security-github.json"


def _read(ws):
    path = _file(ws)
    if not path.exists():
        return {}
    if path.is_symlink():
        raise ValueError("invalid_path")
    links = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(links, dict):
        raise ValueError("invalid_state")
    return links


def _write(ws, links):
    path = _file(ws)
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False, mode="w", encoding="utf-8") as tmp:
        json.dump(links, tmp, ensure_ascii=False)
    os.replace(tmp.name, path)


def _assets(ws):
    pack = next((p for p in packs.enabled_packs(ws) if p["id"] == PACK), {})
    if "github-watch" not in pack.get("permissions", []):
        raise ValueError("inactive")
    state = packs.store(ws, PACK) or {}
    return {a["id"] for a in state.get("assets", []) if isinstance(a, dict) and isinstance(a.get("id"), str)}


def _compact(row):
    number = row["number"]
    if type(number) is not int or number <= 0 or row["state"] != "open":
        raise ValueError("invalid_alert")
    advisory = row["security_advisory"]
    package = row["dependency"]["package"]
    patched = (row.get("security_vulnerability") or {}).get("first_patched_version") or {}
    if not isinstance(package["name"], str) or not package["name"] or not isinstance(advisory, dict):
        raise ValueError("invalid_package")
    return {"number": number, "package": package["name"][:180], "ecosystem": str(package.get("ecosystem") or "")[:32],
            "summary": str(advisory.get("summary") or "")[:180], "severity": str(advisory.get("severity") or "")[:16],
            "ghsa": str(advisory.get("ghsa_id") or "")[:32], "cve": str(advisory.get("cve_id") or "")[:32],
            "fix": str(patched.get("identifier") or "")[:80]}


def _page(path):
    try:
        response = subprocess.run(["gh", "api", "--hostname", "github.com", "--method", "GET", path],
                                  env=dict(os.environ, GH_HOST="github.com", GH_PROMPT_DISABLED="1", GH_NO_UPDATE_NOTIFIER="1"),
                                  stdin=subprocess.DEVNULL, capture_output=True, timeout=12)
    except FileNotFoundError:
        return [], "missing"
    except (OSError, subprocess.TimeoutExpired):
        return [], "offline"
    if response.returncode:
        error = (response.stdout + response.stderr).lower()
        if b"dependabot alerts are disabled" in error or b"code scanning is not enabled" in error:
            return [], "disabled"
        if b"rate limit" in error:
            return [], "limited"
        if b"404" in error:
            return [], "not_found"
        if any(x in error for x in (b"403", b"401", b"auth login", b"scope", b"authenticate")):
            return [], "auth"
        return [], "offline"
    try:
        rows = json.loads(response.stdout)
        if not isinstance(rows, list):
            return [], "invalid"
        return rows, "ok"
    except (TypeError, ValueError):
        return [], "invalid"


def fetch(repo):
    if not _valid(repo):
        raise ValueError("invalid_repo")
    # Request one bounded page. An incomplete result must never clear existing findings.
    path = f"repos/{repo}/dependabot/alerts?state=open&per_page=100&sort=updated&direction=desc"
    rows, status = _page(path)
    if status != "ok":
        return [], status
    try:
        alerts = [_compact(row) for row in rows[:LIMIT]]
        return alerts, "partial" if len(rows) > LIMIT else "ok"
    except (TypeError, KeyError, ValueError, AttributeError):
        return [], "invalid"


def _codeql_row(row):
    number, rule = row["number"], row["rule"]
    if (type(number) is not int or number <= 0 or row["state"] != "open" or row["tool"]["name"] != "CodeQL"
            or not isinstance(rule["id"], str) or not rule["id"]):
        raise ValueError("invalid_alert")
    location = (row.get("most_recent_instance") or {}).get("location") or {}
    line = location.get("start_line")
    return {"number": number, "rule": rule["id"][:120], "title": str(rule.get("description") or "")[:160],
            "severity": str(rule.get("security_severity_level") or "")[:16],
            "path": str(location.get("path") or "")[:200], "line": line if type(line) is int and line > 0 else None}


def fetch_codeql(repo):
    if not _valid(repo):
        raise ValueError("invalid_repo")
    alerts = {}
    duplicate = False
    for page in range(1, 6):
        path = f"repos/{repo}/code-scanning/alerts?state=open&tool_name=CodeQL&per_page=100&page={page}"
        rows, status = _page(path)
        if status != "ok":
            return [], status
        try:
            for row in rows:
                alert = _codeql_row(row)
                duplicate |= alert["number"] in alerts
                alerts[alert["number"]] = alert
        except (TypeError, KeyError, ValueError, AttributeError):
            return [], "invalid"
        if len(rows) < 100:
            if not alerts:
                # An empty list alone cannot distinguish an unscanned repository.
                runs, status = _page(f"repos/{repo}/code-scanning/analyses?tool_name=CodeQL&per_page=1")
                if status != "ok":
                    return [], status
                if not runs or not isinstance(runs[0], dict) or runs[0].get("error") != "":
                    return [], "unverified"
            return list(alerts.values()), "partial" if duplicate else "ok"
    return list(alerts.values()), "partial"


def _snapshot(source, result, now, hours):
    rows, status = result
    at = _stamp(now)
    delay = 1 if status in ("offline", "limited", "invalid") else hours
    source.update(at=at, status=status, next=_stamp(now + dt.timedelta(hours=delay)))
    if status in ("ok", "partial"):
        source.update(rows=rows, observed=at, snapshotStatus=status)


def _run(ws, asset, revision, now, lookup, *, due_only=False):
    key = (ws, asset, revision)
    with _lock:
        link = _read(ws).get(asset)
        if not link or link["revision"] != revision or key in _active or asset not in _assets(ws):
            return
        if not _valid(link["repo"]) or link["hours"] not in (24, 168):
            return
        _active.add(key)
    try:
        def due(source):
            return not due_only or source.get("next", "") <= _stamp(now)
        updated = dict(link)
        if due(link):
            _snapshot(updated, lookup(link["repo"]), now, link["hours"])
        if "codeql" in link and due(link["codeql"]):
            updated["codeql"] = dict(link["codeql"])
            _snapshot(updated["codeql"], fetch_codeql(link["repo"]), now, link["hours"])
        with _lock:
            links = _read(ws)
            if links.get(asset) != link or asset not in _assets(ws):
                return
            links[asset] = updated
            _write(ws, links)
    finally:
        with _lock:
            _active.discard(key)


def handle(ws, req, *, lookup=fetch, now=None):
    now = now or dt.datetime.now(dt.timezone.utc)
    if not isinstance(req, dict):
        raise ValueError("invalid_request")
    action, asset = req.get("action"), req.get("asset")
    with _lock:
        assets = _assets(ws)
        links = _read(ws)
        if action == "list":
            return {"links": {k: v for k, v in links.items() if k in assets}}
        if not isinstance(asset, str) or asset not in assets:
            raise ValueError("invalid_project")
        old = links.get(asset)
        if req.get("revision") != (old or {}).get("revision"):
            raise ValueError("changed")
        if action == "connect" and not old:
            repo, hours = req.get("repo"), req.get("hours")
            if not _valid(repo) or hours not in (24, 168) or len(links) >= 24:
                raise ValueError("invalid_link")
            links[asset] = dict(repo=repo, hours=hours, revision=uuid.uuid4().hex, status="pending")
            _write(ws, links)
        elif action in ("enable-codeql", "disable-codeql") and old:
            if req.get("repo") != old["repo"] or req.get("hours") != old["hours"]:
                raise ValueError("changed")
            old["revision"] = uuid.uuid4().hex
            if action == "disable-codeql":
                old.pop("codeql", None)
                _write(ws, links)
                return {"ok": True}
            if "codeql" in old:
                raise ValueError("already_enabled")
            old["codeql"] = {"status": "pending"}
            _write(ws, links)
        elif action == "disconnect" and old:
            del links[asset]
            _write(ws, links)
            return {"ok": True}
        elif action != "refresh" or not old:
            raise ValueError("invalid_action")
        revision = links[asset]["revision"]
    _run(ws, asset, revision, now, lookup, due_only=action == "enable-codeql")
    return {"ok": True}


def tick(ws, *, lookup=fetch, now=None):
    if not _file(ws).exists():
        return
    now = now or dt.datetime.now(dt.timezone.utc)
    with _lock:
        links = _read(ws)
    for asset, link in links.items():
        if link.get("next", "") <= _stamp(now) or ("codeql" in link and link["codeql"].get("next", "") <= _stamp(now)):
            _run(ws, asset, link["revision"], now, lookup, due_only=True)


def loop(ws):
    while True:
        try:
            tick(ws)
        except Exception as exc:
            if str(exc) != "inactive":
                print("GitHub watch:", type(exc).__name__, file=sys.stderr)
        time.sleep(60)
