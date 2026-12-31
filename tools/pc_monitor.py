"""Optional Windows (native or around WSL), desktop Linux and macOS load sampling while the local server is running."""
from __future__ import annotations

from contextlib import closing
import json
import logging
import os
from pathlib import Path
import sqlite3
import sys
import threading
import time

import wsl_env

INTERVAL = 30
MAX_GAP = 45
CPU_HIGH = 85
CPU_RECOVERED = 75
HOURS = (1, 6, 24)
ELEVATED = {"warn", "critical"}
LOG = logging.getLogger(__name__)
SCHEMA = """
CREATE TABLE IF NOT EXISTS settings (id INTEGER PRIMARY KEY CHECK (id = 1), enabled_at REAL);
CREATE TABLE IF NOT EXISTS samples (
    at REAL PRIMARY KEY, cpu REAL NOT NULL, pressure TEXT, swap REAL,
    active INTEGER NOT NULL, event TEXT, memory_pct REAL, wsl_pct REAL, apps TEXT
);
"""


def sample() -> dict:
    if sys.platform == "win32":
        import pc_monitor_windows
        return pc_monitor_windows.sample()
    if wsl_env.is_wsl():
        import pc_monitor_wsl
        return pc_monitor_wsl.sample()
    if wsl_env.native_linux():
        import pc_monitor_linux
        return pc_monitor_linux.sample()
    import pc_apps_mac
    import pc_health_mac

    memory = pc_health_mac._memory()
    pressure = memory.get("pressure")
    cpu = pc_health_mac._cpu(os.cpu_count() or 1)
    return {
        "at": time.time(), "cpu": cpu["cpu"], "pressure": pressure,
        "swap": memory.get("swap_used"), "top_cpu": cpu["top_cpu"][:5],
        "top_mem": cpu["top_mem"][:5] if pressure in ELEVATED else [],
        "apps": pc_apps_mac.by_app(cpu["_rows"], rough="_note" in cpu),
    }


