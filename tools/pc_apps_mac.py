"""Memory and CPU per app (macOS) for the load history (pc_monitor.py), with what each app is made of.

- A process counts for the app that is responsible for it, as in the privacy settings of macOS: the WebKit processes that
  draw a page, and the commands and browsers an app starts, belong to that app although their own path is elsewhere.
- No other command is started and no permission is needed: libSystem answers from memory, so this can run every 30 seconds.
"""
from __future__ import annotations

import ctypes
import os
import re
import struct

from pc_running_mac import _app_of

KEEP = 8        # apps kept per sample, by memory
BUSY = 5        # percent of all cores: such an app is kept too, whatever its memory
PARTS = 4       # processes named per app
MACOS = "macOS"
SYSTEM = ("/System/", "/usr/", "/sbin/", "/bin/", "/Library/Apple/")
CLAUDE = re.compile(r"/claude(-code)?/(versions/)?\d+\.\d+")   # Claude Code may run under its version number
FOOTPRINT = 72  # offset of ri_phys_footprint in rusage_info_v0 (sys/resource.h)


class _System:
    """What libSystem knows about a process. Every answer is empty where it does not (another OS, a process that ended)."""

    def __init__(self):
        lib = ctypes.CDLL(None) if os.name == "posix" else None
        self._owner = getattr(lib, "responsibility_get_pid_responsible_for_pid", None)
        self._path = getattr(lib, "proc_pidpath", None)
        self._usage = getattr(lib, "proc_pid_rusage", None)

    def owner(self, pid: int) -> int:
        found = self._owner(pid) if self._owner else 0
        return found if found > 0 else pid

    def path(self, pid: int) -> str:
        if not self._path:
            return ""
        buffer = ctypes.create_string_buffer(4096)
        return os.fsdecode(buffer.value) if self._path(pid, buffer, len(buffer)) > 0 else ""

    def footprint(self, pid: int) -> float | None:
        """Memory in MB as Activity Monitor counts it. Only for processes of the same user."""
        buffer = ctypes.create_string_buffer(512)
        if not self._usage or self._usage(pid, 0, buffer) != 0:
            return None
        return struct.unpack_from("<Q", buffer.raw, FOOTPRINT)[0] / 1024 ** 2


def _app_name(path: str) -> str | None:
    app = _app_of(path)
    return os.path.basename(app)[:-4] if app else None


def _part_name(path: str, name: str) -> str:
    if CLAUDE.search(path):
        return "Claude Code"
    return (os.path.basename(path) or name).removeprefix("com.apple.")


def by_app(rows: list[dict], rough: bool = False, system: _System | None = None) -> dict:
    """rows: the processes that were measured [{pid, cpu, mem (MB), n}] -> {rows: [{n, v, cpu, c, parts}], rest, rough}.
    rough: the memory in rows is only resident memory (ps), so it is read again where that is allowed."""
    system = system or _System()
    paths: dict[int, str] = {}

    def path(pid: int) -> str:
        if pid not in paths:
            paths[pid] = system.path(pid)
        return paths[pid]

    # The server itself may run without an app around it, as a bare Python: it is DayShirube all the same.
    me = system.owner(os.getpid())
    bare = _app_name(path(me)) in (None, "Python")
    apps: dict[str, dict] = {}
    for row in rows:
        pid, name = row["pid"], row.get("n") or "?"
        owner = system.owner(pid)
        of = path(owner) or path(pid)
        if owner == me and bare:
            app = "DayShirube"
        else:
            app = _app_name(of) or (MACOS if pid == 0 or of.startswith(SYSTEM) else os.path.basename(of) or name)
        mem = row["mem"]
        if rough:
            exact = system.footprint(pid)
            mem = mem if exact is None else exact
        entry = apps.setdefault(app, {"v": 0.0, "cpu": 0.0, "c": 0, "parts": {}})
        part = entry["parts"].setdefault(_part_name(path(pid), name), [0.0, 0])
        entry["v"] += mem
        entry["cpu"] += row["cpu"]
        entry["c"] += 1
        part[0] += mem
        part[1] += 1
    order = sorted(apps, key=lambda n: -apps[n]["v"])
    busy = sorted((n for n in order[KEEP:] if apps[n]["cpu"] >= BUSY), key=lambda n: -apps[n]["cpu"])[:2]
    kept = order[:KEEP] + busy
    rest = [apps[n] for n in order if n not in kept]
    out = {"rows": [{
        "n": n, "v": round(apps[n]["v"]), "cpu": round(apps[n]["cpu"], 1), "c": apps[n]["c"],
        "parts": [{"n": p, "v": round(v), "c": c} for p, (v, c) in
                  sorted(apps[n]["parts"].items(), key=lambda x: -x[1][0])[:PARTS] if v >= 0.5],
    } for n in kept]}
    if rest:
        out["rest"] = {"apps": len(rest), "v": round(sum(a["v"] for a in rest)), "cpu": round(sum(a["cpu"] for a in rest), 1)}
    if rough:
        out["rough"] = True
    return out
