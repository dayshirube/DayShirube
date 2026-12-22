"""Whether someone is looking at DayShirube on this PC right now.

The screen reports focus (POST /api/notify/presence). While it is in front, a chat reply already
shows an in-app toast, so the OS notification would be a duplicate and is skipped.
"""
import threading
import time

FRESH_SEC = 75   # the screen re-reports every 30 s while focused; a lost blur expires after this
_lock = threading.Lock()
_state = {"at": 0.0, "used": 0.0}


def report(active: bool, used: bool = False) -> dict:
    """active: the screen is in front. used: and someone touched it in the last minute."""
    with _lock:
        _state["at"] = time.monotonic() if active else 0.0
        if not active:
            _state["used"] = 0.0
        elif used:
            _state["used"] = _state["at"]
    return {"ok": True}


def screen_active() -> bool:
    with _lock:
        at = _state["at"]
    return bool(at) and time.monotonic() - at < FRESH_SEC


def at_desk() -> bool:
    """In front and recently used. A screen left open while the person is out does not count (tools/phone_waiting.py)."""
    with _lock:
        used = _state["used"]
    return bool(used) and time.monotonic() - used < FRESH_SEC
