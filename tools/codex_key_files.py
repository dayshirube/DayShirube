"""Ask on the approval card before a Codex command reads a key file (.env, private keys; tools/key_files.py).

codex_key_hook.py asks this module before every command of the AI. The conversation remembers allowed files in the same
place as a Claude chat (chat_outside.Guard). harness.ChatGuard still stops the reply when the hook did not see a command.
"""
from __future__ import annotations

from pathlib import Path
import shlex
import threading

import key_files

SEEN_WAIT = 5   # seconds: Codex may report a command before its hook has reached us


class Asker:
    """One Codex process. Until bind() it leaves every command to ChatGuard."""

    def __init__(self):
        self.approvals = self.guard = None
        self.message = ""
        self._seen: set[Path] = set()
        self._asked: dict[str, set[str]] = {}   # command -> names on its card
        self._changed = threading.Condition()

    def bind(self, approvals, guard, message: str) -> None:
        """guard: chat_outside.Guard, which knows what this conversation already allows."""
        approvals.outside = guard
        self.message, self.guard, self.approvals = message, guard, approvals

    def hook(self, event: dict) -> dict:
        """Answer one PreToolUse event: {} lets the command go on to Codex's own checks."""
        if self.approvals is None or event.get("tool_name") != "Bash":
            return {}
        given = event.get("tool_input")
        command = str((given if isinstance(given, dict) else {}).get("command") or "")
        cwd = str(event.get("cwd") or self.guard.cwd)
        self.guard.cwd = cwd
        self.guard.native = self.guard.native or str(event.get("session_id") or "")
        touched = key_files.touched("Bash", {"command": command}, cwd)
        if not touched:
            return {}
        spoken = key_files.allowed_in(self.message)
        ask = any(path.name not in spoken for path in self.guard.key_files("Bash", {"command": command}))
        with self._changed:
            self._seen.update(touched)
            if ask:
                self._asked[command] = {path.name for path in touched}
            self._changed.notify_all()
        if not ask:
            return {}
        answer = self.approvals.request("Bash", {"command": command, "cwd": cwd})
        if answer["behavior"] == "allow":
            return {}
        return {"hookSpecificOutput": {"hookEventName": "PreToolUse", "permissionDecision": "deny",
                                       "permissionDecisionReason": answer["message"]}}

    def saw(self, files: list[Path], command: str) -> bool:
        """Whether the hook judged this command, which it holds until the person answers.

        Compares whole paths: the folder a command runs in may differ from the one the hook was told, and an allowed
        .env must not let the one of another folder through. A command that had a card of its own is fine either way."""
        if self.approvals is None:
            return False
        try:
            inner = shlex.split(command)[-1]   # /bin/zsh -lc '<command>'
        except (ValueError, IndexError):
            inner = command
        names = {path.name for path in files}

        def judged():
            return self._seen.issuperset(files) or any(names <= self._asked.get(c, set()) for c in (command, inner))

        with self._changed:
            return self._changed.wait_for(judged, SEEN_WAIT)
