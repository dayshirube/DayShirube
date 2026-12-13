"""Idempotent task writes: a client request ID is stored in the task's own log entry.

The phone may lose the response after the PC has already saved a change (the gateway
restarts, the network drops) and then resend the same request. The request ID and a
fingerprint of its payload are written as `req: "<id>:<fingerprint>"` in the log entry
of the same YAML write, so the change and its ID are committed by one file replace.
A resend finds the entry and returns the earlier result instead of writing again.
Callers must look up and write while holding `worklog_lock()`.
"""
from __future__ import annotations

import hashlib
import json
import re

ID_RE = re.compile(r"[A-Za-z0-9_-]{8,64}")


class RequestConflict(ValueError):
    """The same request ID was reused with a different payload (HTTP 409)."""


def valid(request_id) -> bool:
    return isinstance(request_id, str) and bool(ID_RE.fullmatch(request_id))


def fingerprint(req: dict) -> str:
    """Stable hash of what the request asks for (the ID itself and private keys excluded)."""
    body = {k: v for k, v in req.items() if k != "request_id" and not k.startswith("_")}
    raw = json.dumps(body, ensure_ascii=False, sort_keys=True, separators=(",", ":"), default=str)
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()[:16]


def marker(req: dict) -> str:
    return f"{req['request_id']}:{fingerprint(req)}"


def find(projects: list[dict], request_id: str) -> tuple[dict, dict, dict] | None:
    """(project, task, log entry) whose log entry carries this request ID."""
    prefix = f"{request_id}:"
    for p in projects:
        for t in p.get("tasks") or []:
            for entry in t.get("log") or []:
                if isinstance(entry, dict) and str(entry.get("req") or "").startswith(prefix):
                    return p, t, entry
    return None


def marked(projects: list[dict], req: dict) -> set[str]:
    """IDs of tasks already changed by this request (triage touches several tasks, one write each)."""
    prefix, fp, out = f"{req['request_id']}:", fingerprint(req), set()
    for t in (t for p in projects for t in p.get("tasks") or []):
        for entry in t.get("log") or []:
            mark = str(entry.get("req") or "") if isinstance(entry, dict) else ""
            if mark.startswith(prefix):
                if mark.split(":", 1)[1] != fp:
                    raise RequestConflict("この依頼 ID は別の内容で使われています")
                out.add(t["id"])
    return out


def find_memo(memo_dir, req: dict):
    """The memo file saved by this request, or None. Raises RequestConflict for another payload."""
    line_re = re.compile(rf"""^request:\s*['"]?{re.escape(req['request_id'])}:([0-9a-f]+)""", re.M)
    for f in sorted(memo_dir.glob("*.md")):
        m = line_re.search(f.read_text(encoding="utf-8").split("\n---", 1)[0])
        if m:
            if m.group(1) != fingerprint(req):
                raise RequestConflict("この依頼 ID は別の内容で使われています")
            return f
    return None


def replay(req: dict, projects: list[dict]) -> dict | None:
    """The earlier result for a resent request, or None when it has not been applied yet."""
    hit = find(projects, req["request_id"])
    if not hit:
        return None
    p, t, entry = hit
    if str(entry["req"]).split(":", 1)[1] != fingerprint(req):
        raise RequestConflict("この依頼 ID は別の内容で使われています")
    if req.get("action") == "add":
        return {"id": t["id"], "project": p.get("id"), "inbox": bool(t.get("inbox")), "undo": None, "replayed": True}
    return {"id": t["id"], "changed": [str(entry.get("note") or "")], "undo": None, "replayed": True}
