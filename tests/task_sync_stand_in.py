"""Plays the gateway for the task sync tests, in memory. It answers the same requests with the same words
(docs/commands/task-sync.md); how the real one stores things is not its business."""
import copy
import json
import threading

from task_sync import LOGS_PER_COMMIT, MARK, PROJECT, Refused
from task_sync_gate import Stopped

ABSENT = {"$absent": True}


class StandIn:
    def __init__(self):
        self.users, self.active, self.writes, self.guard = {}, set(), 0, threading.Lock()

    def text(self):
        """Everything kept, to look for words that must not be there."""
        return json.dumps(self.users, ensure_ascii=False)

    def answer(self, user, body):
        if user not in self.active:
            raise Stopped("no_plan")
        with self.guard:
            return json.loads(json.dumps(getattr(self, body["do"])(self.users.setdefault(user, {}), body)))

    def _found(self, projects, body):
        if body["project"] not in projects:
            raise Refused("no_project")
        return projects[body["project"]]

    def projects(self, projects, _):
        return {"projects": {k: {f: p[f] for f in ("name", "prefix", "seq")} for k, p in projects.items()}}

    def open(self, projects, body):
        if body["project"] in projects or any(p["prefix"] == body["prefix"] for p in projects.values()):
            raise Refused("already_there")
        projects[body["project"]] = {"name": body["name"], "prefix": body["prefix"], "number": body["number"], "seq": 0,
                                     "tasks": {}, "answers": {}}
        self.writes += 1
        return {}

    def close(self, projects, body):
        projects.pop(body["project"], None)
        return {}

    def reserve(self, projects, body):
        found = self._found(projects, body)
        found["number"] += 10
        self.writes += 1
        return {"numbers": list(range(found["number"] - 10, found["number"]))}

    def pull(self, projects, body):
        """One task to a page, so that every test also goes through several pages."""
        found, since, after = self._found(projects, body), body["since"], body["after"]
        changed = sorted((t for t in found["tasks"].values() if t["rev"] > after), key=lambda t: t["rev"])
        page = [{**t, "logs": [{"id": e["id"], "v": e["v"]} for e in t["logs"] if e["rev"] > since]} for t in changed[:1]]
        return {"seq": page[0]["rev"] if len(changed) > 1 else found["seq"], "tasks": page, "more": len(changed) > 1}

    def commit(self, projects, body):
        found, op = self._found(projects, body), body["op"]
        last = found["answers"].get(body["device"])
        if last and last["op"] == op["op"]:
            return last["result"]
        assert len(op.get("logs", [])) <= LOGS_PER_COMMIT
        result = self._commit(found, op)
        found["answers"][body["device"]] = {"op": op["op"], "result": copy.deepcopy(result)}
        self.writes += 1
        return result

    def _commit(self, found, op):
        task, kind, now = op["task"], op["kind"], found["tasks"].get(op["task"])
        if kind == "create" and now:
            return {"status": "taken"}
        if kind != "create" and not now:
            return {"status": "missing"}
        if kind == "update" and now["deleted"]:
            return {"status": "deleted", "rev": now["rev"]}
        if (kind == "delete" and not now["deleted"] and now["rev"] != op["rev"]) or (kind == "restore" and not now["deleted"]):
            return {"status": "edited", "rev": now["rev"], "born": now["born"]}
        rev = found["seq"] = found["seq"] + 1
        new = kind in ("create", "restore")
        fields, logs = ({}, []) if new else (now["fields"], now["logs"])
        result = {"status": "ok", "rev": rev, "was": now["rev"] if now else 0, "born": rev if new else now["born"], "conflicts": {}}
        for name, value in op.get("set", {}).items():
            there = fields.get(name, {"v": ABSENT, "r": 0})
            if kind == "update" and there["r"] != op["base"].get(name, 0) and there["v"] != value:
                result["conflicts"][name] = there
            elif new or there["v"] != value:
                fields[name] = {"v": value, "r": rev}
            else:
                result.setdefault("same", {})[name] = there["r"]
        mark = fields.get(MARK, {}).get("v", "")
        if kind == "delete":
            fields, logs = {}, []
        logs = logs + [{"id": e["id"], "v": e["v"], "rev": rev} for e in op.get("logs", [])]
        found["tasks"][task] = {"task": task, "fields": fields, "logs": logs, "rev": rev, "born": result["born"],
                                "deleted": kind == "delete", "mark": mark}
        if task != PROJECT:
            found["number"] = max(found["number"], int(task.rsplit("-", 1)[1]) + 1)
        return result
