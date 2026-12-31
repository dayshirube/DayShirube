"""PC に入っているアプリの一覧と、版の変化（画面の「アプリ」・バージョンアップ作業の管理）。

  python3 tools/installed_apps.py [ワークスペース]   取り直して、前回から変わったものを出す

- 取り方: macOS は標準のアプリケーションフォルダの .app を読む。Windows は PowerShell（読み取りだけ・数秒）。
  デスクトップのアプリ = レジストリの「アンインストール」の一覧（HKLM 64/32bit・HKCU。システムの部品・更新プログラムは除く）。
  ストアのアプリ = Get-AppxPackage（フレームワーク・システム・言語リソースは除く）。表示名はスタートメニュー（launcher_apps）の名前を使う。
- 保存: <ワークスペース>/.bridge/installed_apps.json。macOS は installed_apps_macos.json。
  取り直すたびに前回と比べ、版が変わったら prev（前の版）と changed_at、初めて見たら new_at、消えたものは removed に残す。
  「確認済み」にした版は ack に残し、「更新があったもの」から外す（バージョンアップ作業の管理）。
- ランチャーのアプリの版（tasks.py の refresh_versions）と同じく PowerShell で読むだけ。PowerShell の呼び出しはここの ps_json を使う。
"""
from __future__ import annotations

import base64
import datetime as dt
import json
import os
import plistlib
import re
import subprocess
import sys
import tempfile
from pathlib import Path

import wsl_env
from windows_host import POWERSHELL

PS_LIST = r"""
$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$out = New-Object System.Collections.ArrayList
$roots = @('HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*', 'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*', 'HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*')
foreach ($r in $roots) {
  foreach ($k in Get-ItemProperty $r) {
    if (-not $k.DisplayName -or $k.SystemComponent -eq 1 -or $k.ParentKeyName -or $k.ReleaseType) { continue }
    [void]$out.Add(@{ s = 'win'; n = "$($k.DisplayName)"; v = "$($k.DisplayVersion)"; p = "$($k.Publisher)"; d = "$($k.InstallDate)" })
  }
}
foreach ($a in Get-AppxPackage) {
  if ($a.IsFramework -or $a.SignatureKind -eq 'System' -or $a.IsResourcePackage) { continue }
  $d = ''; if ($a.InstallLocation) { $d = (Get-Item -LiteralPath $a.InstallLocation).LastWriteTime.ToString('yyyyMMdd') }
  [void]$out.Add(@{ s = 'store'; n = "$($a.Name)"; v = "$($a.Version)"; p = "$($a.Publisher)"; d = $d; f = "$($a.PackageFamilyName)" })
}
$out | ConvertTo-Json -Compress
"""


def ps_json(script: str, timeout: int = 90):
    """PowerShell のスクリプトを（-EncodedCommand で）動かし、出力の JSON を返す。"""
    if not Path(POWERSHELL).exists():
        raise RuntimeError("Windows の PowerShell が見つかりません")
    enc = base64.b64encode(script.encode("utf-16-le")).decode()
    r = subprocess.run([POWERSHELL, "-NoProfile", "-NonInteractive", "-EncodedCommand", enc], capture_output=True, timeout=timeout)
    out = r.stdout.decode("utf-8", "replace").lstrip("﻿").strip()
    if not out:
        raise RuntimeError("アプリの一覧を取得できません: " + r.stderr.decode("utf-8", "replace").strip()[:200])
    return json.loads(out[min(i for i in (out.find("["), out.find("{")) if i >= 0):])


def _publisher(p: str) -> str:
    m = re.search(r"\bCN=([^,]+)", p or "")   # ストアのアプリは証明書の名前（CN=Microsoft Corporation, O=…）
    return (m.group(1) if m else p or "").strip().strip('"')


def _date(d: str) -> str | None:
    d = re.sub(r"\D", "", str(d or ""))
    if len(d) != 8:
        return None
    try:
        return dt.date(int(d[:4]), int(d[4:6]), int(d[6:])).isoformat()
    except ValueError:
        return None


def fetch(names: dict[str, str] | None = None) -> list[dict]:
    """[{key, name, version, publisher, date, source}]。names はストアのアプリの表示名（PackageFamilyName → 名前）。"""
    raw = ps_json(PS_LIST)
    raw = raw if isinstance(raw, list) else [raw]
    out, seen = [], set()
    for a in raw:
        src, name = a.get("s"), str(a.get("n") or "").strip()
        if not name:
            continue
        if src == "store":
            fam = str(a.get("f") or "")
            disp = (names or {}).get(fam)
            if not disp:
                continue   # スタートメニューに出ない（使う人が開かない）ストアのパッケージは数えない
            key, name = "store:" + fam, disp
        else:
            key = "win:" + name.lower()
        if key in seen:
            continue
        seen.add(key)
        out.append({"key": key, "name": name, "version": str(a.get("v") or "").strip(), "publisher": _publisher(str(a.get("p") or "")),
                    "date": _date(a.get("d")), "source": "store" if src == "store" else "win"})
    return out


def store_names() -> dict[str, str]:
    """スタートメニューのアプリの名前（PackageFamilyName → 名前）。取れなければ空。"""
    try:
        import launcher_apps
        res = {}
        for a in launcher_apps.start_apps():
            if "!" in a["appid"]:
                res.setdefault(a["appid"].split("!")[0], a["name"])
        return res
    except Exception:
        return {}


