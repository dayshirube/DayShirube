"""macOS の CPU・メモリ（プレッシャー・圧縮・スワップ）・熱・ディスク・起動してからの日数・電源（低電力モード・バッテリーの劣化）を、標準コマンドで読み取る。管理者の権限は要らない。
低電力モードの切り替え（set_low_power）だけは pmset に管理者の権限が要るので、macOS のパスワードの確認を出して行う。"""
from __future__ import annotations

import datetime as dt
import os
import re
import shutil
import subprocess
import time
from collections import Counter
from pathlib import Path

from pc_health import common_advice

PRESSURE = {1: "normal", 2: "warn", 4: "critical"}   # kern.memorystatus_vm_pressure_level
LOW_POWER_FLAG = {"ac": "-c", "battery": "-b"}   # pmset の電源ごとの指定（電源アダプタ・バッテリー）


def _read(*args: str) -> str:
    result = subprocess.run(args, check=True, capture_output=True, timeout=10,
                            encoding="utf-8", errors="replace", env={**os.environ, "LC_ALL": "C"})
    return result.stdout


def _summarize(cores: int, cpu_total: float, procs: list[tuple[int, float, float | None, str]]) -> dict:
    """procs: [(pid, cpu% of one core, memory MB or None, name)] -> totals per process name."""
    usage, memory, counts, rows = Counter(), Counter(), Counter(), []
    for pid, cpu, mb, name in procs:
        usage[name] += cpu / cores
        if mb is not None:
            memory[name] += mb
            counts[name] += 1
        rows.append({"pid": pid, "cpu": cpu / cores, "mem": mb or 0.0, "n": name})
    return {"cpu": round(cpu_total, 1),
            "top_cpu": [{"n": n, "v": round(v, 1)} for n, v in usage.most_common(10) if v >= 0.05],
            "top_mem": [{"n": n, "v": round(v), "c": counts[n]} for n, v in memory.most_common(10) if v >= 0.5],
            "_rows": rows}


def _cpu_top(cores: int, limit: int = 99999) -> dict:
    output = _read("/usr/bin/top", "-l", "2", "-s", "1", "-F", "-n", str(limit), "-o", "cpu",
                   "-stats", "pid,cpu,mem,command")
    samples = output.split("CPU usage:")
    if len(samples) < 3:
        raise ValueError("CPU の測定値を読み取れませんでした")
    idle = re.search(r"([\d.]+)% idle", samples[-1].splitlines()[0])
    if idle is None:
        raise ValueError("CPU の使用率を読み取れませんでした")
    units = {u: 1024 ** i / 1024 ** 2 for i, u in enumerate("BKMGT")}
    procs = []
    for line in samples[-1].splitlines():
        row = re.fullmatch(r"\s*(\d+)\s+([\d.]+)\s+(\S+)\s+(.+?)\s*", line)
        if row is None or row[4] == "top":
            continue
        pid, cpu, mem, name = row.groups()
        size = re.fullmatch(r"([\d.]+)([BKMGT])[-+]?", mem)
        procs.append((int(pid), float(cpu), float(size[1]) * units[size[2]] if size else None, name))
    return _summarize(cores, 100 - float(idle[1]), procs)


def _cpu_ps(cores: int) -> dict:
    """Lighter fallback when top is too slow (e.g. a heavily loaded Mac).
    macOS ps reports a recent decaying CPU average, and RSS instead of top's footprint."""
    output = _read("/bin/ps", "-axo", "pid=,pcpu=,rss=,comm=")
    me, procs = os.getpid(), []
    for line in output.splitlines():
        row = re.fullmatch(r"\s*(\d+)\s+([\d.]+)\s+(\d+)\s+(.+?)\s*", line)
        if row is None:
            continue
        pid, cpu, rss, comm = row.groups()
        name = os.path.basename(comm) or comm
        if name == "ps" or int(pid) == me:
            continue
        procs.append((int(pid), float(cpu), int(rss) / 1024, name))
    if not procs:
        raise ValueError("プロセスの一覧を読み取れませんでした")
    return _summarize(cores, min(100.0, sum(p[1] for p in procs) / cores), procs)


