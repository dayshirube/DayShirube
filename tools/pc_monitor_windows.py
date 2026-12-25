"""Read native Windows CPU and physical memory without launching a sampler process."""
from __future__ import annotations

import ctypes as C
from ctypes import wintypes as W
import logging
import subprocess
import time

MEMORY_HIGH = 85
MEMORY_CRITICAL = 95
_LOG = logging.getLogger(__name__)


class MemoryStatus(C.Structure):
    _fields_ = [
        ("length", W.DWORD), ("load", W.DWORD), ("total_physical", C.c_ulonglong),
        ("available_physical", C.c_ulonglong), ("total_pagefile", C.c_ulonglong),
        ("available_pagefile", C.c_ulonglong), ("total_virtual", C.c_ulonglong),
        ("available_virtual", C.c_ulonglong), ("available_extended_virtual", C.c_ulonglong),
    ]


def _cpu_times(get_times):
    idle, kernel, user = W.FILETIME(), W.FILETIME(), W.FILETIME()
    if not get_times(C.byref(idle), C.byref(kernel), C.byref(user)):
        raise C.WinError(C.get_last_error())
    times = [(row.dwHighDateTime << 32) + row.dwLowDateTime for row in (idle, kernel, user)]
    return times[0], times[1] + times[2]  # Kernel time already includes idle time.


def sample() -> dict:
    kernel = C.WinDLL("kernel32", use_last_error=True)
    get_times = kernel.GetSystemTimes
    get_times.argtypes = [C.POINTER(W.FILETIME)] * 3
    get_times.restype = W.BOOL
    get_memory = kernel.GlobalMemoryStatusEx
    get_memory.argtypes = [C.POINTER(MemoryStatus)]
    get_memory.restype = W.BOOL
    start_idle, start_total = _cpu_times(get_times)
    time.sleep(0.5)
    idle, total = _cpu_times(get_times)
    elapsed = total - start_total
    if elapsed <= 0:
        raise OSError("Windows CPU counters did not advance")
    memory = MemoryStatus(length=C.sizeof(MemoryStatus))
    if not get_memory(C.byref(memory)):
        raise C.WinError(C.get_last_error())
    percent = memory.load
    return {
        "at": time.time(), "cpu": round(max(0, min(100, 100 * (1 - (idle - start_idle) / elapsed))), 1),
        "pressure": "critical" if percent >= MEMORY_CRITICAL else "warn" if percent >= MEMORY_HIGH else "normal",
        "memory_pct": percent, "swap": None, "top_cpu": [], "top_mem": [],
    }


_PROCESS_SNAPSHOT = r"""
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$cores = [Environment]::ProcessorCount
$processes = Get-CimInstance Win32_PerfFormattedData_PerfProc_Process | Where-Object Name -NotIn '_Total', 'Idle'
$groups = $processes | Group-Object { $_.Name -replace '#\d+$', '' }
$cpu = foreach ($g in $groups) {
    @{ n = $g.Name; v = [Math]::Round(($g.Group | Measure-Object PercentProcessorTime -Sum).Sum / $cores, 1) }
}
$memory = foreach ($g in $groups) {
    @{ n = $g.Name; v = [Math]::Round(($g.Group | Measure-Object WorkingSet -Sum).Sum / 1MB) }
}
@{
    top_cpu = @($cpu | Sort-Object { $_.v } -Descending | Select-Object -First 5)
    top_mem = @($memory | Sort-Object { $_.v } -Descending | Select-Object -First 5)
} | ConvertTo-Json -Compress -Depth 4
"""


def processes(timeout: int = 8) -> dict:
    """Measure process totals only when sustained load is detected."""
    import installed_apps
    try:
        return installed_apps.ps_json(_PROCESS_SNAPSHOT, timeout=timeout) or {}
    except (OSError, ValueError, RuntimeError, subprocess.TimeoutExpired):
        _LOG.debug("Could not read the Windows process snapshot", exc_info=True)
        return {}
