"""Limit how many browser tests run at the same time on this computer, across chats, terminals and worktrees.

One verify.py already limits itself, but several AI chats that test side by side used to add up to 15 browsers and slow
down everything else. Each browser test now holds one of the files in tests/browser-slots while it runs.

- The lock belongs to the process, so the system frees it however a test ends. Nothing is written: a command sandbox
  that may only read this folder can take part.
- verify.py takes the slot itself, before the time limit of the test starts. A test started by hand takes it in
  tests/browser-launch.cjs through this file as a program: it says "ok" once it has a slot and holds it until its
  input closes.
- A slot that cannot be had (no fcntl on Windows, or a wait over MAX_WAIT) never stops a test: it runs without one.
"""
from __future__ import annotations

from contextlib import contextmanager
import os
from pathlib import Path
import random
import sys
import time

try:
    import fcntl
except ImportError:   # Windows
    fcntl = None

HERE = Path(__file__).resolve().parent
HELD = "DAYSHIRUBE_TEST_SLOT"   # set for a test whose starter holds the slot, and for what that test starts
LIMIT = max(2, min(6, (os.cpu_count() or 4) // 2))
MAX_WAIT = 600


def folder() -> Path:
    """The slots of the main checkout, so that its worktrees share them."""
    git = HERE.parent / ".git"
    if git.is_file():   # a worktree: "gitdir: <main>/.git/worktrees/<name>"
        main = Path(git.read_text(encoding="utf-8").partition("gitdir:")[2].strip()).parent.parent.parent / "tests/browser-slots"
        if main.is_dir():
            return main
    return HERE / "browser-slots"


def _try(paths: list[Path]) -> int | None:
    for path in paths:
        fd = os.open(path, os.O_RDONLY)
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
            return fd
        except BlockingIOError:
            os.close(fd)
        except BaseException:
            os.close(fd)
            raise
    return None


@contextmanager
def slot(say=lambda text: print(text, file=sys.stderr, flush=True)):
    fd = None
    if fcntl and not os.environ.get(HELD):
        try:
            paths = sorted(folder().iterdir())[:LIMIT]
            until, told = time.monotonic() + MAX_WAIT, False
            while paths and (fd := _try(paths)) is None:
                if time.monotonic() > until:
                    say("Browser tests: no free slot for a long time, going on without one.")
                    break
                if not told:
                    told = True
                    say(f"Browser tests: {len(paths)} are running on this computer, waiting for one to finish.")
                time.sleep(random.uniform(.2, .5))
        except OSError as error:
            say(f"Browser tests: running without a slot ({error}).")
    try:
        yield fd is not None
    finally:
        if fd is not None:
            os.close(fd)


if __name__ == "__main__":
    with slot():
        print("ok", flush=True)
        sys.stdin.read()
