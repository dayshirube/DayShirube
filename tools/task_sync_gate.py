"""The way from this PC to the gateway for shared tasks, and one round over every project shared here.

Off until someone shares a project with `tasks.py task-sync`. What travels and how changes meet: docs/commands/task-sync.md.
"""
from __future__ import annotations

import json
import re
import time
import urllib.error
from pathlib import Path

import task_sync
from file_lock import exclusive
from task_sync import Paused, Refused

IN_USE_SECONDS = 60         # between two questions to the gateway while someone is at the PC
AWAY_SECONDS = 600
LOOK_SECONDS = 5            # between two looks at the files here, which cost nothing


class Offline(Exception):
    """No answer, or one that says nothing about the request. The same request is sent again later."""


class Stopped(Exception):
    """The gateway knows this PC but does not serve it: signed_out, no_plan, or off."""


class Gate:
    """`ask` sends one request body and returns the answer. The project list is fetched once per round."""

    def __init__(self, ask):
        self.ask, self._projects = ask, None

    def projects(self):
        if self._projects is None:
            self._projects = self.ask({"do": "projects"})["projects"]
        return self._projects

    def fresh(self):
        self._projects = None

    def news(self, project, since):
        if project not in self.projects():
            raise Refused("no_project")
        return self.projects()[project]["seq"] > since

    def pull(self, project, since):
        tasks, after, more = {}, since, True
        while more:
            page = self.ask({"do": "pull", "project": project, "since": since, "after": after})
            tasks |= {item["task"]: item for item in page["tasks"]}      # changed again between two pages: the later one has it all
            after, more = page["seq"], page["more"]
        return {"seq": after, "tasks": list(tasks.values())}

    def open(self, project, prefix, name, number):
        self.ask({"do": "open", "project": project, "prefix": prefix, "name": name, "number": number})
        self.fresh()

    def close(self, project):
        self.ask({"do": "close", "project": project})
        self.fresh()

    def reserve(self, project):
        return self.ask({"do": "reserve", "project": project})["numbers"]

    def commit(self, project, device, operation):
        return self.ask({"do": "commit", "project": project, "device": device, "op": operation})


def over_https(conf: dict) -> Gate:
    """The gateway this PC is linked to (cloud_link.load)."""
    import cloud_link

    def ask(body):
        try:
            return cloud_link._post(cloud_link.norm_url(conf["url"]) + "/sync/tasks", body, token=conf["token"], timeout=20)
        except urllib.error.HTTPError as exc:
            reason = {401: "signed_out", 402: "no_plan", 403: "signed_out", 404: "off"}.get(exc.code)
            if reason:
                raise Stopped(reason) from exc
            if exc.code == 413:
                raise Refused("too_large") from exc
            if exc.code == 409:
                try:
                    word = json.loads(exc.read() or b"{}").get("error")
                except (OSError, ValueError, AttributeError):
                    word = None
                if word:
                    raise Refused(str(word)) from exc
            raise Offline(str(exc.code)) from exc
        except (OSError, ValueError) as exc:
            raise Offline(type(exc).__name__) from exc
    return Gate(ask)


def looks_secret(text: str) -> bool:
    from secrets_vault import redact
    return redact(text) != text


class Shared:
    """The projects this workspace shares."""

    def __init__(self, workspace, gate, *, client=task_sync.Client, secret=looks_secret):
        self.workspace, self.gate = Path(workspace), gate
        self.folder = self.workspace / ".bridge/task-sync"
        self._client, self._secret = client, secret

    def names(self) -> list[str]:
        return sorted(p.stem for p in self.folder.glob("*.json"))

    def locked(self):
        return exclusive(self.folder / "round.lock")

    def file(self, project) -> Path:
        """Usually <id>.yaml, but a person may have named the file differently."""
        folder = self.workspace / "data/projects"
        usual = folder / f"{project}.yaml"
        for path in [usual, *sorted(folder.glob("*.yaml"))]:
            try:
                head = re.search(r"^id:\s*['\"]?([^'\"\s#]+)", path.read_text(encoding="utf-8"), re.M)
            except (OSError, UnicodeDecodeError):
                continue
            if head and head[1] == project:
                return path
        return usual

    def client(self, project):
        if not re.fullmatch(r"[\w-]{1,64}", project):       # it becomes part of a file name
            raise Paused("missing")
        return self._client(self.workspace, project, self.gate, file=self.file(project), secret=self._secret)

    def start(self, project):
        with self.locked():
            client = self.client(project)
            client.start()
            return client.sync()

    def join(self, project):
        if project not in self.gate.projects():
            raise Paused("not_shared")
        with self.locked():
            client = self.client(project)
            client.join()
            return client.sync()

    def leave(self, project):
        """Stop on this PC only. The file stays."""
        if project not in self.names():
            raise Paused("not_shared")
        with self.locked():
            for path in self.folder.glob(f"{project}.*"):
                path.unlink()

    def end(self, project):
        """Stop everywhere and have the gateway forget the project. Every PC keeps its file."""
        self.gate.close(project)
        if project in self.names():
            self.leave(project)

    def choose(self, project, task, name, choice, seen):
        """`seen` is the code shown next to the two values. `again` when they are no longer what the person saw."""
        with self.locked():
            client = self.client(project)
            if name not in client.state["held"].get(task, {}):
                raise Paused("nothing_to_choose")
            done = client.resolve(task, name, choice, seen)
            return {**client.sync(), "again": not done}

    def next_id(self, project):
        """The number for a task about to be added, or None for the usual "largest + 1"."""
        return self.client(project).next_id() if project in self.names() else None

    def round(self) -> dict:
        """Sync every shared project once. One that cannot go on does not stop the others."""
        result = {}
        with self.locked():
            self.gate.fresh()
            for project in self.names():
                before = self._stamp(project)
                try:
                    client = self.client(project)
                    done = client.sync()
                    result[project] = {"ok": True, "held": done["held"], "blocked": done["blocked"]}
                except Paused as exc:
                    result[project] = {"ok": False, "why": str(exc)}
                except Refused as exc:
                    result[project] = {"ok": False, "why": "closed" if str(exc) == "no_project" else str(exc)}
                except (Offline, Stopped) as exc:       # the same for every project
                    why = str(exc) if isinstance(exc, Stopped) else "offline"
                    result |= {p: {"ok": False, "why": why} for p in self.names() if p not in result}
                    break
                finally:
                    result.get(project, {})["changed"] = self._stamp(project) != before
        self._remember(result)
        return result

    def _stamp(self, project):
        try:
            stat = self.file(project).stat()
            return stat.st_mtime_ns, stat.st_size
        except OSError:
            return None

    def stamps(self):
        """Differs from last time when a shared file was saved."""
        return {p: self._stamp(p) for p in self.names()}

    def _remember(self, result):
        if result:
            task_sync.write(self.folder / "last-round", json.dumps({"at": int(time.time()), "projects": result}, ensure_ascii=False))

    def status(self) -> dict:
        try:
            return json.loads((self.folder / "last-round").read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return {}


def wait(shared: Shared, seen: dict, in_use, *, sleep=time.sleep, clock=time.monotonic) -> None:
    """Return when it is time for the next round: a file here was saved, or it has been long enough."""
    began = clock()
    while clock() - began < (IN_USE_SECONDS if in_use() else AWAY_SECONDS):
        sleep(LOOK_SECONDS)
        if shared.stamps() != seen:
            return
