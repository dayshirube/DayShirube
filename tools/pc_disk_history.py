"""Local free space samples, independent of the much more expensive folder survey."""
from __future__ import annotations

import json
import os
from pathlib import Path
import time

GB = 1024 * 1024  # Same KiB units as the disk tab and OS notifications
LOW = 50 * GB
RECOVERY = 5 * GB
DAYS = 30


class History:
    def __init__(self, survey: Path):
        self.file = survey.with_name(survey.stem + "-history.json")

    def load(self, now: int) -> dict:
        try:
            data = json.loads(self.file.read_text(encoding="utf-8"))
            recent = [[at, free] for at, free in data["samples"]
                      if now - DAYS * 86400 < at <= now and type(free) is int and free >= 0]
            return {"samples": recent, "low": bool(recent and data.get("low"))}
        except (OSError, ValueError, TypeError, KeyError):
            return {"samples": [], "low": False}

    def record(self, disk: dict, weekly: dict | None = None) -> dict | None:
        now = int(time.time())
        data = self.load(now)
        free = disk["free"]
        # Replace samples from repeated restarts within the same hour.
        data["samples"] = [s for s in data["samples"] if s[0] // 3600 != now // 3600]
        data["samples"].append([now, free])
        event = weekly
        if free < LOW:
            event = None if data["low"] else {"reason": "low", "free": free, "grown": 0}
            data["low"] = True
        elif free >= LOW + RECOVERY:
            data["low"] = False
        elif data["low"] and weekly and weekly["reason"] == "low":
            event = None
        tmp = self.file.with_suffix(".tmp")
        tmp.write_text(json.dumps(data), encoding="utf-8")
        os.replace(tmp, self.file)
        return event

    def view(self, current: dict) -> dict:
        now = int(time.time())
        return {"samples": self.load(now)["samples"], "days": DAYS, "limit": LOW,
                "at": now, "free": current["free"], "total": current["total"]}
