"""The WSL distribution name, for processes that systemd started.

An interactive WSL shell has WSL_DISTRO_NAME, but a systemd service (tools/autostart.sh) does not, so paths copied from
the screen and the sign-in terminal would treat the PC as plain Linux. ensure() fills it in once, at start-up.
"""
from __future__ import annotations

import os
import re
import subprocess
import sys


def native_linux() -> bool:
    """A Linux PC of its own, where no Windows program can be reached."""
    return sys.platform.startswith("linux") and not is_wsl()


def is_wsl() -> bool:
    return sys.platform == "linux" and "microsoft" in os.uname().release.lower()


def distro() -> str | None:
    """The name in \\\\wsl.localhost\\<name>\\ (\\\\wsl$\\ on older Windows), or None when it cannot be told."""
    try:
        root = subprocess.run(["wslpath", "-w", "/"], capture_output=True, text=True, timeout=5).stdout.strip()
    except (OSError, subprocess.TimeoutExpired):
        return None
    m = re.match(r"\\\\wsl(?:\.localhost|\$)\\([^\\]+)", root, re.I)
    return m.group(1) if m else None


def ensure() -> None:
    if is_wsl() and not os.environ.get("WSL_DISTRO_NAME"):
        name = distro()
        if name:
            os.environ["WSL_DISTRO_NAME"] = name
