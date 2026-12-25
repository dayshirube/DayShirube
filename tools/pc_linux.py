"""How this Linux is doing: failed services, waiting updates and listening ports (the WSL part of the PC screen).

Read-only and without administrator rights. The update count comes from the package lists that are already on this PC.
Anything that this Linux does not have (systemd, apt, ss) is reported as None.
"""
from __future__ import annotations

import datetime as dt
import os
from pathlib import Path
import re
import subprocess

APT_STAMPS = ("/var/lib/apt/periodic/update-success-stamp", "/var/lib/apt/periodic/update-stamp", "/var/lib/apt/lists")
LOCAL = re.compile(r"^(127\.|\[?::1\]?$|10\.255\.255\.254$)")   # the last one is the name server of WSL itself


def _run(*cmd: str) -> str | None:
    try:
        r = subprocess.run(cmd, capture_output=True, encoding="utf-8", errors="replace", timeout=15, stdin=subprocess.DEVNULL,
                           env={**os.environ, "LC_ALL": "C"})
    except (OSError, subprocess.TimeoutExpired):
        return None
    return r.stdout if r.returncode == 0 else None


def failed_services() -> list[str] | None:
    lists = [_run("systemctl", *scope, "--failed", "--no-legend", "--plain", "--no-pager") for scope in ((), ("--user",))]
    if all(x is None for x in lists):
        return None
    return [line.split()[0] for text in lists for line in (text or "").splitlines() if line.strip()]


def updates() -> dict | None:
    text = _run("apt", "list", "--upgradable")
    if text is None:
        return None
    rows = [line for line in text.splitlines() if "/" in line.split(" ")[0]]
    stamp = next((Path(p) for p in APT_STAMPS if Path(p).exists()), None)
    return {"count": len(rows), "security": sum("-security" in line.split(" ")[0] for line in rows),
            "checked": dt.datetime.fromtimestamp(stamp.stat().st_mtime).astimezone().isoformat(timespec="seconds") if stamp else None}


def ports() -> list[dict] | None:
    """[{port, name, open}]: `name` only for the person's own programs, `open` when not limited to this Linux."""
    text = _run("ss", "-ltnpH")
    if text is None:
        return None
    found: dict[int, dict] = {}
    for line in text.splitlines():
        cols = line.split()
        if len(cols) < 5:
            continue
        host, _, port = cols[3].rpartition(":")
        if not port.isdigit():
            continue
        name = re.search(r'"([^"]+)"', line)
        row = found.setdefault(int(port), {"port": int(port), "name": "", "open": False})
        row["name"] = row["name"] or (name[1] if name else "")
        row["open"] = row["open"] or not LOCAL.match(host)
    return [found[p] for p in sorted(found)]


def status() -> dict:
    return {"failed": failed_services(), "updates": updates(), "ports": ports()}
