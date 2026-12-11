"""Whether someone is looking at DayShirube on this PC right now.

The screen reports focus (POST /api/notify/presence). While it is in front, a chat reply already
shows an in-app toast, so the OS notification would be a duplicate and is skipped.
"""
import threading
import time

FRESH_SEC = 75   # the screen re-reports every 30 s while focused; a lost blur expires after this
_lock = threading.Lock()
_state = {"at": 0.0}


def report(active: bool) -> dict:
    with _lock:
        _state["at"] = time.monotonic() if active else 0.0
    return {"ok": True}


def screen_active() -> bool:
    with _lock:
        at = _state["at"]
    return bool(at) and time.monotonic() - at < FRESH_SEC
