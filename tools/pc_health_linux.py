"""How a desktop Linux is doing, for the PC screen (tools/pc_health.py). WSL is not included: it is shown as part of its Windows PC.

Read-only and without administrator rights: /proc, /sys, and pc_linux.py for services, updates and ports. CPU values are a share of all cores.
"""
from __future__ import annotations

from collections import Counter
import datetime as dt
import os
from pathlib import Path
import shutil
import subprocess
import time

POWER = Path("/sys/class/power_supply")
AUTOSTART = "autostart"
CPU_HIGH = 50
MEMORY_HIGH = 0.9


def _cpu() -> tuple[int, int, dict[tuple[int, str], int]]:
    """(idle, total, {(pid, start time): (name, ticks)}) since the PC started."""
    values = [int(x) for x in Path("/proc/stat").read_text().split("\n", 1)[0].split()[1:9]]
    procs = {}
    for folder in Path("/proc").iterdir():
        if folder.name.isdigit():
            try:
                text = (folder / "stat").read_text(errors="replace")
            except OSError:   # it ended while we were reading
                continue
            name, rest = text[text.index("(") + 1:text.rindex(")")], text[text.rindex(")") + 2:].split()
            procs[int(folder.name), rest[19]] = (name, int(rest[11]) + int(rest[12]))
    return values[3] + values[4], sum(values), procs


def _load(before, after) -> tuple[float, Counter]:
    total = max(1, after[1] - before[1])
    used = Counter()
    for key, (name, ticks) in after[2].items():
        if (spent := ticks - before[2].get(key, (name, 0))[1]) > 0:
            used[name] += 100 * spent / total
    return round(100 * (1 - (after[0] - before[0]) / total), 1), used


def _memory() -> tuple[Counter, Counter]:
    """({name: MB}, {name: number of processes})"""
    size, count, page = Counter(), Counter(), os.sysconf("SC_PAGE_SIZE")
    for folder in Path("/proc").iterdir():
        if folder.name.isdigit():
            try:
                resident = int((folder / "statm").read_text().split()[1])
                name = (folder / "comm").read_text(errors="replace").strip()
            except OSError:
                continue
            if resident:   # kernel threads have none
                size[name] += resident * page / 1024 ** 2
                count[name] += 1
    return size, count


def _battery() -> dict | None:
    for folder in sorted(POWER.glob("BAT*")):
        try:
            state = (folder / "status").read_text().strip()
            return {"charge": int((folder / "capacity").read_text()), "status": 1 if state == "Discharging" else 2}   # the codes of Win32_Battery
        except (OSError, ValueError):
            continue
    return None


def _advice(w: dict) -> list[dict]:
    import pc_health
    out = []
    if w["cpu"] >= CPU_HIGH:
        top = (w["top_cpu"] or [{"n": "?", "v": 0}])[0]
        out.append({"level": "warn", "text": f"CPU の負荷が高い（{w['cpu']:.0f}%）。いちばん使っているのは {top['n']}（{top['v']}%）"})
    if 1 - w["mem_free"] / w["mem_total"] >= MEMORY_HIGH:
        out.append({"level": "warn", "text": f"メモリの空きが少ない（{w['mem_free']}GB）"})
    return out + pc_health.common_advice(w, "linux")


def status() -> dict:
    import pc_ai
    import pc_linux
    from pc_monitor_wsl import meminfo
    before = _cpu()
    time.sleep(1)
    cpu, used = _load(before, _cpu())
    size, count = _memory()
    names = {n for n, _ in [*used.most_common(10), *size.most_common(10)]}
    mem, disk, gb = meminfo(), shutil.disk_usage(Path.home()), 1024 ** 3
    w = {"cores": os.cpu_count(), "cpu": cpu,
         "top_cpu": [{"n": n, "v": round(v, 1)} for n, v in used.most_common() if n in names],
         "top_mem": [{"n": n, "v": round(v), "c": count[n]} for n, v in size.most_common() if n in names],
         "mem_total": round(mem["MemTotal"], 1), "mem_free": round(mem["MemAvailable"], 1),
         "swap_used": round(mem["SwapTotal"] - mem["SwapFree"], 1),
         "disk_total": round(disk.total / gb, 1), "disk_free": round(disk.free / gb, 1),
         "uptime_days": round(float(Path("/proc/uptime").read_text().split()[0]) / 86400, 1), "battery": _battery()}
    errors, ai = [], None
    try:
        ai = pc_ai.usage()
    except (OSError, subprocess.SubprocessError) as ex:
        errors.append(f"AI・DayShirube: {ex}")
    return {"platform": "linux", "load_monitor": True, "fetched_at": dt.datetime.now().isoformat(timespec="seconds"), "linux": w, "ai": ai,
            "health": pc_linux.status(), "advice": _advice(w), "errors": errors}


def watch(samples: int, interval: int) -> tuple[list[float], Counter, Counter]:
    """For pc_watch.py: (CPU of each sample, sum by process name, peak by process name)."""
    series, total, peak = [], Counter(), Counter()
    before = _cpu()
    for _ in range(samples):
        time.sleep(interval)
        after = _cpu()
        cpu, used = _load(before, after)
        series.append(cpu)
        for name, v in used.items():
            total[name] += v
            peak[name] = max(peak[name], v)
        before = after
    return series, total, peak


def startup() -> list[dict]:
    """What starts at sign-in: the autostart entries of the desktop and the services that the person enabled."""
    import linux_apps
    home = Path(os.environ.get("XDG_CONFIG_HOME") or Path.home() / ".config")
    shared = [Path(p) for p in (os.environ.get("XDG_CONFIG_DIRS") or "/etc/xdg").split(":") if p]
    out, seen = [], set()
    for base in (home, *shared):
        for file in sorted((base / AUTOSTART).glob("*.desktop")):
            if file.name in seen:   # the file in the home folder replaces the system one
                continue
            seen.add(file.name)
            try:
                entry = linux_apps.read_entry(file)
            except OSError:
                continue
            off = entry.get("Hidden", "").lower() == "true" or entry.get("X-GNOME-Autostart-enabled", "").lower() == "false"
            out.append({"n": linux_apps.local_name(entry) or file.stem, "label": file.name, "detail": entry.get("Exec", ""),
                        "kind": "autostart", "disabled": off, "running": None})
    from pc_linux import _run
    units = _run("systemctl", "--user", "list-unit-files", "--type=service", "--state=enabled", "--no-legend", "--plain", "--no-pager")
    for line in (units or "").splitlines():
        if name := (line.split() or [""])[0]:
            out.append({"n": name.removesuffix(".service"), "label": name, "detail": name, "kind": "systemd",
                        "running": _run("systemctl", "--user", "is-active", name) is not None})
    return out
