"""Let the "GitHub pulse" pack read GitHub with the person's own token, without the pack ever seeing the token.

- The token lives in the secrets vault (data/secrets.private.yaml, encrypted, never synced, never in the pack store or
  its backups) under SECRET. Only a token the person entered for this pack is used, not one saved for other work.
- The pack frame asks the trusted parent (app/js/features/pack-github-token.js), which asks POST /api/pack-github.
  This module sends the request to https://api.github.com with the token and returns the JSON and the rate numbers.
- Only the reads the pack makes are allowed (READS): repository search, issue search for one repository, and the
  releases of one repository. Everything is GET, and only public repositories come back: a classic token with a
  private-repository scope is refused, search results drop private items, and a repository is checked to be public
  before its releases or issues are read.
"""
from __future__ import annotations

import json
import re
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

PACK = "github-pulse"
PERMISSION = "github-token"
SECRET = "github-public-read"
NOTE = "GitHub の動き（パック）が GitHub を読むときのトークン（tools/pack_github_token.py）"
API = "https://api.github.com"
TIMEOUT = 12
MAX_BYTES = 2_000_000
PUBLIC_TTL = 3600   # seconds a repository stays known as public

_NAME = r"[A-Za-z0-9][A-Za-z0-9-]{0,38}/[A-Za-z0-9_.-]{1,100}"
READS = (
    ("search", re.compile(r"/search/repositories")),
    ("issues", re.compile(r"/search/issues")),
    ("releases", re.compile(rf"/repos/(?P<repo>{_NAME})/releases")),
)
QUERY_KEYS = {"q", "sort", "order", "per_page", "page"}
PRIVATE_SCOPES = {"repo", "admin:org", "write:org", "read:org", "delete_repo", "workflow"}
_public: dict[str, float] = {}
_lock = threading.Lock()


class Refused(ValueError):
    """A request this module will not send."""


def _vault():
    import secrets_vault
    return secrets_vault


def _token(ws: Path) -> str:
    return str((_vault().load(ws / "data").get(SECRET) or {}).get("value") or "").strip()


def kind(token: str) -> str:
    if token.startswith("github_pat_"):
        return "fine-grained"
    if token.startswith("ghp_"):
        return "classic"
    return "other" if token else ""


def status(ws: Path) -> dict:
    """Whether a token is saved, and its kind. Never the value."""
    return {"set": bool(_token(ws)), "kind": kind(_token(ws))}


def save(ws: Path, value) -> dict:
    value = str(value or "").strip()
    if not re.fullmatch(r"(?:github_pat_[A-Za-z0-9_]{40,255}|ghp_[A-Za-z0-9]{30,255})", value):
        raise Refused("GitHub のトークン（github_pat_ か ghp_ で始まるもの）を貼ってください")
    _vault().action(ws / "data", {"action": "set", "name": SECRET, "value": value, "note": NOTE})
    with _lock:
        _public.clear()
    return status(ws)


def forget(ws: Path) -> dict:
    _vault().action(ws / "data", {"action": "delete", "name": SECRET})
    with _lock:
        _public.clear()
    return status(ws)


def _check_path(path) -> tuple[str, str, str | None]:
    """(kind of read, path with a clean query, repository or None). Raises Refused for anything else."""
    if not isinstance(path, str) or len(path) > 1500 or not path.startswith("/"):
        raise Refused("読めない宛先です")
    u = urllib.parse.urlsplit(path)
    if u.scheme or u.netloc or u.fragment:
        raise Refused("読めない宛先です")
    query = urllib.parse.parse_qsl(u.query, keep_blank_values=True)
    if any(k not in QUERY_KEYS for k, _ in query):
        raise Refused("読めない宛先です")
    for name, pattern in READS:
        m = pattern.fullmatch(u.path)
        if not m:
            continue
        repo = m.groupdict().get("repo")
        if name == "issues":   # only the issues of one repository: `repo:owner/name` and nothing that widens it
            q = dict(query).get("q", "")
            found = re.findall(rf"(?:^|\s)repo:({_NAME})(?=\s|$)", q)
            if len(found) != 1 or re.search(r"(?:^|\s)(?:org|user|is:private|is:internal):", q):
                raise Refused("話題は1つのリポジトリの分だけ読めます")
            repo = found[0]
        if ".." in (repo or ""):
            raise Refused("読めない宛先です")
        return name, u.path + ("?" + urllib.parse.urlencode(query) if query else ""), repo
    raise Refused("読めない宛先です")


