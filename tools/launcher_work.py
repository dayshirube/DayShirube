"""Local work sets and interruption notes. References never authorize a launch."""
import json
import secrets


def read(folder):
    path = folder / "launcher_work.json"
    if not path.exists():
        return {"version": "", "sets": [], "tasks": {}}
    return json.loads(path.read_text(encoding="utf8"))


def save(folder, data):
    if not isinstance(data, dict) or data.get("version") != read(folder)["version"]:
        raise ValueError("Launcher changed. Reload before saving.")
    if not isinstance(data.get("sets"), list) or not isinstance(data.get("tasks"), dict):
        raise ValueError("Invalid launcher data")
    ids = set()
    for row in data["sets"]:
        if not isinstance(row, dict) or not valid(row.get("id"), 64) or row["id"] in ids or not valid(row.get("name"), 100):
            raise ValueError("Invalid set")
        ids.add(row["id"])
        check_items(row)
    for task, row in data["tasks"].items():
        if not valid(task, 128) or not isinstance(row, dict) or row.get("set") not in (ids | {""}):
            raise ValueError("Invalid task")
        for key in ("note", "time", "chat"):
            if not valid(row.get(key), 4000, True):
                raise ValueError("Invalid note")
        check_items(row)
    result = dict(data, version=secrets.token_hex(12))
    raw = json.dumps(result, ensure_ascii=False)
    if len(raw) > 1000000:
        raise ValueError("Launcher data too large")
    path = folder / "launcher_work.json"
    tmp = path.with_suffix(".tmp")
    tmp.write_text(raw, encoding="utf8")
    tmp.replace(path)
    return result


def valid(value, size, empty=False):
    return isinstance(value, str) and (empty or bool(value.strip())) and len(value) <= size


def check_items(row):
    items = row.get("items")
    if not isinstance(items, list) or len(items) > 100 or not all(valid(x, 2048) for x in items):
        raise ValueError("Invalid items")
