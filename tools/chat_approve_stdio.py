"""Carry Claude Code's permission questions over its own input and output (`--permission-prompt-tool stdio`).

No MCP server is involved, so approval cards also work where a company policy only lets listed MCP servers run.
Claude Code writes a `control_request` line and waits; the answer goes back as a `control_response` line.
"""
from __future__ import annotations

import json
import threading

ARGS = ["--permission-prompt-tool", "stdio"]
HOLD_SECONDS = 10 * 60   # how long a finished reply keeps the input open for its background tasks
NEXT_TURN_SECONDS = 30   # after the last background task ended, how long to wait for the turn it starts
TOLD_LATER_SECONDS = 3   # a task that ended during the reply: its turn starts right after the result, or never


class Prompts:
    """The questions of one process. Closing the input ends the CLI, and it can no longer ask after that.
    approvals: None when the CLI denies instead of asking; the input is then only kept for background tasks."""

    def __init__(self, approvals, stdin):
        self.approvals, self.stdin = approvals, stdin
        self.lock = threading.Lock()   # answers come from several threads
        self.closed = False
        self.cancelled: set[str] = set()
        self.asking: set[str] = set()   # questions whose answer has not been written yet
        self.tasks = False      # background tasks are running
        self.task_ids: set[str] = set()
        self.requests = 0
        self.ended = False      # a background task ended during this reply, and the AI may not have been told yet
        self.holding = False    # the reply ended, and the input stays open for background tasks
        self.timer: threading.Timer | None = None

    def handle(self, j: dict) -> bool:
        """Look at one output line. True when it belongs to this exchange and nobody else needs it."""
        kind = j.get("type")
        if kind == "control_request":
            self._question(j)
            return True
        if kind == "control_cancel_request":
            rid = str(j.get("request_id"))
            self.cancelled.add(rid)
            if self.approvals is not None:
                self.approvals.cancel(rid)
            return True
        if kind == "control_response":
            return True
        if kind == "system" and j.get("subtype") == "background_tasks_changed":
            self.task_ids = {str(task.get("task_id")) for task in j.get("tasks") or []}
            running = bool(self.task_ids)
            self.ended = self.ended or self.tasks and not running
            self.tasks = running
            if self.holding and not self.tasks:
                self._close_after(NEXT_TURN_SECONDS)
        elif self.holding and not j.get("parent_tool_use_id") and (
                kind in ("assistant", "stream_event") or kind == "system" and j.get("subtype") == "init"):
            self.holding = self.ended = False   # the next turn began; its result decides again
            self._stop_timer()
        return False

    def result(self) -> None:
        """The reply ended. A background task can start another turn, which may ask again."""
        if self.tasks:
            self.holding = True
            self._close_after(HOLD_SECONDS)
        elif self.ended:
            self.holding = True
            self._close_after(TOLD_LATER_SECONDS)
        else:
            self.close()

    def wait(self) -> None:
        """The reply is done and the process stays for its background commands (chat_held.py), which the CLI ends in time."""
        self.holding = True
        self._stop_timer()

    def resume(self) -> bool:
        """Another message is about to be written. False when the input has closed."""
        self.holding = self.ended = False
        self._stop_timer()
        with self.lock:
            return not self.closed

    def say(self, line: str) -> bool:
        return self._write(line)

    def stop_task(self, task: str) -> bool:
        self.requests += 1
        return self._write(json.dumps({"type": "control_request", "request_id": f"stop-{self.requests}",
                                       "request": {"subtype": "stop_task", "task_id": task}}) + "\n")

    def close(self) -> None:
        self._stop_timer()
        with self.lock:
            self.closed = True
            try:
                self.stdin.close()
            except (OSError, ValueError):
                pass

    def _stop_timer(self) -> None:
        if self.timer:
            self.timer.cancel()
            self.timer = None

    def _close_after(self, seconds: float) -> None:
        self._stop_timer()
        self.timer = timer = threading.Timer(seconds, lambda: self._time_up(timer, seconds))
        timer.daemon = True
        timer.start()

    def _time_up(self, timer: threading.Timer, seconds: float) -> None:
        if self.timer is not timer or not self.holding:
            return
        if self.asking:   # somebody may still answer the card, or the answer is on its way
            self._close_after(seconds)
        else:
            self.close()

    def _question(self, j: dict) -> None:
        rid, ask = str(j.get("request_id")), j.get("request") or {}
        name, inp = ask.get("tool_name"), ask.get("input")
        if self.closed:
            return   # the CLI has already refused it
        if self.approvals is None or ask.get("subtype") != "can_use_tool" or not isinstance(name, str) or not isinstance(inp, dict):
            self._send(rid, {"subtype": "error", "error": "unsupported"})
            return
        self.asking.add(rid)
        threading.Thread(target=self._ask, args=(rid, name, inp), daemon=True).start()

    def _ask(self, rid: str, name: str, inp: dict) -> None:
        try:
            try:
                response = {"subtype": "success", "response": self.approvals.request(name, inp, rid=rid)}
            except Exception as ex:   # without an answer the CLI would wait forever
                response = {"subtype": "error", "error": f"{type(ex).__name__}: {ex}"[:300]}
            if rid not in self.cancelled:
                self._send(rid, response)
        finally:
            self.asking.discard(rid)

    def _send(self, rid: str, response: dict) -> None:
        self._write(json.dumps({"type": "control_response", "response": {**response, "request_id": rid}}, ensure_ascii=False) + "\n")

    def _write(self, line: str) -> bool:
        with self.lock:
            if self.closed:
                return False
            try:
                self.stdin.write(line)
                self.stdin.flush()
            except (OSError, ValueError):
                return False   # the CLI stopped
            return True