def _send(path: str, token: str) -> tuple[int, dict, object]:
    req = urllib.request.Request(API + path, method="GET", headers={
        "Accept": "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "DayShirube",
        **({"Authorization": f"Bearer {token}"} if token else {}),
    })
    try:
        with urllib.request.urlopen(req, timeout=TIMEOUT) as r:
            status, headers, raw = r.status, r.headers, r.read(MAX_BYTES + 1)
    except urllib.error.HTTPError as ex:
        status, headers, raw = ex.code, ex.headers, ex.read(MAX_BYTES + 1)
    if len(raw) > MAX_BYTES:
        raise Refused("GitHub の返事が大きすぎます")
    try:
        body = json.loads(raw or b"null")
    except ValueError:
        body = None
    return status, headers, body


def _rate(headers) -> dict:
    out = {}
    for key, name in (("limit", "x-ratelimit-limit"), ("remaining", "x-ratelimit-remaining"), ("reset", "x-ratelimit-reset")):
        try:
            out[key] = int(headers.get(name))
        except (TypeError, ValueError):
            pass
    if headers.get("x-ratelimit-resource"):
        out["resource"] = str(headers.get("x-ratelimit-resource"))[:20]
    return out


def _private_scopes(headers) -> bool:
    scopes = {s.strip() for s in str(headers.get("x-oauth-scopes") or "").split(",") if s.strip()}
    return bool(scopes & PRIVATE_SCOPES)


def _is_public(repo: str, token: str, send) -> bool:
    key = repo.lower()
    with _lock:
        if _public.get(key, 0) > time.time():
            return True
    code, _, body = send(f"/repos/{repo}", token)
    ok = code == 200 and isinstance(body, dict) and body.get("private") is False and body.get("visibility", "public") == "public"
    if ok:
        with _lock:
            _public[key] = time.time() + PUBLIC_TTL
    return ok


def get(ws: Path, path, *, send=_send) -> dict:
    """GET one allowed path. Returns {status, body, rate, token}: token says whether the person's token was used."""
    read, clean, repo = _check_path(path)
    token = _token(ws)
    if token and repo and not _is_public(repo, token, send):
        return {"status": 404, "body": None, "rate": {}, "token": True}
    code, headers, body = send(clean, token)
    if token and _private_scopes(headers):
        raise Refused("このトークンは非公開のリポジトリも読めるので使いません。公開リポジトリを読むだけのトークンにしてください")
    if token and code == 401:
        raise Refused("GitHub がトークンを受け付けませんでした。期限が切れていないか確かめてください")
    if read in ("search", "issues") and isinstance(body, dict) and isinstance(body.get("items"), list):
        items = body["items"]
        if read == "search":
            body["items"] = [x for x in items if isinstance(x, dict) and x.get("private") is False]
        else:
            want = f"{API}/repos/{repo}".lower()
            body["items"] = [x for x in items if isinstance(x, dict) and str(x.get("repository_url") or "").lower() == want]
    return {"status": code, "body": body if code < 400 else None, "rate": _rate(headers), "token": bool(token)}


def handle(ws: Path, req) -> dict:
    if not isinstance(req, dict) or req.get("id") != PACK:
        raise Refused("このパックでは使えません")
    import packs
    pack = next((p for p in packs.enabled_packs(ws) if p.get("id") == PACK), None)
    if not pack or PERMISSION not in (pack.get("permissions") or []) or API not in (pack.get("network") or []):
        raise Refused("このパックでは使えません")
    action = req.get("action")
    if action == "status":
        return status(ws)
    if action == "set":
        return save(ws, req.get("value"))
    if action == "delete":
        return forget(ws)
    if action == "get":
        return get(ws, req.get("path"))
    raise Refused("操作を確認してください")
