"""PC の状態（画面の「PC」）: CPU・メモリ・ファンがうるさい原因の見立てと、静かにするための切り替え。

  python3 tools/pc_health.py          今の状態を出す

- macOS の読み取りと設定画面への移動は pc_health_mac.py。Desktop Linux (not WSL) is read by pc_health_linux.py.
- 読む: Windows の PowerShell（Get-Counter・CIM・powrprof。数秒。C ドライブの空き・起動してからの日数も）と powercfg、WSL の /proc/meminfo と %USERPROFILE%\\.wslconfig。
- 「AI・Bridge が使っている分」は pc_ai.py、「見張る」は pc_watch.py、「ログイン時に起動するもの」は pc_startup.py、Mac の「アプリ別」と終了は pc_running_mac.py。
- 見立てのうち、ディスクの空きと起動してからの日数は Mac・Windows 共通（common_advice）。
- 変える（画面のボタンから。管理者の権限は要らない。どれも元に戻せる）:
  - ターボ: 今の電源プランの「プロセッサの最大の状態」を 99%（オフ）／100%（オン）。電源接続時・バッテリー駆動時の両方
  - 電源モード: Windows の設定の「電源モード」（最適な電力効率・バランス・最適なパフォーマンス）。今の電源（AC／バッテリー）の分
  - 電源プラン: powercfg /list に出るプランが2つ以上あるときだけ切り替えられる（会社の PC は「バランス」1つのことが多い）
  - WSL のメモリ: .wslconfig の memory・processors・swap・autoMemoryReclaim。反映には wsl --shutdown が要る（ここでは動かさない）
- 何も保存しない（状態は毎回読み直す）。PowerShell の呼び出しは installed_apps.ps_json を使う。
- PowerShell を起こすこと自体が CPU を使うので、画面は自動で読み直さない（開いたときと「取り直す」だけ）。
"""
from __future__ import annotations

import json
import os
import re
import subprocess
import sys
from pathlib import Path

import wsl_env
from windows_host import EXPLORER, NATIVE, SYSTEM32

POWERCFG = str(SYSTEM32 / "powercfg.exe")
CMD = str(SYSTEM32 / "cmd.exe")
TASKMGR = SYSTEM32 / "Taskmgr.exe"
GUID_RE = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")
MODES = {  # Windows の設定の「電源モード」（オーバーレイ）
    "efficiency": ("961cc777-2547-4f9d-8174-7d86181b8a7a", "最適な電力効率"),
    "balanced": ("00000000-0000-0000-0000-000000000000", "バランス"),
    "performance": ("ded574b5-45a0-4f42-8737-46345c09c238", "最適なパフォーマンス"),
}
RECLAIM = ("disabled", "gradual", "dropcache")
WSL_KEYS = {"memory": "wsl2", "processors": "wsl2", "swap": "wsl2", "autoMemoryReclaim": "experimental"}

PS_OVERLAY = r"""
Add-Type -Namespace BridgePc -Name P -MemberDefinition @'
[DllImport("powrprof.dll")] public static extern uint PowerGetEffectiveOverlayScheme(out Guid g);
[DllImport("powrprof.dll")] public static extern uint PowerSetActiveOverlayScheme(Guid g);
'@
"""

