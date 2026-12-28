"""The desktop session of a Linux PC, for a server that systemd started.

The service can start before the desktop has told systemd about its display, and a running process never learns it later.
Without it no window opens, so ensure() asks systemd again right before something is opened.
"""
from __future__ import annotations

import os
import subprocess

import wsl_env

DISPLAYS = ("DISPLAY", "WAYLAND_DISPLAY")
NAMES = {*DISPLAYS, "XAUTHORITY", "DBUS_SESSION_BUS_ADDRESS", "XDG_CURRENT_DESKTOP", "XDG_SESSION_TYPE", "XDG_DATA_DIRS"}


def ensure() -> None:
    if not wsl_env.native_linux() or any(os.environ.get(n) for n in DISPLAYS):
        return
    try:
        out = subprocess.run(["systemctl", "--user", "show-environment"], capture_output=True, encoding="utf-8", errors="replace",
                             stdin=subprocess.DEVNULL, timeout=5).stdout
    except (OSError, subprocess.TimeoutExpired):
        return
    for name, _, value in (line.partition("=") for line in out.splitlines()):
        if name in NAMES and value and not value.startswith("$'"):   # systemd writes unusual characters as $'…'
            os.environ.setdefault(name, value)