def inventory_path(directory: Path) -> Path:
    return directory / ("installed_apps_macos.json" if sys.platform == "darwin" else "installed_apps.json")


def _mac_apps() -> list[dict]:
    """アプリ本体の Info.plist を読む。バンドル内のヘルパーは一覧に入れない。"""
    roots = (Path.home() / "Applications", Path("/Applications"), Path("/System/Applications"))
    apps = {}

    def on_error(error: OSError) -> None:
        if not isinstance(error, FileNotFoundError):
            raise error

    for root in roots:
        for folder, dirs, _ in os.walk(root, onerror=on_error):
            bundles = sorted(name for name in dirs if name.lower().endswith(".app"))
            dirs[:] = sorted(set(dirs) - set(bundles))
            for name in bundles:
                bundle = Path(folder) / name
                plist = bundle / "Contents" / "Info.plist"
                try:
                    with plist.open("rb") as f:
                        info = plistlib.load(f)
                        modified = os.fstat(f.fileno()).st_mtime
                except (FileNotFoundError, plistlib.InvalidFileException, ValueError):
                    continue
                if not isinstance(info, dict):
                    continue
                identifier = str(info.get("CFBundleIdentifier") or bundle.resolve())
                key = "mac:" + identifier
                apps.setdefault(key, {"key": key, "name": str(info.get("CFBundleDisplayName") or info.get("CFBundleName") or bundle.stem),
                                     "version": str(info.get("CFBundleShortVersionString") or info.get("CFBundleVersion") or ""),
                                     "publisher": "", "date": dt.date.fromtimestamp(modified).isoformat(), "source": "mac"})
    return list(apps.values())


def load(f: Path) -> dict:
    try:
        return json.loads(f.read_text(encoding="utf-8"))
    except Exception:
        return {}


def _save(f: Path, doc: dict) -> None:
    f.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=f.parent, encoding="utf-8", mode="w", delete=False) as tmp:
        temp_path = Path(tmp.name)
        try:
            json.dump(doc, tmp, ensure_ascii=False, indent=0)
            tmp.close()
            temp_path.replace(f)
        finally:
            temp_path.unlink(missing_ok=True)


def refresh(f: Path) -> dict:
    """取り直して前回と比べ、保存する。"""
    now = dt.datetime.now().isoformat(timespec="seconds")
    old = load(f)
    prev = {x["key"]: x for x in old.get("items", [])}
    first = not old.get("fetched_at")
    if sys.platform == "darwin":
        found = _mac_apps()
    elif wsl_env.native_linux():
        import linux_apps
        found = linux_apps.inventory()
    else:
        found = fetch(store_names())
    items = []
    for x in found:
        o = prev.pop(x["key"], None) or {}
        n = {**x, "first_seen": o.get("first_seen") or now}
        if o.get("ack"):
            n["ack"] = o["ack"]
        if o and o.get("version") != x["version"] and x["version"]:
            n["prev"], n["changed_at"] = o.get("version"), now
        elif o.get("prev"):
            n["prev"], n["changed_at"] = o["prev"], o.get("changed_at")
        if not o and not first:
            n["new_at"] = now
        elif o.get("new_at"):
            n["new_at"] = o["new_at"]
        items.append(n)
    removed = [{"key": k, "name": v["name"], "version": v.get("version"), "removed_at": now} for k, v in prev.items()]
    keep = [r for r in old.get("removed", []) if r.get("removed_at", "") >= (dt.datetime.now() - dt.timedelta(days=60)).isoformat()]
    doc = {"fetched_at": now, "prev_fetched_at": old.get("fetched_at"), "items": sorted(items, key=lambda x: x["name"].lower()),
           "removed": removed + [r for r in keep if r["key"] not in {x["key"] for x in items}][:200]}
    if sys.platform == "darwin":
        doc["platform"] = "macos"
    elif wsl_env.native_linux():
        doc["platform"] = "linux"
    _save(f, doc)
    return doc


def ack(f: Path, key: str | None) -> dict:
    """更新を「確認済み」にする（key が無ければ、更新があったもの全部）。"""
    doc = load(f)
    for x in doc.get("items", []):
        if (key is None or x["key"] == key) and x.get("prev"):
            x["ack"] = x["version"]
    _save(f, doc)
    return doc


def changed(doc: dict) -> list[dict]:
    return [x for x in doc.get("items", []) if x.get("prev") and x.get("ack") != x["version"]]


if __name__ == "__main__":
    ws = Path(sys.argv[1] if len(sys.argv) > 1 else ".").resolve()
    d = refresh(inventory_path(ws / ".bridge"))
    print(f"{len(d['items'])}件（{d['fetched_at']}）")
    for x in changed(d):
        print(f"  更新: {x['name']} {x['prev']} → {x['version']}")
    for x in [x for x in d["items"] if x.get("new_at") == d["fetched_at"]]:
        print(f"  新しく入った: {x['name']} {x['version']}")
    for x in [r for r in d["removed"] if r["removed_at"] == d["fetched_at"]]:
        print(f"  消えた: {x['name']} {x['version'] or ''}")
