"""Process-local build coordination for Node package managers run by desktop AI sessions."""
from __future__ import annotations

import os
from pathlib import Path
import subprocess
import time


def environment(env):
    script = Path(__file__).resolve().with_suffix(".cjs").as_posix()
    options = env.get("NODE_OPTIONS", "")
    if script in options or not Path(script).is_file():
        return env
    return {**env, "NODE_OPTIONS": (options + ' --require="' + script + '"').strip()}


def busy():
    import ctypes
    from pc_monitor_windows import _cpu_times
    get_times = ctypes.WinDLL("kernel32", use_last_error=True).GetSystemTimes
    idle, total = _cpu_times(get_times)
    time.sleep(0.15)
    idle2, total2 = _cpu_times(get_times)
    return total2 > total and (idle2 - idle) / (total2 - total) < 0.15


def configure(kwargs):
    """Never change the priority of the desktop server or another running process."""
    if os.name != "nt" or not kwargs.get("env"):
        return
    kwargs["env"] = environment(kwargs["env"])
    flags = kwargs.get("creationflags", 0)
    if not flags & (subprocess.HIGH_PRIORITY_CLASS | subprocess.IDLE_PRIORITY_CLASS | subprocess.NORMAL_PRIORITY_CLASS |
                    subprocess.REALTIME_PRIORITY_CLASS | subprocess.BELOW_NORMAL_PRIORITY_CLASS | subprocess.ABOVE_NORMAL_PRIORITY_CLASS):
        try:
            if busy():
                kwargs["creationflags"] = flags | subprocess.BELOW_NORMAL_PRIORITY_CLASS
        except OSError:
            pass
