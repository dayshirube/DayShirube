"""One short-lived, single-use Codex connection for a local voice conversation."""
from contextlib import contextmanager
import json
from pathlib import Path
import tempfile
import threading
import time
import uuid

import ai_history
import chat_watch
import codex_chat
import journal_owner
import protected_files

_lock = threading.Lock()
_pending = None
TTL = 30


def _policy(root, cwd, env):
    owner = journal_owner.enabled(root)
    if owner:
        journal_owner.check_tree(root)
    home = Path(env.get("CODEX_HOME") or Path.home() / ".codex")
    stamps = []
    for path in (home / "config.toml", home / "auth.json", cwd / ".codex/config.toml", journal_owner.marker(root)):
        try:
            st = path.stat()
            stamps.append((st.st_ino, st.st_mtime_ns, st.st_size))
        except FileNotFoundError:
            stamps.append(None)
    return owner, stamps, protected_files.codex_access(root) if owner else None


class Connection:
    def __init__(self, root, cwd, argv, env, sandbox):
        self.ticket = uuid.uuid4().hex
        self.job = uuid.uuid4().hex[:12]
        self.segment = uuid.uuid4().hex
        self.root, self.cwd, self.argv, self.sandbox = root, cwd, argv, sandbox
        self.env = {**env, "DAYSHIRUBE_CHAT_JOB": self.job, ai_history.SEGMENT: self.segment}
        self.env[chat_watch.ENV] = str(chat_watch.folder(root / ".bridge", self.job))
        self.deadline = time.monotonic() + TTL
        self.proc = self.stderr = None
        self.ready = False

    def prepare(self):
        try:
            self.policy = _policy(self.root, self.cwd, self.env)
            self.stderr = tempfile.TemporaryFile()
            proc = codex_chat.launch(self.root, self.argv, self.cwd, self.env, self.stderr, self.sandbox, screen=True)
            with _lock:
                self.proc = proc
                if _pending is not self:
                    return
            codex_chat.initialize(proc, proc.guard)
            # No thread, model request, history or user input before submission.
            reply = json.loads(proc.stdout.readline())
            if reply.get("id") != 1 or "result" not in reply or reply.get("error"):
                return
            codex_chat._send(proc, method="initialized")
            with _lock:
                self.ready = _pending is self
        except Exception:
            # A failed optimization must not prevent a normal chat submission.
            pass
        finally:
            if not self.ready:
                cancel(self.ticket)
                self.close()

    def close(self):
        if self.proc:
            stop(self.proc)
            codex_chat._close(self.proc)
            self.proc = None
        if self.stderr:
            self.stderr.close()

    def use(self, root, cwd, argv, env, sandbox):
        if (time.monotonic() >= self.deadline or self.proc.poll() is not None or
                (root, cwd, argv, env, sandbox) != (self.root, self.cwd, self.argv, self.env, self.sandbox)):
            return None
        try:
            if _policy(root, cwd, env) != self.policy:
                return None
        except Exception:
            return None
        proc, self.proc = self.proc, None
        proc.voice_stderr, self.stderr = self.stderr, None
        return proc


def stop(proc):
    if proc and proc.poll() is None:
        try:
            proc.kill()
        except OSError:
            pass


def begin(root, cwd, argv, env, sandbox):
    global _pending
    with _lock:
        if _pending is not None:
            return None
        item = _pending = Connection(root, cwd, argv, env, sandbox)
    timer = threading.Timer(TTL, cancel, args=(item.ticket,))
    timer.daemon = True
    timer.start()
    threading.Thread(target=item.prepare, daemon=True).start()
    return item.ticket


def _take(ticket):
    global _pending
    with _lock:
        if not _pending or _pending.ticket != ticket:
            return None
        item, _pending = _pending, None
        if item.ready:
            return item
        # Unblock the handshake. The preparing thread owns cleanup until ready.
        stop(item.proc)
        return None


def cancel(ticket):
    item = _take(ticket)
    if item:
        item.close()


@contextmanager
def claim(ticket):
    item = _take(ticket) if ticket else None
    try:
        yield item
    finally:
        if item:
            item.close()
