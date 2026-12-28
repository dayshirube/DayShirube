"""The PC side: compares the project file with what the cloud last confirmed, field by field.

People, the AI and packs all write the project file directly, so nothing announces a change. The state file
remembers the last confirmed value of every field; whatever differs from it was changed on this PC.
"""
import collections
import copy
import hashlib
import json
import os
import re
import secrets
import time
from pathlib import Path

from file_lock import exclusive

from task_sync_file import ABSENT, TaskFile, Unreadable, decode, encode

PROJECT = "@project"        # the project's own fields, next to its tasks
LOGS_PER_COMMIT = 90        # what the gateway takes in one request
FIRST_LOGS = 20             # log entries sent per task when a project is first shared
STALE_WINDOW = 600          # seconds in which "back to the value before the sync" is taken for an old copy being saved
MANY_GONE = 5               # tasks missing at once: a damaged file is likelier than that many deletions
PROJECT_FIELDS = ("prefix", "name", "short", "status", "color", "goal", "due")
MARK = "sync_id"            # written into each shared task: a number can be used again after a deletion, this cannot
WHOLE = "*"                 # held under this name: the task itself was deleted on one side
DURABLE = True              # wait for the disk; tests turn it off because they crash the program, not the machine
EMPTY = {"f": {}, "rev": 0, "logs": {}, "gone": [], "old": {}, "theirs": []}


class Refused(Exception):
    """The gateway can never accept this request as it is. The reason is a word (docs/commands/task-sync.md)."""


class Paused(Exception):
    """Syncing this project stopped before anything was sent. The reason is for the person to resolve."""


class Changed(Exception):
    """The file was saved while an update was being prepared."""


def digest(value):
    return hashlib.sha256(json.dumps(value, ensure_ascii=False, sort_keys=True).encode()).hexdigest()[:20]


def sha(text):
    return hashlib.sha256(text.encode()).hexdigest()


def is_web(link):
    target = (link.get("url") or link.get("path") or link.get("href") or "") if isinstance(link, dict) else link
    return bool(re.match(r"https?://", str(target)))


def shared(task):
    """The part of a task that may leave this PC, without its log."""
    fields = {k: encode(v) for k, v in task.items() if k not in ("id", "log", "links")}
    links = [encode(v) for v in task.get("links") or [] if is_web(v)]
    return {**fields, "links": links} if links else fields


def uses_git(workspace):
    """Whether the whole workspace already travels between PCs with Git (pcsync.py). Both at once would merge everything twice."""
    config = Path(workspace) / ".git/config"
    return config.exists() and "[remote " in config.read_text(encoding="utf-8")


def write(path, text):
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_name(f".{path.name}.{secrets.token_hex(4)}")
    with open(temp, "w", encoding="utf-8", newline="") as stream:
        stream.write(text)
        if DURABLE:
            stream.flush()
            os.fsync(stream.fileno())
    os.replace(temp, path)


class Numbers:
    """Task numbers the gateway set aside for this PC. Kept apart from the state, so that adding a task never waits
    for a round of syncing. A number lost in a crash is only a gap."""

    def __init__(self, path):
        self.path = path

    def _change(self, step):
        with exclusive(self.path.with_suffix(".numbers-lock")):
            have = json.loads(self.path.read_text(encoding="utf-8")) if self.path.exists() else []
            left = step(have)
            if left != have:
                write(self.path, json.dumps(left))
            return have

    def take(self):
        return next(iter(self._change(lambda have: have[1:])), None)

    def add(self, numbers):
        self._change(lambda have: have + numbers)

    def __len__(self):
        return len(self._change(lambda have: have))