PS_STATUS = PS_OVERLAY + r"""
$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$n = [Environment]::ProcessorCount
$c = (Get-Counter '\Processor(_Total)\% Processor Time', '\Processor Information(_Total)\% Processor Performance', '\Process(*)\% Processor Time' -SampleInterval 1 -MaxSamples 1).CounterSamples
$cpu = ($c | Where-Object { $_.Path -like '*\processor(_total)\% processor time' }).CookedValue
$perf = ($c | Where-Object { $_.Path -like '*\processor information(_total)\% processor performance' }).CookedValue
$procCpu = @{}
foreach ($s in ($c | Where-Object { $_.Path -like '*\process(*)\% processor time' })) {
  $k = ($s.InstanceName -replace '#\d+$', '')
  if ($k -in '_total', 'idle') { continue }
  $procCpu[$k] = [double]$procCpu[$k] + $s.CookedValue / $n
}
# The counters give names in lower case. Use the name of the process, and give both values for every name in either list.
$memAll = @(Get-Process | Group-Object ProcessName | ForEach-Object { @{ n = $_.Name; c = $_.Count; v = [math]::Round((($_.Group | Measure-Object WorkingSet64 -Sum).Sum) / 1MB) } } | Sort-Object { $_.v } -Descending)
$name = @{}; foreach ($x in $memAll) { $name[$x.n] = $x.n }
$cpuAll = @($procCpu.GetEnumerator() | Sort-Object Value -Descending | ForEach-Object { @{ n = $(if ($name[$_.Key]) { $name[$_.Key] } else { $_.Key }); v = [math]::Round($_.Value, 1) } })
$show = @{}; foreach ($x in @($cpuAll | Select-Object -First 10) + @($memAll | Select-Object -First 10)) { $show[$x.n] = 1 }
$top = $cpuAll | Where-Object { $show[$_.n] }
$mem = $memAll | Where-Object { $show[$_.n] }
$vhd = @(Get-ChildItem 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Lxss' | Get-ItemProperty | ForEach-Object {
  $f = Join-Path ($_.BasePath -replace '^\\\\\?\\', '') $(if ($_.VhdFileName) { $_.VhdFileName } else { 'ext4.vhdx' })
  @{ n = $_.DistributionName; gb = $(if (Test-Path -LiteralPath $f) { [math]::Round((Get-Item -LiteralPath $f).Length / 1GB, 1) } else { $null }) } })
$os = Get-CimInstance Win32_OperatingSystem
$bat = Get-CimInstance Win32_Battery | Select-Object -First 1
$d = Get-CimInstance Win32_LogicalDisk -Filter "DeviceID='C:'"
$g = [Guid]::Empty; [void][BridgePc.P]::PowerGetEffectiveOverlayScheme([ref]$g)
@{ cores = $n; cpu = [math]::Round($cpu, 1); perf = [math]::Round($perf, 1); top_cpu = @($top); top_mem = @($mem); vhd = $vhd;
   mem_total = [math]::Round($os.TotalVisibleMemorySize / 1MB, 1); mem_free = [math]::Round($os.FreePhysicalMemory / 1MB, 1);
   battery = $(if ($bat) { @{ status = [int]$bat.BatteryStatus; charge = [int]$bat.EstimatedChargeRemaining } } else { $null });
   disk_total = $(if ($d) { [math]::Round($d.Size / 1GB, 1) } else { $null }); disk_free = $(if ($d) { [math]::Round($d.FreeSpace / 1GB, 1) } else { $null });
   uptime_days = [math]::Round(((Get-Date) - $os.LastBootUpTime).TotalDays, 1);
   overlay = "$g"; userprofile = $env:USERPROFILE } | ConvertTo-Json -Compress -Depth 4
"""


def _ps(script: str, timeout: int = 60):
    import installed_apps
    return installed_apps.ps_json(script, timeout=timeout)


def _decode(b: bytes) -> str:
    for enc in ("utf-8", "cp932"):
        try:
            return b.decode(enc)
        except UnicodeDecodeError:
            pass
    return b.decode("utf-8", "replace")


def _powercfg(*args: str) -> str:
    if not Path(POWERCFG).exists():
        raise RuntimeError("Windows の powercfg が見つかりません")
    r = subprocess.run([POWERCFG, *args], capture_output=True, timeout=30)
    out = _decode(r.stdout)
    if r.returncode != 0:
        raise RuntimeError(f"powercfg {' '.join(args)} が失敗しました: {(out + _decode(r.stderr)).strip()[:200]}")
    return out


def schemes() -> list[dict]:
    """[{guid, name, active}]（powercfg /list）"""
    out = []
    for line in _powercfg("/list").splitlines():
        m = re.search(r"([0-9a-f]{8}-[0-9a-f-]{27})\s+\((.*?)\)\s*(\*)?\s*$", line.strip(), re.I)
        if m:
            out.append({"guid": m.group(1).lower(), "name": m.group(2), "active": bool(m.group(3))})
    return out


def throttle() -> dict:
    """今の電源プランの「プロセッサの最大の状態」（%）。{ac, dc}"""
    vals = re.findall(r"0x([0-9a-f]{8})", _powercfg("/query", "SCHEME_CURRENT", "SUB_PROCESSOR", "PROCTHROTTLEMAX"), re.I)
    if len(vals) < 2:
        raise RuntimeError("プロセッサの最大の状態を読めませんでした")
    ac, dc = (int(v, 16) for v in vals[-2:])   # 最小・最大・増分の後に、AC・DC の順
    return {"ac": ac, "dc": dc}


