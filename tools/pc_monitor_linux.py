"""Load of a desktop Linux, for the load history (tools/pc_monitor.py). WSL has its own: pc_monitor_wsl.py."""
from __future__ import annotations

import time

from pc_health import _cpu_ticks
from pc_monitor_windows import MEMORY_CRITICAL
from pc_monitor_wsl import FRESH, WSL_HIGH as MEMORY_HIGH, meminfo, memory_pct

_LAST: list[tuple[float, int, int]] = []


def sample() -> dict:
    now = time.monotonic()
    if not _LAST or now - _LAST[0][0] > FRESH:   # otherwise CPU is the average since the last sample
        _LAST[:] = [(now, *_cpu_ticks())]
        time.sleep(0.5)
    idle, total = _cpu_ticks()
    _, idle_before, total_before = _LAST[0]
    _LAST[:] = [(time.monotonic(), idle, total)]
    if total <= total_before:
        raise OSError("Linux CPU counters did not advance")
    mem = meminfo()
    used = memory_pct(mem)
    cpu = 100 * (1 - (idle - idle_before) / (total - total_before))
    return {"at": time.time(), "cpu": round(max(0, min(100, cpu)), 1),
            "pressure": "critical" if used >= MEMORY_CRITICAL else "warn" if used >= MEMORY_HIGH else "normal",
            "memory_pct": used, "swap": round(mem.get("SwapTotal", 0) - mem.get("SwapFree", 0), 2), "top_cpu": [], "top_mem": []}


def processes() -> dict:
    """The largest processes, read only when sustained load is detected."""
    import pc_health_linux as health
    before = health._cpu()
    time.sleep(1)
    used = health._load(before, health._cpu())[1]
    size, _ = health._memory()
    return {"top_cpu": [{"n": n, "v": round(v, 1)} for n, v in used.most_common(5)],
            "top_mem": [{"n": n, "v": round(v)} for n, v in size.most_common(5)]}
