"""Locate Git without triggering the macOS developer tools installer."""
from __future__ import annotations

import os
import shutil
import subprocess
import sys
from pathlib import Path


def find() -> str | None:
    git = shutil.which("git")
    if not git or sys.platform != "darwin":
        return git
    stub = Path("/usr/bin/git")
    try:
        if Path(git).resolve() != stub:
            return git
        selected = subprocess.run(["/usr/bin/xcode-select", "-p"], capture_output=True,
                                  text=True, timeout=5)
        directory = Path(selected.stdout.strip())
        if selected.returncode or not directory.is_absolute():
            return None
        tool = (directory / "usr/bin/git").resolve()
        if tool != stub and tool.is_file() and os.access(tool, os.X_OK):
            return str(tool)
    except (OSError, RuntimeError, subprocess.SubprocessError):
        pass
    return None


def require() -> str:
    git = find()
    if git is None:
        raise FileNotFoundError("Git is unavailable")
    return git