def set_turbo(on: bool) -> dict:
    v = "100" if on else "99"
    _powercfg("/setacvalueindex", "SCHEME_CURRENT", "SUB_PROCESSOR", "PROCTHROTTLEMAX", v)
    _powercfg("/setdcvalueindex", "SCHEME_CURRENT", "SUB_PROCESSOR", "PROCTHROTTLEMAX", v)
    _powercfg("/setactive", "SCHEME_CURRENT")
    return throttle()


def set_scheme(guid: str) -> list[dict]:
    guid = (guid or "").lower()
    if not GUID_RE.match(guid) or guid not in {s["guid"] for s in schemes()}:
        raise ValueError("その電源プランはありません")
    _powercfg("/setactive", guid)
    return schemes()


def set_mode(mode: str) -> str:
    if mode not in MODES:
        raise ValueError("電源モードは efficiency / balanced / performance のどれかです")
    r = _ps(PS_OVERLAY + f"""
$r = [BridgePc.P]::PowerSetActiveOverlayScheme([Guid]'{MODES[mode][0]}')
$g = [Guid]::Empty; [void][BridgePc.P]::PowerGetEffectiveOverlayScheme([ref]$g)
@{{ r = [int]$r; g = "$g" }} | ConvertTo-Json -Compress
""")
    if r.get("r"):
        raise RuntimeError(f"電源モードを変えられませんでした（コード {r['r']}）")
    return _mode_key(r.get("g", ""))