class Monitor:
    def __init__(self, folder: Path, notify):
        self.wsl = wsl_env.is_wsl()
        # None is macOS, which reports its memory pressure instead of a percentage
        self.platform = "wsl" if self.wsl else "windows" if sys.platform == "win32" else "linux" if wsl_env.native_linux() else None
        self.path = folder / (f"pc-monitor-{self.platform}.sqlite3" if self.platform else "pc-monitor.sqlite3")
        self.notify = notify
        self.lock = threading.Lock()
        self.wake = threading.Event()
        self.error = False

    def connect(self):
        db = sqlite3.connect(self.path)
        db.row_factory = sqlite3.Row
        return closing(db)

    def set_enabled(self, enabled: bool) -> None:
        with self.lock:
            self.path.parent.mkdir(parents=True, exist_ok=True)
            with self.connect() as db, db:
                db.executescript(SCHEMA)
                if enabled != (self.enabled_at(db) is not None):
                    db.execute("INSERT OR REPLACE INTO settings VALUES (1, ?)", (time.time() if enabled else None,))
            self.error = False
        self.wake.set()

    @staticmethod
    def enabled_at(db) -> float | None:
        row = db.execute("SELECT enabled_at FROM settings WHERE id = 1").fetchone()
        return row["enabled_at"] if row else None

    @staticmethod
    def has_apps(db) -> bool:
        """A history file from before apps were recorded has no such column until the next sample."""
        return any(row["name"] == "apps" for row in db.execute("PRAGMA table_info(samples)"))

    def read_apps(self, db, at: float) -> dict | None:
        row = db.execute("SELECT apps FROM samples WHERE at = ?", (at,)).fetchone() if self.has_apps(db) else None
        return json.loads(row["apps"]) if row and row["apps"] else None

    def apps(self, at: float) -> dict:
        """Memory and CPU per app at the time of one sample (None: not recorded)."""
        if not self.path.is_file():
            return {"at": at, "apps": None}
        with self.lock, self.connect() as db:
            return {"at": at, "apps": self.read_apps(db, at)}

    def view(self, hours: int, event_at: float | None = None) -> dict:
        if hours not in HOURS:
            raise ValueError("Unsupported history range")
        end = time.time()
        span = hours * 3600
        oldest = end - max(HOURS) * 3600
        start = end - span
        out = {"enabled": False, "sample_error": self.error, "start": start, "end": end, "samples": [], "events": []}
        if self.platform:
            out["platform"] = self.platform
        if not self.path.is_file():
            return out
        with self.lock, self.connect() as db:
            out["enabled"] = self.enabled_at(db) is not None
            if event_at is not None and oldest <= event_at <= end and db.execute(
                "SELECT 1 FROM samples WHERE at = ? AND event IS NOT NULL", (event_at,)
            ).fetchone():
                out["start"] = start = max(oldest, min(start, event_at - span / 2))
                out["end"] = end = start + span
            else:
                event_at = None
            columns = "at, cpu, pressure, swap, event" + ", memory_pct" * bool(self.platform) + ", wsl_pct" * self.wsl   # not apps: too much for a day
            for row in db.execute(f"SELECT {columns} FROM samples WHERE at BETWEEN ? AND ? ORDER BY at", (start, end)):
                values = [row["at"], row["cpu"], row["pressure"], row["swap"]]
                if self.platform:
                    values.append(row["memory_pct"])
                if self.wsl:
                    values.append(row["wsl_pct"])
                out["samples"].append(values)
                if row["event"]:
                    out["events"].append({"at": row["at"], **json.loads(row["event"])})
            if not self.platform and out["samples"]:   # of the sample that the screen shows first
                out["apps"] = self.read_apps(db, event_at or out["samples"][-1][0])
        return out

    def record(self, db, current, enabled_at):
        at = current["at"]
        recent = db.execute(
            "SELECT at, cpu, pressure, active FROM samples WHERE at >= ? AND at < ? ORDER BY at DESC LIMIT 2",
            (max(enabled_at, at - 2 * MAX_GAP), at),
        ).fetchall()
        active = bool(recent and at - recent[0]["at"] <= MAX_GAP and recent[0]["active"])
        event = None
        if len(recent) == 2 and at - recent[0]["at"] <= MAX_GAP and recent[0]["at"] - recent[1]["at"] <= MAX_GAP:
            window = [current, *recent]
            high_cpu = all(row["cpu"] >= CPU_HIGH for row in window)
            high_memory = all(row["pressure"] in ELEVATED for row in window)
            if active:
                active = not all(row["cpu"] < CPU_RECOVERED and row["pressure"] not in ELEVATED for row in window)
            elif high_cpu or high_memory:
                active = True
                event = {
                    "reason": "both" if high_cpu and high_memory else "cpu" if high_cpu else "memory",
                    "cpu": current["cpu"], "peak_cpu": max(row["cpu"] for row in window),
                    "pressure": current["pressure"], "swap": current["swap"],
                    "top_cpu": current["top_cpu"], "top_mem": current["top_mem"],
                }
                if self.platform:
                    event["memory_pct"] = current["memory_pct"]
                if self.wsl:
                    import pc_monitor_wsl
                    event["wsl_pct"] = current["wsl_pct"]
                    event["inside"] = pc_monitor_wsl.is_inside(event)
        with db:
            if not self.has_apps(db):
                db.execute("ALTER TABLE samples ADD COLUMN apps TEXT")
            db.execute("INSERT INTO samples (at, cpu, pressure, swap, active, event) VALUES (?, ?, ?, ?, ?, ?)",
                       (at, current["cpu"], current["pressure"], current["swap"], active, json.dumps(event) if event else None))
            if self.platform:
                db.execute("UPDATE samples SET memory_pct = ? WHERE at = ?", (current["memory_pct"], at))
            if current.get("apps"):
                db.execute("UPDATE samples SET apps = ? WHERE at = ?", (json.dumps(current["apps"], ensure_ascii=False), at))
            if self.wsl:
                db.execute("UPDATE samples SET wsl_pct = ? WHERE at = ?", (current["wsl_pct"], at))
            db.execute("DELETE FROM samples WHERE at < ?", (at - max(HOURS) * 3600,))
        return {"at": at, **event} if event else None

    def tick(self):
        if not self.path.is_file():
            return
        with self.lock, self.connect() as db:
            enabled_at = self.enabled_at(db)
            if enabled_at is None:
                with db:
                    db.execute("DELETE FROM samples WHERE at < ?", (time.time() - max(HOURS) * 3600,))
                if self.wsl:
                    import pc_monitor_wsl
                    pc_monitor_wsl.close()   # nothing is left running on Windows while monitoring is off
                return
        current = sample()
        with self.lock, self.connect() as db:
            if self.enabled_at(db) != enabled_at:
                return
            event = self.record(db, current, enabled_at)
            self.error = False
        if event:
            if self.platform:
                if self.wsl:
                    import pc_monitor_wsl
                    event.update(pc_monitor_wsl.processes(event))
                elif self.platform == "linux":
                    import pc_monitor_linux
                    event.update(pc_monitor_linux.processes())
                else:
                    import pc_monitor_windows
                    event.update(pc_monitor_windows.processes())
                with self.lock, self.connect() as db, db:
                    db.execute("UPDATE samples SET event = ? WHERE at = ?", (json.dumps(event), event["at"]))
                    if self.enabled_at(db) != enabled_at:
                        return
            self.notify(event)

    def run(self, active=lambda: True):
        while True:
            self.wake.clear()
            started = time.monotonic()
            try:
                if active():
                    self.tick()
            except Exception:  # an unexpected error must not end the thread and stop all recording
                if not self.error:
                    LOG.warning("PC load monitoring failed", exc_info=True)
                self.error = True
            self.wake.wait(max(0, INTERVAL - (time.monotonic() - started)))