class Client:
    """One shared project on this PC. `gate` is the way to the gateway (task_sync_gate.Gate)."""

    def __init__(self, workspace, project, gate, *, file=None, secret=lambda text: False, clock=time.time, hook=lambda at: None):
        self.file = Path(file or Path(workspace) / "data/projects" / f"{project}.yaml")
        self.store = Path(workspace) / ".bridge/task-sync" / f"{project}.json"
        self.numbers = Numbers(self.store.with_suffix(".numbers"))
        self.project, self.gate = project, gate
        self.secret, self.clock, self.hook = secret, clock, hook
        self.blocked = {}       # task -> why it is not being sent
        self.state = json.loads(self.store.read_text(encoding="utf-8")) if self.store.exists() else None

    # ---------- files ----------
    def read(self):
        try:
            with open(self.file, encoding="utf-8", newline="") as stream:
                text = stream.read()
            return text, TaskFile(text)
        except (OSError, UnicodeDecodeError):
            raise Paused("missing") from None
        except Unreadable as exc:
            raise Paused(f"unreadable: {exc}") from None

    def save(self):
        write(self.store, json.dumps(self.state, ensure_ascii=False))

    def replace(self, before, doc, state):
        """Move the file and the state together. The journal decides what a crash in between left behind."""
        after = doc.text()
        if after == before:
            self.state = state
            return self.save()
        journal = self.store.with_suffix(".journal")
        write(journal, json.dumps({"after": sha(after), "state": state}, ensure_ascii=False))
        self.hook("journal")
        with open(self.file, encoding="utf-8", newline="") as stream:
            if stream.read() != before:
                journal.unlink()
                raise Changed
        write(self.file, after)
        self.hook("file")
        self.state = state
        self.save()
        self.hook("state")
        journal.unlink()

    def recover(self):
        journal = self.store.with_suffix(".journal")
        if not journal.exists():
            return
        saved = json.loads(journal.read_text(encoding="utf-8"))
        # Believing an update that never landed would send the old values as if someone had chosen them. Unless the
        # file is exactly what was being written, the update is fetched again; doing so twice changes nothing.
        if sha(self.read()[0]) == saved["after"]:
            self.state = saved["state"]
            self.save()
        journal.unlink()

    # ---------- beginning and ending ----------
    def _begin(self):
        if uses_git(self.file.parents[2]):
            raise Paused("git_sync")
        if self.state:
            raise Paused("already_on")
        self.state = {"unit": None, "cursor": 0, "snap": {}, "device": secrets.token_hex(8), "held": {}, "marks": {}, "outbox": [], "renumbered": {}, "buried": {}}

    def preview(self):
        """What starting would send, for the person to look at first."""
        _, doc = self.read()
        tasks = [doc.task(t) for t in doc.ids]
        logs = [len(t.get("log") or []) for t in tasks]
        return {"tasks": len(tasks), "logs": sum(min(n, FIRST_LOGS) for n in logs), "logs_kept_here": sum(max(0, n - FIRST_LOGS) for n in logs),
                "links_kept_here": sum(not is_web(v) for t in tasks for v in t.get("links") or [])}

    def start(self):
        self._begin()
        before, doc = self.read()
        prefix = doc.project()["prefix"]
        number = max([int(t.rsplit("-", 1)[1]) for t in doc.ids if re.search(r"-\d+$", t)], default=0) + 1
        self.state["unit"] = self.gate.open(self.project, prefix, str(doc.project().get("name") or self.project)[:200], number)
        for task in doc.ids:
            old = [digest(encode(v)) for v in (doc.task(task).get("log") or [])[:-FIRST_LOGS]]
            if old:
                self.state["snap"][task] = {**copy.deepcopy(EMPTY), "old": dict(collections.Counter(old)), "unsent": True}
            doc.set(task, MARK, secrets.token_hex(6))
        self.replace(before, doc, self.state)

    def join(self):
        self._begin()
        found = self.gate.projects()[self.project]
        self.state["unit"], prefix = found["unit"], found["prefix"]
        for path in self.file.parent.glob("*.yaml"):
            mine = TaskFile(path.read_text(encoding="utf-8")).project()
            if path == self.file or mine.get("prefix") == prefix:
                self.state = None
                raise Paused("already_here")
        write(self.file, f"id: {self.project}\nprefix: {prefix}\nmembers: []\nreport_to: []\nlinks: []\ntasks:\n")
        self.save()

    # ---------- numbers ----------
    def next_id(self):
        """For the task editor, instead of "largest + 1". None when there is none left and no way to ask for more."""
        _, doc = self.read()
        while (number := self.numbers.take()) is not None:
            task = f"{doc.project()['prefix']}-{number}"
            if task not in doc.ids and task not in self.state["snap"]:
                return task
        return None

    def _number(self, state, doc):
        while True:
            number = self.numbers.take()
            if number is None:
                self.numbers.add(self.gate.reserve(self.state["unit"]))
                continue
            task = f"{doc.project()['prefix']}-{number}"
            if task not in doc.ids and task not in state["snap"]:
                return task

    def _renumber(self, state, doc, old, reused=False):
        """This PC's unsent task gives way. References already confirmed by the cloud mean the other task."""
        new = self._number(state, doc)
        title = encode(doc.task(old).get("title"))
        doc.set(old, "id", new)
        for task in doc.ids:
            for name in ("parent", "depends_on"):
                value, snap = encode(doc.task(task).get(name)), state["snap"].get(task, EMPTY)
                if name in snap["theirs"] or (reused and snap["f"].get(name, {}).get("v") == value):
                    continue
                if value == old:
                    doc.set(task, name, new)
                elif isinstance(value, list) and old in value:
                    doc.set(task, name, [new if v == old else v for v in value])
        note = {"date": {"$date": time.strftime("%Y-%m-%d", time.localtime(self.clock()))},
                "note": f"[同期] 番号を {old} から {new} に変えました（{'消したタスク' if reused else 'もう1台'}が先に {old} を使っていたため）"}
        doc.add_logs(new, [note])
        if reused:
            return new
        if old in state["snap"]:
            state["snap"][new] = state["snap"].pop(old)
        state["renumbered"][old] = {"new": new, "title": title, "note": note, "at": self.clock()}
        return new

    # ---------- one round ----------
    def sync(self):
        self.recover()
        text, _ = self.read()             # a file nobody can read stops the round before anything moves
        if (self.state.get("settled") == sha(text) and not self.state["outbox"] and len(self.numbers) >= 3
                and not self.gate.news(self.state["unit"], self.state["cursor"])):
            return {"held": self.shown(), "blocked": self.blocked}
        self.blocked = {}
        self.state["settled"] = None      # an old copy saved over this round would look exactly like the last one
        while self.state["outbox"]:
            self._send()
        for step in (self._undo_stale_numbers, self._identify, self._pull):
            self._retry(step)
        self._push()
        if len(self.numbers) < 3:
            self.numbers.add(self.gate.reserve(self.state["unit"]))
        self.state["settled"] = sha(self.read()[0]) if not self.blocked else None
        self.save()
        return {"held": self.shown(), "blocked": self.blocked}

    def _retry(self, step):
        for _ in range(8):
            try:
                return step()
            except Changed:
                continue
        raise Paused("busy")

    def _fresh(self, at):
        return self.clock() - at < STALE_WINDOW

    def _undo_stale_numbers(self):
        """An editor that still held the old text brings the old number back, on top of the other PC's task."""
        text, doc = self.read()
        state = copy.deepcopy(self.state)
        state["renumbered"] = {k: v for k, v in state["renumbered"].items() if self._fresh(v["at"])}
        for old, done in state["renumbered"].items():
            if old in doc.ids and done["new"] not in doc.ids and encode(doc.task(old).get("title")) == done["title"]:
                doc.set(old, "id", done["new"])
                doc.add_logs(done["new"], [done["note"]])
                for task in doc.ids:
                    if doc.task(task).get("parent") == old and "parent" not in state["snap"].get(task, EMPTY)["theirs"]:
                        doc.set(task, "parent", done["new"])
                if old in state["snap"] and not state["snap"][old].get("unsent"):
                    snap = state["snap"][old]
                    doc.add(old, {k: f["v"] for k, f in snap["f"].items()}, [])
                    state["cursor"] = 0      # its log comes back with the next pull
                    snap["logs"] = {}
        self.replace(text, doc, state)

    def _identify(self):
        """Tell a changed task from another one that was given its number."""
        text, doc = self.read()
        state = copy.deepcopy(self.state)
        used = {s["f"].get(MARK, {}).get("v"): t for t, s in state["snap"].items()}
        for task in list(doc.ids):
            value = doc.task(task)
            mark, snap = value.get(MARK), state["snap"].get(task)
            if snap is None and mark and mark in state["buried"] and mark not in used:
                buried = state["buried"].pop(mark)                 # deleted before, and now back in the file
                if buried["task"] == task:
                    state["snap"][task] = buried["snap"]
                    self._hold(state, task, WHOLE, "edited", "deleted", "came_back")
                    continue
            if snap is None or snap.get("unsent") or MARK not in snap["f"]:
                if not mark or used.get(mark, task) != task:       # new, or a copy of another task's lines
                    doc.set(task, MARK, secrets.token_hex(6))
            elif mark != snap["f"][MARK]["v"]:
                if not mark and encode(value.get("title")) == snap["f"].get("title", {}).get("v"):
                    doc.set(task, MARK, snap["f"][MARK]["v"])      # rewritten without the line
                else:
                    doc.set(self._renumber(state, doc, task, reused=True), MARK, secrets.token_hex(6))
        self.replace(text, doc, state)

    def _local(self, doc, state, task):
        """(changed fields, new log entries) of a task on this PC, against the last confirmed copy."""
        snap = state["snap"].get(task, EMPTY)
        if task == PROJECT:
            now, logs = {k: encode(v) for k, v in doc.project().items() if k in PROJECT_FIELDS}, []
        else:
            value = doc.task(task)
            now, logs = shared(value), [encode(v) for v in value.get("log") or []]
        was = {k: f["v"] for k, f in snap["f"].items()}
        fields = {k: now.get(k, ABSENT) for k in {**now, **was} if now.get(k, ABSENT) != was.get(k, ABSENT)}
        known = collections.Counter(snap["logs"].values()) + collections.Counter(snap["old"])
        new = []
        for entry in logs:
            if known[digest(entry)] > 0:
                known[digest(entry)] -= 1
            else:
                new.append(entry)
        return fields, new, +known

    def _hold(self, state, task, name, mine, theirs, why):
        state["held"].setdefault(task, {})[name] = {"mine": mine, "theirs": theirs, "why": why}

    def _pull(self):
        text, doc = self.read()
        state = copy.deepcopy(self.state)
        incoming = self.gate.pull(state["unit"], state["cursor"])
        for item in incoming["tasks"]:
            task = item["task"]
            snap = state["snap"].get(task)
            here = task == PROJECT or task in doc.ids
            if snap and snap.get("unsent") and not here:     # deleted before it was ever sent
                del state["snap"][task]
                snap = None
            same = here and task != PROJECT and doc.task(task).get(MARK) == item["fields"].get(MARK, {}).get("v")
            if here and task != PROJECT and (snap is None or snap.get("unsent")) and not item["deleted"] and not same:
                self._renumber(state, doc, task)
                here, snap = False, None
            if item["deleted"]:
                self._pull_deletion(state, doc, task, item, here, snap)
            elif not here:
                self._pull_absent(state, doc, task, item, snap)
            else:
                if state["held"].get(task, {}).get(WHOLE):         # another PC brought it back in the meantime
                    del state["held"][task]
                self._pull_fields(state, doc, task, item, snap or state["snap"].setdefault(task, copy.deepcopy(EMPTY)))
        state["cursor"] = incoming["seq"]
        self.replace(text, doc, state)

    def _pull_deletion(self, state, doc, task, item, here, snap):
        if snap is None or snap.get("unsent"):
            # Taken from the cloud by a round that did not finish, so it only looks new.
            if here and task != PROJECT and item["mark"] and doc.task(task).get(MARK) == item["mark"]:
                state["snap"][task] = {**copy.deepcopy(EMPTY), "born": 0, "f": {MARK: {"v": item["mark"], "r": 0}}}
                self._hold(state, task, WHOLE, "edited", "deleted", "deleted_there")
            return
        fields, logs, _ = self._local(doc, state, task) if here else ({}, [], {})
        if here and (fields or logs or task in state["held"]):
            state["held"].pop(task, None)
            self._hold(state, task, WHOLE, "edited", "deleted", "deleted_there")
            return
        if here:
            doc.remove(task)
        self._bury(state, task)

    @staticmethod
    def _bury(state, task):
        snap = state["snap"].pop(task)
        for part in ("held", "marks"):
            state[part].pop(task, None)
        if MARK in snap["f"]:
            state["buried"][snap["f"][MARK]["v"]] = {"task": task, "snap": snap}

    def _pull_absent(self, state, doc, task, item, snap):
        if snap is not None:       # deleted here, not yet agreed: the push decides, with this newer revision in view
            if item["rev"] > snap["rev"]:
                self._hold(state, task, WHOLE, "deleted", "edited", "edited_there")
                snap.update(rev=item["rev"], born=item["born"], f=item["fields"])
                snap["logs"].update({e["id"]: digest(e["v"]) for e in item["logs"]})
            return
        doc.add(task, {k: f["v"] for k, f in item["fields"].items()}, [e["v"] for e in item["logs"]])
        state["snap"][task] = {**copy.deepcopy(EMPTY), "f": item["fields"], "rev": item["rev"], "born": item["born"],
                               "logs": {e["id"]: digest(e["v"]) for e in item["logs"]}, "theirs": list(item["fields"])}
        state["marks"][task] = {WHOLE: {"at": self.clock()}}

    def _pull_fields(self, state, doc, task, item, snap):
        if snap.get("born", item["born"]) != item["born"]:
            # Deleted and brought back by a PC that may have known less: what the cloud lost is news again.
            # Every row is newer than the cursor then, so nothing is missing from item["logs"].
            ids = {e["id"] for e in item["logs"]}
            snap["f"] = {k: f for k, f in snap["f"].items() if k in item["fields"]}
            snap["logs"] = {i: d for i, d in snap["logs"].items() if i in ids}
        snap["born"] = item["born"]
        mine, _, _ = self._local(doc, state, task)
        held = state["held"].get(task, {})
        for name, field in item["fields"].items():
            was = snap["f"].get(name, {"v": ABSENT, "r": 0})
            if field["r"] <= was["r"]:
                continue
            snap["f"][name] = field
            snap["theirs"] = sorted({*snap["theirs"], name})
            if field["v"] == was["v"]:
                continue
            if name in held:
                held[name]["theirs"] = field["v"]
            elif name in mine and mine[name] != field["v"]:
                self._hold(state, task, name, mine[name], field["v"], "both_changed")
            elif name not in mine:
                state["marks"].setdefault(task, {})[name] = {"v": was["v"], "at": self.clock()}
                self._put(doc, task, name, field["v"])
        fresh = []
        _, unsent, _ = self._local(doc, state, task)
        for entry in item["logs"]:
            if entry["id"] in snap["logs"] or entry["id"] in snap["gone"]:
                continue
            if entry["v"] in unsent:       # already written here by a round that did not finish
                unsent.remove(entry["v"])
                snap["logs"][entry["id"]] = digest(entry["v"])
            else:
                fresh.append(entry)
        if fresh:
            doc.add_logs(task, [e["v"] for e in fresh])
            snap["logs"].update({e["id"]: digest(e["v"]) for e in fresh})
            state["marks"].setdefault(task, {}).setdefault("log", {}).update({e["id"]: {"v": e["v"], "at": self.clock()} for e in fresh})
        snap["rev"] = item["rev"]

    @staticmethod
    def _put(doc, task, name, value):
        if task == PROJECT:
            doc.set_project(name, value)
        elif name == "links":      # the file paths on this PC stay where they are
            here = [encode(v) for v in doc.task(task).get("links") or [] if not is_web(v)]
            links = ([] if value == ABSENT else value) + here
            doc.set(task, name, links or ABSENT)
        else:
            doc.set(task, name, value)

    # ---------- sending ----------
    def _push(self):
        for _ in range(1000):
            self._retry(self._identify)
            self._retry(self._notice)
            operations = self._operations()
            for operation in operations:
                self.state["outbox"] = [operation]
                self.save()
                self.hook("outbox")
                if self._send():          # a number changed, so everything after it has to be compared again
                    break
            else:
                if not any(op.get("more") for op in operations):
                    return
        raise Paused("busy")

    def _notice(self):
        """Settle what an old copy of the file undid, and holds the person already settled by editing."""
        text, doc = self.read()
        state = copy.deepcopy(self.state)
        for task in [t for t, h in state["held"].items() if h.get(WHOLE, {}).get("theirs") == "deleted" and t not in doc.ids]:
            self._bury(state, task)        # deleted on both sides now
        gone = [t for t in state["snap"] if t != PROJECT and t not in doc.ids and WHOLE not in state["held"].get(t, {})]
        for task in doc.ids:
            state["snap"].get(task, {}).pop("leaving", None)
        received = [t for t in gone if self._fresh(state["marks"].get(t, {}).get(WHOLE, {"at": 0})["at"])]
        confirmed = [t for t in gone if state["snap"][t].get("leaving")]
        if len(gone) - len(received) - len(confirmed) >= MANY_GONE:
            raise Paused(f"many_gone: {len(gone)}")
        for task in gone:
            if task in state["held"]:      # its fields were waiting for a choice when it was deleted
                state["held"][task] = {}
                self._hold(state, task, WHOLE, "deleted", "edited", "edited_there")
        for task in received:
            self._hold(state, task, WHOLE, "deleted", "edited", "maybe_old_copy")
        for task in [PROJECT, *doc.ids]:
            held, marks = state["held"].get(task, {}), state["marks"].get(task, {})
            if WHOLE in held and held[WHOLE]["mine"] == "deleted":
                held.clear()              # it is back in the file
            if task not in state["snap"] or WHOLE in held:
                continue
            fields, _, lost = self._local(doc, state, task)
            for name in [n for n in held if n not in fields]:
                del held[name]
            for name, value in fields.items():
                if name in held:
                    held[name]["mine"] = value
                elif name in marks and self._fresh(marks[name]["at"]) and marks[name]["v"] == value:
                    self._hold(state, task, name, value, state["snap"][task]["f"][name]["v"], "maybe_old_copy")
            snap = state["snap"][task]
            for entry, value in list(snap["logs"].items()):
                if lost[value] <= 0:
                    continue
                lost[value] -= 1
                mark = marks.get("log", {}).get(entry)
                if mark and self._fresh(mark["at"]):
                    doc.add_logs(task, [mark["v"]])
                else:
                    del snap["logs"][entry]
                    snap["gone"].append(entry)
            for value, count in lost.items():      # the ones that never left this PC
                if value in snap["old"] and count > 0:
                    snap["old"][value] = max(0, snap["old"][value] - count)
        state["held"] = {t: h for t, h in state["held"].items() if h}
        self.replace(text, doc, state)

    def _operations(self):
        _, doc = self.read()
        state, operations = self.state, []
        order = sorted(doc.ids, key=lambda t: (t in state["snap"] and not state["snap"][t].get("unsent"), len(t), t))
        for task in [PROJECT, *order]:
            snap, held = state["snap"].get(task), state["held"].get(task, {})
            if WHOLE in held:
                continue
            new = snap is None or snap.get("unsent")
            fields, logs, _ = self._local(doc, state, task)
            fields = {k: v for k, v in fields.items() if k not in held}
            if not (new or fields or logs):
                continue
            if self.secret(json.dumps([fields, logs], ensure_ascii=False)):
                self.blocked[task] = "secret"
                continue
            if not re.search(r"-\d+$", task) and task != PROJECT:
                self.blocked[task] = "number"
                continue
            operations.append(self._operation("create" if new else "update", task, fields, logs, snap or EMPTY))
        for task, snap in state["snap"].items():
            if task != PROJECT and task not in doc.ids and task not in state["held"] and not snap.get("unsent"):
                operations.append({"op": secrets.token_hex(8), "kind": "delete", "task": task, "rev": snap["rev"]})
        return operations

    def _operation(self, kind, task, fields, logs, snap):
        return {"op": secrets.token_hex(8), "kind": kind, "task": task, "set": fields,
                "base": {k: snap["f"].get(k, {"r": 0})["r"] for k in fields}, "more": len(logs) > LOGS_PER_COMMIT,
                "logs": [{"id": secrets.token_hex(8), "v": v} for v in logs[:LOGS_PER_COMMIT]]}

    def _send(self):
        """Deliver the first waiting operation, the same one again after a lost answer. True when a number changed."""
        operation = self.state["outbox"][0]
        task, kind = operation["task"], operation["kind"]
        try:
            result = self.gate.commit(self.state["unit"], self.state["device"], operation)
        except Refused as exc:
            if str(exc) == "no_project":      # sharing was ended from another PC
                raise Paused("closed") from exc
            self.blocked[task] = str(exc)
            self.state["outbox"].pop(0)
            self.save()
            return False
        self.hook("answer")
        if result["status"] == "taken":
            return self._retry(lambda: self._taken(task))
        state = copy.deepcopy(self.state)
        state["outbox"].pop(0)
        if result["status"] in ("deleted", "missing"):
            self._hold(state, task, WHOLE, "edited", "deleted", "deleted_there")
        elif result["status"] == "edited" and kind == "restore":     # brought back on both sides: merge field by field
            state["cursor"] = min(state["cursor"], result["born"] - 1)
        elif result["status"] == "edited":
            self._hold(state, task, WHOLE, "deleted", "edited", "edited_there")
            state["cursor"] = min(state["cursor"], result["born"] - 1)
        elif kind == "delete":
            self._bury(state, task)
        else:
            snap = state["snap"].setdefault(task, copy.deepcopy(EMPTY))
            snap.pop("unsent", None)
            if kind != "update":
                snap["born"] = result["born"]
            for name, value in operation["set"].items():
                if name in result["conflicts"]:
                    snap["f"][name] = result["conflicts"][name]
                    self._hold(state, task, name, value, result["conflicts"][name]["v"], "both_changed")
                else:
                    snap["f"][name] = {"v": value, "r": result.get("same", {}).get(name, result["rev"])}
                    snap["theirs"] = [n for n in snap["theirs"] if n != name]
                    state["marks"].get(task, {}).pop(name, None)
            snap["logs"].update({e["id"]: digest(e["v"]) for e in operation["logs"]})
            if result["was"] == snap["rev"]:      # otherwise there is something in between that this PC has not seen
                snap["rev"] = result["rev"]
        if result["status"] == "ok" and result.get("rev") == state["cursor"] + 1:      # nothing from another PC in between: no need to fetch it back
            state["cursor"] = result["rev"]
        self.state = state
        self.save()
        return False

    def _taken(self, task):
        text, doc = self.read()
        state = copy.deepcopy(self.state)
        state["outbox"].pop(0)
        if task in doc.ids:
            self._renumber(state, doc, task)
        self.replace(text, doc, state)
        return True

    # ---------- the person's choice ----------
    def shown(self):
        """What waits for a choice, each with a code for exactly these two sides."""
        if not self.state["held"]:
            return {}
        _, doc = self.read()
        return {t: {n: {**both, "code": self._code(doc, self.state, t, n)} for n, both in h.items()} for t, h in self.state["held"].items()}

    def _code(self, doc, state, task, name):
        both, here = state["held"][task][name], task == PROJECT or task in doc.ids
        if name == WHOLE:
            sides = [both["mine"], both["theirs"], encode(doc.task(task)) if here else None, state["snap"].get(task, EMPTY)["rev"]]
        else:
            sides = [self._local(doc, state, task)[0].get(name, both["mine"]) if here else None, both["theirs"]]
        return digest(sides)[:8]

    def resolve(self, task, name, choice, seen=None):
        """choice: "mine" or "theirs". `seen` is the code that was shown with it: when either side has changed since,
        nothing happens and the answer is False, because the choice would throw away a value nobody looked at."""
        self.recover()                    # writing over an unfinished journal would lose what it knows
        self._retry(self._identify)       # the number may belong to another task by now
        return self._retry(lambda: self._resolve(task, name, choice, seen))

    def _resolve(self, task, name, choice, seen):
        text, doc = self.read()
        state = copy.deepcopy(self.state)
        if name not in state["held"].get(task, {}) or (seen and seen != self._code(doc, state, task, name)):
            return False
        state["settled"] = None           # choosing "mine" leaves the file alone, but there is something to send
        held = state["held"][task].pop(name)
        if not state["held"][task]:
            del state["held"][task]
        marks = state["marks"].get(task, {})
        if name != WHOLE and task not in doc.ids and task != PROJECT:
            state["held"][task] = {}
            self._hold(state, task, WHOLE, "deleted", "edited", "edited_there")
        elif name != WHOLE:
            marks.pop(name, None)
            if choice == "theirs":
                self._put(doc, task, name, held["theirs"])
        elif held["mine"] == "deleted":
            marks.pop(WHOLE, None)
            if choice == "theirs":        # take the cloud's copy again, log included
                state["snap"].pop(task, None)
                state["cursor"] = 0
            else:
                state["snap"][task]["leaving"] = True      # confirmed one by one, so not a sign of a broken file
        elif choice == "theirs" or task not in doc.ids:
            if task in doc.ids:
                doc.remove(task)
            self._bury(state, task)
        else:                             # deleted there, wanted here: hand the whole task over again
            value = doc.task(task)
            snap = state["snap"][task]
            old, ids, logs = collections.Counter(snap["old"]), dict(snap["logs"]), []
            for entry in (encode(v) for v in value.get("log") or []):
                if old[digest(entry)] > 0:
                    old[digest(entry)] -= 1
                    continue
                known = next((i for i, d in ids.items() if d == digest(entry)), None)
                ids.pop(known, None)
                logs.append({"id": known or secrets.token_hex(8), "v": entry})
            operation = {**self._operation("restore", task, shared(value), [], EMPTY), "logs": logs[:LOGS_PER_COMMIT]}
            sent = {e["id"] for e in operation["logs"]}
            # born 0: if another PC brought it back first, none of this was accepted and all of it is compared again
            state["snap"][task] = {**copy.deepcopy(EMPTY), "born": 0, "old": snap["old"],
                                   "logs": {i: d for i, d in snap["logs"].items() if i in sent}}
            state["outbox"].append(operation)      # behind one whose answer may only have been lost
        self.replace(text, doc, state)
        return True