def _cpu(cores: int, limit: int = 99999) -> dict:
    try:
        return _cpu_top(cores, limit)
    except subprocess.TimeoutExpired:
        out = _cpu_ps(cores)
        out["_note"] = "CPU・プロセス: Mac が混んでいて通常の測定が時間内に終わらなかったため、簡易の測り方で表示しています（値は目安）"
        return out


def _memory() -> dict:
    """アクティビティモニタの「使用済みメモリ」（App メモリ＋確保されている＋圧縮）・圧縮・スワップ・メモリプレッシャー。
    Mac は空いているメモリをキャッシュに使うので「未使用」は少なくて当たり前。足りているかはプレッシャーで見る"""
    total = int(_read("/usr/sbin/sysctl", "-n", "hw.memsize"))
    vm = _read("/usr/bin/vm_stat")
    page_size = re.search(r"page size of (\d+) bytes", vm)
    if page_size is None:
        raise ValueError("メモリのページの大きさを読み取れませんでした")
    page = int(page_size[1])

    def pages(label: str) -> int:
        m = re.search(rf"^{label}:\s+(\d+)", vm, re.M)
        return int(m[1]) if m else 0
    gb = lambda n: n * page / 1024 ** 3
    out = {"mem_total": total / 1024 ** 3, "mem_free": gb(pages("Pages free"))}
    compressed = pages("Pages occupied by compressor")
    app = max(0, pages("Anonymous pages") - pages("Pages purgeable"))
    if app or compressed:
        out["mem_used"] = min(out["mem_total"], gb(app + pages("Pages wired down") + compressed))
        out["mem_compressed"] = gb(compressed)
    try:
        out["pressure"] = PRESSURE.get(int(_read("/usr/sbin/sysctl", "-n", "kern.memorystatus_vm_pressure_level")), "normal")
    except (OSError, ValueError, subprocess.SubprocessError):
        pass
    try:
        swap = re.search(r"total = ([\d.]+)M\s+used = ([\d.]+)M", _read("/usr/sbin/sysctl", "-n", "vm.swapusage"))
        if swap:
            out["swap_total"], out["swap_used"] = float(swap[1]) / 1024, float(swap[2]) / 1024
    except (OSError, subprocess.SubprocessError):
        pass
    return out


def _thermal() -> dict:
    """熱で CPU が抑えられているか（pmset -g therm）。記録が無い＝抑えられていない。
    Intel は CPU_Speed_Limit（100 未満で制限中）、Apple シリコンは熱・性能の警告レベル（0 より上で制限中）"""
    output = _read("/usr/bin/pmset", "-g", "therm")
    out = {}
    for key, pat in (("thermal_level", r"[Tt]hermal warning level (?:set to|:)\s*(\d+)"),
                     ("perf_level", r"[Pp]erformance warning level (?:set to|:)\s*(\d+)"),
                     ("speed_limit", r"CPU_Speed_Limit\s*=\s*(\d+)")):
        m = re.search(pat, output)
        if m:
            out[key] = int(m[1])
    return {"thermal": out}


def _disk_uptime() -> dict:
    """データのボリュームの空き（Finder の「使用可能」は削除できる分も足すので、それより少し少なく出る）と、起動してからの日数"""
    root = "/System/Volumes/Data" if Path("/System/Volumes/Data").is_dir() else "/"
    du = shutil.disk_usage(root)
    out = {"disk_total": du.total / 1024 ** 3, "disk_free": du.free / 1024 ** 3}
    boot = re.search(r"sec = (\d+)", _read("/usr/sbin/sysctl", "-n", "kern.boottime"))
    if boot:
        out["uptime_days"] = round((time.time() - int(boot[1])) / 86400, 1)
    return out


