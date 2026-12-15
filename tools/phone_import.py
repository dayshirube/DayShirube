"""Narrow adapter between a paired phone and the existing local task and memo APIs."""
import datetime
import json

import request_ids


def _string(value, limit, *, optional=False):
    if not isinstance(value, str) or len(value) > limit or (not optional and not value.strip()):
        raise ValueError("invalid field")
    return value


def prepare(raw):
    """Accept only a destination lookup or creation of a new, resend-safe item."""
    item = json.loads(raw)
    if item == {"kind": "projects"}:
        return "GET", "/api/data", None
    if not isinstance(item, dict) or "kind" not in item or not request_ids.valid(item.get("request_id")):
        raise ValueError("invalid request")
    fields = {"kind", "request_id", "title"}
    body = {"request_id": item["request_id"], "title": _string(item.get("title"), 200).strip()}
    if item["kind"] == "memo" and set(item) == fields | {"body"}:
        body.update(action="save", text=_string(item["body"], 20000))
        path = "/api/memo"
    elif item["kind"] == "task" and set(item) == fields | {"project", "priority", "due", "note"}:
        due = _string(item["due"], 10, optional=True)
        if due and datetime.date.fromisoformat(due).isoformat() != due:
            raise ValueError("invalid date")
        if item["priority"] not in ("low", "mid", "high"):
            raise ValueError("invalid priority")
        body.update(action="add", project=_string(item["project"], 160), priority=item["priority"],
                    due=due, note=_string(item["note"], 5000, optional=True))
        path = "/api/task"
    else:
        raise ValueError("unsupported action")
    return "POST", path, json.dumps(body).encode()


def receipt(path, raw):
    """Keep workspace data, other memos and undo tokens on the PC."""
    response = json.loads(raw)
    if path == "/api/data":
        return {"projects": [{"id": p["id"], "name": p.get("name") or p["id"]}
                             for p in response["data"]["projects"]
                             if p.get("status") not in ("done", "paused", "dropped")]}
    item = response["memo" if path == "/api/memo" else "result"]
    return {"id": _string(item["id"], 200), "replayed": bool(item.get("replayed"))}
