"""Is this Mac really awake? A sleeping Mac wakes for a few seconds many times a night (dark wake), and work that
starts then loses its connection each time the Mac goes back to sleep. Other systems always count as awake.
"""
from __future__ import annotations

import subprocess
import sys
import time

SETTLE = 45      # seconds between two looks that both found the Mac awake
FORGET = 150     # a longer gap means that it slept, or that nobody looked


def full_wake() -> bool:
    """False only when macOS says that it runs without graphics, as it does in a dark wake."""
    if sys.platform != "darwin":
        return True
    try:
        out = subprocess.run(["/usr/bin/pmset", "-g", "systemstate"], capture_output=True, text=True, timeout=5).stdout
    except (OSError, subprocess.SubprocessError):
        return True   # unknown must not stop the work for good
    line = next((x for x in out.splitlines() if "Capabilities" in x), "")
    return "CPU" not in line or "Graphics" in line


class Settled:
    """True once looks about a minute apart have both found the Mac awake: a notification can wake it fully for seconds."""

    def __init__(self, awake=full_wake, clock=time.time):
        self.awake, self.clock = awake, clock
        self.since = self.last = None

    def __call__(self) -> bool:
        now = self.clock()   # wall clock: it goes on while the Mac sleeps
        if not self.awake():
            self.since = None
            return False
        if self.since is None or not 0 <= now - self.last <= FORGET:
            self.since = now
        self.last = now
        return sys.platform != "darwin" or now - self.since >= SETTLE