def _power() -> dict:
    output = _read("/usr/bin/pmset", "-g", "batt")
    source = re.search(r"Now drawing from '([^']+)'", output)
    if source is None:
        raise ValueError("電源の種類を読み取れませんでした")
    battery = re.search(r"^\s*-InternalBattery[^\n]*?\b(\d+)%;\s*([^;\n]+)", output, re.M)
    out = {"power_source": source[1],
           "battery": {"charge": int(battery[1]), "charging": battery[2].strip() == "charging"} if battery else None}
    try:   # 低電力モード（今の電源での設定）
        low = re.search(r"^\s*lowpowermode\s+(\d)", _read("/usr/bin/pmset", "-g"), re.M)
        if low:
            out["low_power"] = low[1] == "1"
    except (OSError, subprocess.SubprocessError):
        pass
    try:   # 電源ごとの低電力モード（対応していない機種では出ない）
        by = _low_power_by_source()
        if by:
            out["low_power_by"] = by
    except (OSError, subprocess.SubprocessError):
        pass
    if out["battery"]:
        try:   # 劣化の度合い: 今の満充電の容量 ÷ 新品のときの容量、充放電の回数
            reg = _read("/usr/sbin/ioreg", "-rn", "AppleSmartBattery")
            val = lambda key: (lambda m: int(m[1]) if m else None)(re.search(rf'^\s*"{key}" = (\d+)', reg, re.M))
            design, cycles = val("DesignCapacity"), val("CycleCount")
            full = val("AppleRawMaxCapacity") or (val("MaxCapacity") if (val("MaxCapacity") or 0) > 100 else None)   # Apple シリコンの MaxCapacity は %
            if design and full:
                out["battery"]["health"] = min(100, round(full / design * 100))
            if cycles is not None:
                out["battery"]["cycles"] = cycles
        except (OSError, subprocess.SubprocessError):
            pass
    return out


def _low_power_by_source() -> dict:
    """{"ac": bool, "battery": bool}（pmset -g custom の lowpowermode。対応していない機種では空）"""
    out, cur = {}, None
    for line in _read("/usr/bin/pmset", "-g", "custom").splitlines():
        if line.startswith("AC Power"):
            cur = "ac"
        elif line.startswith("Battery Power"):
            cur = "battery"
        elif cur and (m := re.match(r"^\s*lowpowermode\s+(\d)", line)):
            out[cur] = m[1] == "1"
    return out


def set_low_power(source: str, on: bool) -> None:
    """電源（ac / battery）ごとの低電力モードを切り替える。pmset は管理者の権限が要るので、macOS のパスワードの確認を出す。
    コマンドは決まった形だけ（画面から受け取るのは電源の種類とオン/オフだけ）"""
    flag = LOW_POWER_FLAG.get(source)
    if not flag:
        raise ValueError("電源の種類が不明です")
    if source not in _low_power_by_source():
        raise ValueError("この Mac は低電力モードに対応していません")
    script = (f'do shell script "/usr/bin/pmset {flag} lowpowermode {1 if on else 0}" '
              'with prompt "DayShirube が低電力モードを切り替えます。" with administrator privileges')
    r = subprocess.run(["/usr/bin/osascript", "-e", script], capture_output=True, text=True, timeout=180)
    if r.returncode:
        if "-128" in r.stderr:
            raise ValueError("キャンセルしました")
        raise RuntimeError(r.stderr.strip()[-300:] or "pmset に失敗しました")


