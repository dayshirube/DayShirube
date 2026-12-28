"""Claude Code processes that outlive their reply because a background command is still running.

In print mode Claude Code does not exit while a background command (a dev server, say) runs, although the reply is
complete. The chat ends that reply and keeps the process here. The next message of the conversation goes to the same
process, so the command keeps running, and one command can be stopped without ending the conversation.
"""
from __future__ import annotations

import os
import signal
import subprocess
import threading

ARGS = ["--replay-user-messages"]   # the CLI repeats a message when it starts on it, so a reply is known to be the one to it
END_SECONDS = 5
# Whoever waits for these replies needs the result of the background command too, so they end with the process.
_WAITED_FOR = ("development", "bot_request", "bot_continuation", "request_batch", "routine_owner", "delegation_origin",
               "follow_origin", "stopped", "seg")

_lock = threading.Lock()
_live: dict[str, "Held"] = {}   # by the AI's session id


class Held:
    """One process. `follow` starts a reply to another message on it and returns the job id (None: it is closing)."""

    def __init__(self, proc, prompts, shells, fit: dict, follow):
        self.proc, self.prompts, self.shells, self.fit, self.follow = proc, prompts, shells, fit, follow
        self.session = self.native = None
        self.settled = False   # the reply is done and the process waits
        self.next = None       # the reply to a message that was sent while it waited, until its turn begins
        self.unread: set[str] = set()   # messages the CLI has not started on
        self.counted = 0.0     # the CLI reports the cost of the whole process with every reply

    def bind(self, session: str, native: str) -> None:
        self.session, self.native = session, native
        with _lock:
            _live[native] = self

    def release(self) -> None:
        with _lock:
            if _live.get(self.native) is self:
                del _live[self.native]

    def can_settle(self, job: dict) -> bool:
        """Only the commands listed on the screen are left. Background agents still belong to the reply."""
        tasks = self.prompts.task_ids
        return bool(tasks) and not self.unread and tasks <= set(self.shells.tasks) and not self.prompts.closed \
            and not any(job.get(key) for key in _WAITED_FOR)

    def cost(self, total) -> float | None:
        """The part of the process total that belongs to this reply."""
        if type(total) not in (int, float):
            return total
        part, self.counted = max(0.0, total - self.counted), max(self.counted, total)
        return part

    def apps(self) -> list[dict]:
        since = self.shells.since
        return [{"session": self.session, "id": key, "desc": desc, "at": since.get(key)}
                for key, desc in list(self.shells.running.items())]

    def stop_app(self, key: str) -> bool:
        task = next((task for task, k in list(self.shells.tasks.items()) if k == key), None)
        return bool(task) and self.prompts.stop_task(task)

    def end(self) -> None:
        """Stop the process and its commands. Two processes must never write to one conversation."""
        try:
            os.killpg(self.proc.pid, signal.SIGTERM)
        except (OSError, AttributeError):   # Windows has no process groups
            self.proc.terminate()
        try:
            self.proc.wait(END_SECONDS)
        except subprocess.TimeoutExpired:
            self.proc.kill()
            self.proc.wait(END_SECONDS)
        self.release()


def find(native: str | None) -> Held | None:
    with _lock:
        held = _live.get(native) if native else None
    return held if held and held.proc.poll() is None else None


def _all() -> list[Held]:
    with _lock:
        return [held for held in _live.values() if held.proc.poll() is None]


def apps() -> list[dict]:
    """Background commands of every conversation, for the screen."""
    return [app for held in _all() for app in held.apps()]


def stop_app(session: str, key: str) -> None:
    for held in _all():
        if held.session == session and any(app["id"] == key for app in held.apps()):
            if held.stop_app(key):
                return
            raise ValueError("この作業は、ここからは止められませんでした。会話を止めると一緒に止まります")
    raise ValueError("この作業はもう終わっています")


def end_waiting() -> None:
    """Before the server restarts: nobody could reach these processes afterwards."""
    for held in _all():
        if held.settled:
            held.end()
