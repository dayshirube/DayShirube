"""PC の状態の「見張る」: 数十秒のあいだ CPU を数秒おきに測り、推移と、その間に重かったプロセスを返す。

  python3 tools/pc_watch.py [秒]      見張って結果を出す（既定 30 秒）

- 「取り直す」は押した瞬間の 1 秒しか測らないので、ファンが回る・重くなる瞬間を逃しやすい。それを補う。
- 測るプロセスは 1 つだけ起こす（macOS は top、Windows は PowerShell の Get-Counter を 1 回。Linux reads /proc and starts none）。測るあいだ待ってから、まとめて返す。
- 値は全コアを 100% としたもの。同じ名前のプロセスは合計。何も保存しない。
"""
from __future__ import annotations

import datetime as dt
import json
import os
import re
import subprocess
import sys
from collections import Counter

import wsl_env

INTERVAL = 3
SECONDS = (15, 30, 60)

PS_WATCH = r"""
$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$n = [Environment]::ProcessorCount
$sets = Get-Counter '\Processor(_Total)\% Processor Time', '\Process(*)\% Processor Time' -SampleInterval __I__ -MaxSamples __M__
$series = @(); $sum = @{}; $peak = @{}
foreach ($set in $sets) {
  $cur = @{}
  foreach ($s in $set.CounterSamples) {
    if ($s.Path -like '*\processor(_total)\% processor time') { $series += [math]::Round($s.CookedValue, 1); continue }
    $k = ($s.InstanceName -replace '#\d+$', '')
    if ($k -in '_total', 'idle') { continue }
    $cur[$k] = [double]$cur[$k] + $s.CookedValue / $n
  }
  foreach ($k in $cur.Keys) { $sum[$k] = [double]$sum[$k] + $cur[$k]; if ($cur[$k] -gt [double]$peak[$k]) { $peak[$k] = $cur[$k] } }
}
$top = $sum.GetEnumerator() | Sort-Object Value -Descending | Select-Object -First 8 | ForEach-Object { @{ n = $_.Key; sum = [math]::Round($_.Value, 1); peak = [math]::Round([double]$peak[$_.Key], 1) } }
@{ series = @($series); top = @($top) } | ConvertTo-Json -Compress -Depth 4
"""


def _mac(samples: int) -> tuple[list[float], Counter, Counter]:
    cores = os.cpu_count() or 1
    out = subprocess.run(["/usr/bin/top", "-l", str(samples + 1), "-s", str(INTERVAL), "-n", "40", "-o", "cpu", "-stats", "pid,cpu,command"],
                         check=True, capture_output=True, timeout=samples * INTERVAL + 30,
                         encoding="utf-8", errors="replace", env={**os.environ, "LC_ALL": "C"}).stdout
    series, total, peak = [], Counter(), Counter()
    for block in out.split("CPU usage:")[2:]:   # 最初の回は起動してからの平均なので捨てる
        idle = re.search(r"([\d.]+)% idle", block.splitlines()[0])
        if idle is None:
            continue
        series.append(round(100 - float(idle[1]), 1))
        cur = Counter()
        for line in block.splitlines():
            row = re.fullmatch(r"\s*\d+\s+([\d.]+)\s+(.+?)\s*", line)
            if row and row[2] != "top":
                cur[row[2]] += float(row[1]) / cores
        for name, v in cur.items():
            total[name] += v
            peak[name] = max(peak[name], v)
    return series, total, peak


def _win(samples: int) -> tuple[list[float], Counter, Counter]:
    import installed_apps
    r = installed_apps.ps_json(PS_WATCH.replace("__I__", str(INTERVAL)).replace("__M__", str(samples)), timeout=samples * INTERVAL + 60)
    top = r.get("top") or []
    top = [top] if isinstance(top, dict) else top
    series = r.get("series") or []
    series = series if isinstance(series, list) else [series]
    return [float(v) for v in series], Counter({x["n"]: x["sum"] for x in top}), Counter({x["n"]: x["peak"] for x in top})


def watch(seconds: int = 30) -> dict:
    if seconds not in SECONDS:
        raise ValueError(f"見張る長さは {'・'.join(map(str, SECONDS))} 秒のどれかです")
    samples = seconds // INTERVAL
    if wsl_env.native_linux():
        import pc_health_linux
        series, total, peak = pc_health_linux.watch(samples, INTERVAL)
    else:
        series, total, peak = (_mac if sys.platform == "darwin" else _win)(samples)
    if not series:
        raise ValueError("CPU の測定値を読み取れませんでした")
    n = len(series)
    top = [{"n": name, "avg": round(v / n, 1), "peak": round(peak[name], 1)} for name, v in total.most_common(8) if peak[name] >= 0.5]
    return {"at": dt.datetime.now().isoformat(timespec="seconds"), "seconds": seconds, "interval": INTERVAL,
            "series": series, "avg": round(sum(series) / n, 1), "peak": max(series), "top": top}


if __name__ == "__main__":
    print(json.dumps(watch(int(sys.argv[1]) if len(sys.argv) > 1 else 30), ensure_ascii=False, indent=1))