def status() -> dict:
    cores = os.cpu_count() or 1
    mac, errors, advice = {"cores": cores}, [], []
    for label, read, args in (("CPU・プロセス", _cpu, (cores,)), ("メモリ", _memory, ()), ("電源", _power, ()),
                              ("熱", _thermal, ()), ("ディスク・起動時間", _disk_uptime, ())):
        try:
            mac.update(read(*args))
        except subprocess.TimeoutExpired:
            errors.append(f"{label}: Mac が混んでいて時間内に測れませんでした。少し待ってから［更新］で測り直せます")
        except (OSError, ValueError, subprocess.SubprocessError) as ex:
            errors.append(f"{label}: {ex}")
    if note := mac.pop("_note", None):
        errors.append(note)
    rows = mac.pop("_rows", None)
    if rows:
        try:   # アプリ別（ヘルパーも足す）と、終了できるか
            import pc_running_mac
            mac["apps"] = pc_running_mac.by_app(rows)[:12]
        except (OSError, ValueError, subprocess.SubprocessError) as ex:
            errors.append(f"アプリ別: {ex}")
    quittable = [a for a in mac.get("apps") or [] if a["quit"]]

    def quit_by(key: str, least: float, n: int = 3) -> list[dict]:
        """見立てに添える「終了」ボタンの候補（終了できるアプリのうち key が多い順）"""
        return [{"n": a["n"], "path": a["path"], "v": a["v"], "cpu": a["cpu"]}
                for a in sorted(quittable, key=lambda a: -a[key]) if a[key] >= least][:n]

    top = (mac.get("top_cpu") or [{}])[0]
    if mac.get("cpu", 0) >= 50:
        text = f"CPU の負荷が高い（{mac['cpu']:.0f}%）"
        if top:
            text += f"。いちばん使っているのは {top['n']}（{top['v']}%）"
        advice.append({"level": "warn", "text": text, "quit": quit_by("cpu", 5)})
    elif top.get("v", 0) >= 15:
        advice.append({"level": "warn", "text": f"{top['n']} が CPU を {top['v']}% 使っている", "quit": quit_by("cpu", 5)})
    th = mac.get("thermal") or {}
    if th.get("speed_limit", 100) < 100:
        advice.append({"level": "warn", "text": f"熱で CPU の速度が {th['speed_limit']}% に抑えられている。風通しをよくし、重い処理を減らすと戻る"})
    elif th.get("thermal_level", 0) > 0 or th.get("perf_level", 0) > 0:
        advice.append({"level": "warn", "text": "熱で CPU の速度が抑えられている（macOS の熱の警告が出ている）。風通しをよくし、重い処理を減らすと戻る"})
    if mac.get("low_power") is False and mac.get("low_power_by") and any(a["level"] == "warn" for a in advice):
        advice.append({"level": "info", "text": "低電力モードにすると、熱とファンの音を抑えられる（下の「静かにする」から。普段の作業ではまず遅さを感じない）"})
    pressure, swap = mac.get("pressure"), mac.get("swap_used") or 0
    big = (mac.get("top_mem") or [{}])[0]
    if pressure in ("warn", "critical"):
        text = f"メモリが足りていない（メモリプレッシャー: {'危険' if pressure == 'critical' else '注意'}・スワップ {swap:.1f}GB）"
        text += f"。いちばん使っているのは {big['n']}（{big['v'] / 1024:.1f}GB）" if big.get("v") else ""
        advice.append({"level": "warn", "text": text + "。使っていないアプリ・タブを閉じる", "quit": quit_by("v", 300)})
    elif swap >= 2:
        advice.append({"level": "info", "text": f"今のメモリは足りているが、スワップ（ディスクに逃がしたメモリ）が {swap:.1f}GB 残っている。前にメモリが足りなくなった名残" + ("（下の再起動で片づく）" if mac.get("uptime_days", 0) >= 14 else "で、再起動すると片づく")})
    heavy = next((a for a in mac.get("apps") or [] if a["quit"] and mac.get("mem_total") and a["v"] / 1024 >= mac["mem_total"] * 0.15), None)
    if heavy and pressure not in ("warn", "critical"):
        advice.append({"level": "info", "text": f"{heavy['n']} がメモリを {heavy['v'] / 1024:.1f}GB 使っている（ヘルパーなど {heavy['c']} プロセスの合計）。使っていなければ終了できる", "quit": quit_by("v", heavy["v"], 1)})
    advice += common_advice(mac, "mac")
    battery = mac.get("battery")
    if battery and battery.get("health", 100) < 80:
        advice.append({"level": "info", "text": f"バッテリーが劣化している（最大容量 {battery['health']}%・充放電 {battery.get('cycles', '?')} 回）。80% を切ると持ちが目に見えて短くなり、交換の目安"})
    if battery and battery["charging"]:
        advice.append({"level": "info", "text": f"バッテリーを充電中（{battery['charge']}%）"})
    if not advice and "cpu" in mac:
        advice.append({"level": "ok", "text": "今は CPU もメモリも落ち着いています。負荷が気になるときに「取り直す」で測り直せます"})
    ai = None
    try:
        import pc_ai
        ai = pc_ai.usage()
    except (OSError, ValueError, subprocess.SubprocessError) as ex:
        errors.append(f"AI・Bridge の集計: {ex}")
    return {"platform": "macos", "mac": mac, "ai": ai, "errors": errors, "advice": advice,
            "fetched_at": dt.datetime.now().isoformat(timespec="seconds")}


def open_settings() -> None:
    _read("/usr/bin/open", "x-apple.systempreferences:com.apple.Battery-Settings.extension")


def open_activity_monitor() -> None:
    _read("/usr/bin/open", "-b", "com.apple.ActivityMonitor")