def open_settings() -> None:
    """Windows の設定の「電源とバッテリー」を開く。"""
    subprocess.Popen([EXPLORER, "ms-settings:powersleep"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def _mode_key(g: str) -> str:
    return next((k for k, (gu, _) in MODES.items() if gu == str(g).lower()), "")


# ---------------- WSL ----------------

_PROFILE: list[str] = []


def _userprofile() -> Path:
    """Windows の %USERPROFILE% を WSL のパスで。"""
    if not _PROFILE:
        r = subprocess.run([CMD, "/c", "echo %USERPROFILE%"], capture_output=True, timeout=15, cwd="/mnt/c")
        win = _decode(r.stdout).strip()
        if not re.match(r"^[A-Za-z]:\\", win):
            raise RuntimeError("Windows のユーザーフォルダが分かりません")
        _PROFILE.append(f"/mnt/{win[0].lower()}/" + win[3:].replace("\\", "/"))
    return Path(_PROFILE[0])


def wslconfig_path() -> Path:
    return _userprofile() / ".wslconfig"


def _parse_ini(text: str) -> dict[str, dict[str, str]]:
    sec, out = "", {}
    for line in text.splitlines():
        s = line.strip()
        if not s or s.startswith(("#", ";")):
            continue
        m = re.match(r"^\[(.+)\]$", s)
        if m:
            sec = m.group(1).strip().lower()
            continue
        if "=" in s:
            k, v = s.split("=", 1)
            out.setdefault(sec, {})[k.strip()] = v.split("#")[0].strip()
    return out


def _size_gb(v: str) -> float | None:
    m = re.match(r"^(\d+(?:\.\d+)?)\s*(MB|GB|TB)?$", str(v or "").strip(), re.I)
    if not m:
        return None
    return float(m.group(1)) * {"MB": 1 / 1024, "GB": 1, "TB": 1024}[(m.group(2) or "GB").upper()]


def wsl_status() -> dict:
    import shutil
    from pc_monitor_wsl import meminfo
    mi, disk = meminfo(), shutil.disk_usage("/")
    f = wslconfig_path()
    text = f.read_text(encoding="utf-8", errors="replace") if f.exists() else ""
    ini = _parse_ini(text)
    cur = {}
    for k, sec in WSL_KEYS.items():   # 新しい WSL では [wsl2] にも書ける。どちらにあっても拾う
        for s in (sec, "wsl2", "experimental"):
            hit = next((v for kk, v in ini.get(s, {}).items() if kk.lower() == k.lower()), None)
            if hit is not None:
                cur[k] = hit
                break
    limit = _size_gb(cur.get("memory", ""))
    total = mi.get("MemTotal", 0)
    return {
        "path": str(f), "exists": f.exists(), "text": text, "config": cur,
        "mem_total": round(total, 1), "mem_used": round(total - mi.get("MemAvailable", 0), 1),
        "cache": round(mi.get("Cached", 0) + mi.get("Buffers", 0), 1),
        "cpus": os.cpu_count(), "name": os.environ.get("WSL_DISTRO_NAME") or "",
        "swap_total": round(mi.get("SwapTotal", 0), 1), "swap_used": round(mi.get("SwapTotal", 0) - mi.get("SwapFree", 0), 1),
        "disk_used": round(disk.used / 1024 ** 3, 1),
        # 上限を書いたのに WSL の見えているメモリが違う → まだ反映されていない（wsl --shutdown が要る）
        "pending": bool(limit and abs(limit - total) > max(0.6, limit * 0.15)),
    }


def set_wslconfig(values: dict) -> dict:
    """.wslconfig の決まったキーだけ書き換える（ほかの行・コメントは残す）。空の値はキーを消す。"""
    clean: dict[str, str | None] = {}
    for k, v in (values or {}).items():
        if k not in WSL_KEYS:
            raise ValueError(f"{k} は変えられません")
        v = str(v if v is not None else "").strip()
        if v == "":
            clean[k] = None
        elif k in ("memory", "swap"):
            if not re.match(r"^\d+(MB|GB)$", v, re.I) or (k == "memory" and (_size_gb(v) or 0) < 1):
                raise ValueError(f"{k} は 4GB・512MB のように書いてください（memory は 1GB 以上）")
            clean[k] = v.upper()
        elif k == "processors":
            if not v.isdigit() or not 1 <= int(v) <= (os.cpu_count() or 64) * 4:
                raise ValueError("processors は 1 以上の整数で")
            clean[k] = v
        elif k == "autoMemoryReclaim":
            if v not in RECLAIM:
                raise ValueError("autoMemoryReclaim は disabled / gradual / dropcache のどれかです")
            clean[k] = v
    f = wslconfig_path()
    lines = f.read_text(encoding="utf-8", errors="replace").splitlines() if f.exists() else []
    done: set[str] = set()
    out, sec = [], ""
    for line in lines:
        s = line.strip()
        m = re.match(r"^\[(.+)\]$", s)
        if m:
            sec = m.group(1).strip().lower()
        elif "=" in s and not s.startswith(("#", ";")):
            k = next((kk for kk in clean if kk.lower() == s.split("=", 1)[0].strip().lower()), None)
            if k and sec in ("wsl2", "experimental"):
                done.add(k)
                if clean[k] is not None:
                    out.append(f"{k}={clean[k]}")
                continue
        out.append(line)
    for k, v in clean.items():   # まだ無いキーは、その節の終わり（節が無ければ作る）に足す
        if k in done or v is None:
            continue
        want = WSL_KEYS[k]
        idx = next((i for i, l in enumerate(out) if l.strip().lower() == f"[{want}]"), None)
        if idx is None:
            out += ([""] if out and out[-1].strip() else []) + [f"[{want}]", f"{k}={v}"]
            continue
        j = idx + 1
        while j < len(out) and not re.match(r"^\s*\[.+\]\s*$", out[j]):
            j += 1
        while j > idx + 1 and not out[j - 1].strip():
            j -= 1
        out.insert(j, f"{k}={v}")
    f.write_text("\n".join(out).rstrip() + "\n", encoding="utf-8")
    return wsl_status()


# ---------------- まとめ ----------------

def common_advice(w: dict, os_name: str) -> list[dict]:
    """Mac・Windows 共通の見立て: ディスクの空きと、起動してからの日数（os_name: "mac" / "win" / "linux"）"""
    out = []
    total, free = w.get("disk_total"), w.get("disk_free")
    if total and free is not None:
        drive = "C ドライブ" if os_name == "win" else "ディスク"
        if free < 10 or free / total < 0.1:
            out.append({"level": "warn", "text": f"{drive}の空きが少ない（{free:.0f}GB・{free / total * 100:.0f}%）。空きが少ないとスワップや更新ができず遅くなる。大きいファイル・ダウンロード・ゴミ箱を片づける"})
        elif free / total < 0.2:
            out.append({"level": "info", "text": f"{drive}の空きが 2 割を切っている（{free:.0f}GB）"})
    days = w.get("uptime_days")
    if days is not None and days >= 14:
        how = "「再起動」で（Windows はシャットダウンだと高速スタートアップで続きから起動するため、日数が戻らないことがある）" if os_name == "win" else "再起動で"
        out.append({"level": "info", "text": f"起動してから {days:.0f} 日たっている。{how}メモリ・スワップが片づき、更新も反映される"})
    return out


def _advice(w: dict, thr: dict | None, wsl: dict | None) -> list[dict]:
    """ファンがうるさい原因の見立て（level: warn / info / ok）"""
    out = []
    top = (w.get("top_cpu") or [{}])[0]
    if w.get("cpu", 0) >= 50:
        out.append({"level": "warn", "text": f"CPU の負荷が高い（{w['cpu']:.0f}%）。いちばん使っているのは {top.get('n', '?')}（{top.get('v', 0)}%）"})
    elif top.get("v", 0) >= 15:
        out.append({"level": "warn", "text": f"{top['n']} が CPU を {top['v']}% 使っている"})
    capped = bool(thr and max(thr["ac"], thr["dc"]) < 100)
    if w.get("perf", 0) > (110 if capped else 100):   # ターボをオフにしても、測り方で定格を少し超えて見えることがある
        msg = "CPU がターボ（定格より速い速度）で動いている。熱が出てファンが回りやすい"
        msg += "。ターボはオフなので、会社の設定などで上限が効いていないかもしれない" if capped else "。下の「ターボ」をオフにすると止まる"
        out.append({"level": "warn", "text": msg})
    b = w.get("battery") or {}
    if b.get("status") in (6, 7, 8, 9) or (b.get("status") == 2 and b.get("charge", 100) < 95):
        out.append({"level": "info", "text": f"充電中（{b.get('charge')}%）。充電の熱でもファンが回る"})
    if w.get("mem_total") and w.get("mem_free", 99) / w["mem_total"] < 0.1:
        out.append({"level": "warn", "text": f"Windows のメモリの空きが少ない（{w['mem_free']}GB）"})
    big = (w.get("top_mem") or [{}])[0]
    if w.get("mem_total") and big.get("v", 0) / 1024 >= w["mem_total"] * 0.2:
        out.append({"level": "info", "text": f"{big['n']} がメモリを {big['v'] / 1024:.1f}GB 使っている（{big.get('c', 1)} プロセス）。使っていないタブ・ウィンドウを閉じると減る"})
    if wsl and wsl.get("mem_total") and wsl["mem_used"] / wsl["mem_total"] >= 0.9:
        out.append({"level": "warn", "text": f"WSL のメモリの空きが少ない（{wsl['mem_total']:.1f}GB のうち {wsl['mem_used']:.1f}GB を使用）。使っていない AI の会話・サーバーを終えるか、「設定」で上限を上げる"})
    if wsl and wsl.get("pending"):
        out.append({"level": "info", "text": ".wslconfig の上限がまだ効いていない。作業の区切りに PowerShell で wsl --shutdown"})
    out += common_advice(w, "win")
    if not out:
        out.append({"level": "ok", "text": "今は CPU もメモリも落ち着いている。ファンが回るなら、その瞬間に「取り直す」"})
    return out


def _cpu_ticks() -> tuple[int, int]:
    """(idle, total) of this Linux since it started; zeros elsewhere."""
    try:
        v = [int(x) for x in Path("/proc/stat").read_text().split("\n", 1)[0].split()[1:9]]
    except (OSError, ValueError):
        return 0, 0
    return v[3] + v[4], sum(v)


def status() -> dict:
    if sys.platform == "darwin":
        import pc_health_mac
        return pc_health_mac.status()
    if wsl_env.native_linux():
        import pc_health_linux
        return pc_health_linux.status()

    errors = []
    before = _cpu_ticks()
    if wsl_env.is_wsl():   # ask Linux while Windows is answering
        import pc_linux
        from concurrent.futures import ThreadPoolExecutor
        with ThreadPoolExecutor(1) as pool:
            health = pool.submit(pc_linux.status)
            return _status(errors, before, health)
    return _status(errors, before, None)


def _status(errors: list, before: tuple[int, int], health) -> dict:
    try:
        w = _ps(PS_STATUS)
        w["top_cpu"] = w.get("top_cpu") or []
        w["top_mem"] = w.get("top_mem") or []
        if isinstance(w["top_cpu"], dict):
            w["top_cpu"] = [w["top_cpu"]]
        if isinstance(w["top_mem"], dict):
            w["top_mem"] = [w["top_mem"]]
        w["mode"] = _mode_key(w.pop("overlay", ""))
    except Exception as ex:
        w = {}
        errors.append(f"Windows の状態: {ex}")
    thr = sch = wsl = None
    try:
        thr = throttle()
    except Exception as ex:
        errors.append(f"ターボ: {ex}")
    try:
        sch = schemes()
    except Exception as ex:
        errors.append(f"電源プラン: {ex}")
    ai = None
    if not NATIVE:
        try:
            if w.get("userprofile") and not _PROFILE and re.match(r"^[A-Za-z]:\\", w["userprofile"]):
                p = w["userprofile"]
                _PROFILE.append(f"/mnt/{p[0].lower()}/" + p[3:].replace("\\", "/"))
            wsl = wsl_status()
            wsl["linux"] = health.result() if health else None
            vhd = w.pop("vhd", None) or []
            wsl["vhd_gb"] = next((x.get("gb") for x in (vhd if isinstance(vhd, list) else [vhd]) if x.get("n") == wsl["name"]), None)
            idle, total = (b - a for a, b in zip(before, _cpu_ticks()))   # over the seconds that Windows took to answer
            wsl["cpu"] = round(100 * (1 - idle / total)) if total > 0 else None
        except Exception as ex:
            errors.append(f"WSL: {ex}")
        try:   # Linux 側の Claude Code・Codex・Bridge
            import pc_ai
            ai = pc_ai.usage()
        except Exception as ex:
            errors.append(f"AI・Bridge の集計: {ex}")
    import datetime as dt
    return {"fetched_at": dt.datetime.now().isoformat(timespec="seconds"), "win": w, "ai": ai, "throttle": thr, "schemes": sch, "wsl": wsl,
            "load_monitor": NATIVE or wsl_env.is_wsl(),
            "task_manager": TASKMGR.is_file(),
            "modes": {k: v[1] for k, v in MODES.items()}, "advice": _advice(w, thr, wsl) if w else [], "errors": errors}


def action(req: dict) -> dict:
    """画面のボタン（/api/pc の POST）。終わったら状態を読み直して返す。"""
    a = req.get("action")
    if a == "watch":   # しばらく見張る（終わるまで待つ。状態は読み直さない）
        import pc_watch
        return {"watch": pc_watch.watch(int(req.get("seconds") or 30))}
    if a == "startup":   # ログイン時に起動するもの（読むだけ）
        import pc_startup
        return {"startup": pc_startup.startup(bool(req.get("login_items")))}
    if a == "startup_settings":
        import pc_startup
        pc_startup.open_settings()
        return {"ok": True}
    if sys.platform == "darwin":
        import pc_health_mac
        if a == "quit_app":   # アプリを終了（Dock の「終了」と同じ）。少し待ってから状態を読み直す
            import time
            import pc_running_mac
            name = pc_running_mac.quit_app(str(req.get("path") or ""))
            time.sleep(1.5)
            return {**status(), "quit": name}
        if a == "refresh":
            return status()
        if a == "low_power":   # 低電力モード（電源ごと。パスワードの確認が出る）
            pc_health_mac.set_low_power(str(req.get("source") or ""), bool(req.get("on")))
            return status()
        if a == "settings":
            pc_health_mac.open_settings()
        elif a == "activity_monitor":
            pc_health_mac.open_activity_monitor()
        else:
            raise ValueError("macOS で使える操作は、取り直し・アプリの終了・低電力モード・電源設定・アクティビティモニタです")
        return {"ok": True}

    if wsl_env.native_linux() and a != "refresh":
        raise ValueError("This action is not available on Linux")
    if a == "task_manager":
        if not TASKMGR.is_file():
            raise ValueError("Windows のタスク マネージャーが見つかりません")
        subprocess.Popen([str(TASKMGR)], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        return {"ok": True}
    if a == "turbo":
        set_turbo(bool(req.get("on")))
    elif a == "mode":
        set_mode(str(req.get("mode") or ""))
    elif a == "scheme":
        set_scheme(str(req.get("guid") or ""))
    elif a == "wslconfig":
        if NATIVE:
            raise ValueError("WSL の設定は WSL で実行しているときに使えます")
        set_wslconfig(req.get("values") or {})
    elif a == "settings":
        open_settings()
        return {"ok": True}
    elif a != "refresh":
        raise ValueError("action が不明です")
    return status()


if __name__ == "__main__":
    print(json.dumps(status(), ensure_ascii=False, indent=1))
