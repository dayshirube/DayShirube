"""Load of the Windows PC and of WSL, sampled from inside WSL (tools/pc_monitor.py).

Starting PowerShell for every sample would be a load of its own. One hidden PowerShell stays open instead and answers
each line on its input with raw counters, in about 2 ms. It ends when its input closes, so it never outlives the server.
"""
from __future__ import annotations

import base64
import os
from pathlib import Path
import re
import select
import subprocess
import time

from pc_monitor_windows import MEMORY_CRITICAL, MEMORY_HIGH, processes as windows_processes
from windows_host import POWERSHELL

WSL_HIGH = 90        # a small limit is normal in .wslconfig, so WSL may fill up more than Windows
START_SECONDS = 20   # Add-Type compiles on a busy PC
ANSWER_SECONDS = 5
FRESH = 45           # CPU is the average since the last sample, unless that was too long ago

_SCRIPT = r"""
$ErrorActionPreference = 'Stop'
Add-Type -Namespace BridgePc -Name Load -MemberDefinition @'
[StructLayout(LayoutKind.Sequential)] public struct Mem { public uint length; public uint load; public ulong a, b, c, d, e, f, g; }
[DllImport("kernel32.dll")] public static extern bool GetSystemTimes(out long idle, out long kernel, out long user);
[DllImport("kernel32.dll")] public static extern bool GlobalMemoryStatusEx(ref Mem m);
'@
$m = New-Object BridgePc.Load+Mem
$m.length = [Runtime.InteropServices.Marshal]::SizeOf($m)
$i = [long]0; $k = [long]0; $u = [long]0
while ($null -ne [Console]::In.ReadLine()) {
  if (-not [BridgePc.Load]::GetSystemTimes([ref]$i, [ref]$k, [ref]$u)) { exit 1 }
  if (-not [BridgePc.Load]::GlobalMemoryStatusEx([ref]$m)) { exit 1 }
  [Console]::Out.WriteLine("$i $($k + $u) $($m.load)")
}
"""


def meminfo() -> dict[str, float]:
    """/proc/meminfo in GB."""
    out = {}
    for line in Path("/proc/meminfo").read_text().splitlines():
        key, _, value = line.partition(":")
        out[key] = int(value.split()[0]) / 1024 / 1024
    return out


def memory_pct(mem: dict[str, float]) -> int:
    return round(100 * (1 - mem["MemAvailable"] / mem["MemTotal"]))


class Sampler:
    def __init__(self):
        self.proc: subprocess.Popen | None = None
        self.last: tuple[float, int, int] | None = None

    def close(self) -> None:
        proc, self.proc, self.last = self.proc, None, None
        if proc is None:
            return
        proc.stdin.close()
        try:
            proc.wait(2)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.wait()
        proc.stdout.close()

    def _counters(self) -> tuple[int, int, int]:
        """(idle, total, memory load in percent)"""
        wait = ANSWER_SECONDS
        if self.proc is None or self.proc.poll() is not None:
            self.close()
            encoded = base64.b64encode(_SCRIPT.encode("utf-16-le")).decode()
            self.proc = subprocess.Popen([POWERSHELL, "-NoProfile", "-NonInteractive", "-EncodedCommand", encoded], bufsize=0,
                                         stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, cwd="/mnt/c")
            wait = START_SECONDS
        try:
            self.proc.stdin.write(b"\n")
            line, end = b"", time.monotonic() + wait
            while not line.endswith(b"\n"):
                if not select.select([self.proc.stdout], [], [], max(0, end - time.monotonic()))[0]:
                    raise OSError("The Windows load reader did not answer in time")
                part = os.read(self.proc.stdout.fileno(), 256)
                if not part:
                    raise OSError("The Windows load reader ended")
                line += part
            m = re.fullmatch(rb"(\d+) (\d+) (\d+)\s*", line)
            if not m:
                raise OSError("The Windows load reader gave an unexpected answer")
        except OSError:
            self.close()   # a late answer must not be taken for the next one
            raise
        return int(m[1]), int(m[2]), int(m[3])

    def sample(self) -> dict:
        now = time.monotonic()
        if self.last is None or now - self.last[0] > FRESH:
            idle, total, _ = self._counters()
            self.last = (now, idle, total)
            time.sleep(0.5)
        idle, total, load = self._counters()
        _, idle_before, total_before = self.last
        self.last = (time.monotonic(), idle, total)
        if total <= total_before:
            raise OSError("Windows CPU counters did not advance")
        cpu = 100 * (1 - (idle - idle_before) / (total - total_before))
        mem = meminfo()
        inside = memory_pct(mem)
        return {
            "at": time.time(), "cpu": round(max(0, min(100, cpu)), 1),
            "pressure": "critical" if max(load, inside) >= MEMORY_CRITICAL else "warn" if load >= MEMORY_HIGH or inside >= WSL_HIGH else "normal",
            "memory_pct": load, "wsl_pct": inside, "swap": round(mem.get("SwapTotal", 0) - mem.get("SwapFree", 0), 2), "top_cpu": [], "top_mem": [],
        }


_SAMPLER = Sampler()
sample = _SAMPLER.sample
close = _SAMPLER.close


def is_inside(event: dict) -> bool:
    """Is the memory short inside WSL while Windows itself still has room?"""
    return event["reason"] in ("memory", "both") and event["memory_pct"] < MEMORY_HIGH


def processes(event: dict) -> dict:
    """The largest processes at the time of the event: those of Linux when WSL is what ran short."""
    found = windows_processes(timeout=25)   # the first query after a while takes about 8 seconds from WSL
    if is_inside(event):
        from pc_ai import GROUPS
        sizes: dict[str, int] = {}
        r = subprocess.run(["ps", "-eo", "rss=,comm:32=,args="], capture_output=True, encoding="utf-8", errors="replace", timeout=10)
        for line in r.stdout.splitlines():
            kb, _, rest = line.strip().partition(" ")
            if kb.isdigit():   # an AI may run under a version number instead of a name
                name = next((n for n, pattern in GROUPS if pattern.search(rest[33:])), rest[:32].strip())
                sizes[name] = sizes.get(name, 0) + int(kb)
        found["top_mem"] = [{"n": n, "v": round(kb / 1024)} for n, kb in sorted(sizes.items(), key=lambda x: -x[1])[:5]]
    return found
