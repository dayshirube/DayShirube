"""PC の状態の「AI・DayShirube が使っている分」: Claude Code・Codex（CLI）と DayShirube（serve）のプロセスを ps で集める。

  python3 tools/pc_ai.py          今の集計を出す

- macOS と Linux（WSL）共通（ps だけ。管理者の権限は要らない）。Windows 側のプロセス（デスクトップアプリなど）は見ない。
- まとまり: コマンドが claude / codex のプロセスと DayShirube の serve、それぞれの子孫（AI が動かしたシェル・テストなども含む）。
  入れ子（DayShirube のチャットが起こした Claude Code など）は、いちばん近い親のまとまりに数える。
- メモリは実メモリ（RSS）の合計。圧縮・共有の分は入らないので、アクティビティモニタの値より少なめのおよその値。
- CPU は macOS だけ（Linux の ps の %CPU は起動してからの平均で、今の負荷ではないため）。全コアを 100% とした値。
"""
from __future__ import annotations

import json
import os
import re
import subprocess
import sys

GROUPS = (
    ("Claude Code", re.compile(r"(^|/)claude(\s|$)|@anthropic-ai/claude-code|/ccd-cli/\d")),
    ("Codex", re.compile(r"(^|/)codex(\s|$)|@openai/codex")),
    ("DayShirube（serve）", re.compile(r"tasks\.py\s+serve(\s|$)")),
)


def usage() -> dict:
    out = subprocess.run(["ps", "axo", "pid=,ppid=,rss=,pcpu=,args="], check=True, capture_output=True, timeout=10,
                         encoding="utf-8", errors="replace", env={**os.environ, "LC_ALL": "C"}).stdout
    procs = {}
    for line in out.splitlines():
        m = re.match(r"\s*(\d+)\s+(\d+)\s+(\d+)\s+([\d.]+)\s+(.*)", line)
        if m:
            procs[int(m[1])] = {"ppid": int(m[2]), "rss": int(m[3]), "cpu": float(m[4]),
                                "own": next((n for n, pat in GROUPS if pat.search(m[5])), None)}

    def group(pid: int) -> str | None:
        seen = set()
        while pid in procs and pid not in seen:   # いちばん近い親（自分を含む）のまとまり
            if procs[pid]["own"]:
                return procs[pid]["own"]
            seen.add(pid)
            pid = procs[pid]["ppid"]
        return None
    me = os.getpid()
    mac, cores = sys.platform == "darwin", os.cpu_count() or 1
    acc = {n: {"n": n, "v": 0.0, "c": 0, "cpu": 0.0} for n, _ in GROUPS}
    for pid, p in procs.items():
        g = None if p["ppid"] == me else group(pid)   # この集計のために起こした ps は数えない
        if g:
            acc[g]["v"] += p["rss"] / 1024
            acc[g]["c"] += 1
            acc[g]["cpu"] += p["cpu"] / cores
    groups = [{"n": a["n"], "v": round(a["v"]), "c": a["c"], **({"cpu": round(a["cpu"], 1)} if mac else {})}
              for a in acc.values() if a["c"]]
    return {"groups": groups, "mem": sum(g["v"] for g in groups), "c": sum(g["c"] for g in groups)}


if __name__ == "__main__":
    print(json.dumps(usage(), ensure_ascii=False, indent=1))
