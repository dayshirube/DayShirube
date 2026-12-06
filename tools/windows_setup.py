"""WSL から Windows のデスクトップに Bridge の起動ショートカットを置く。"""
from __future__ import annotations

import base64
import os
import subprocess
from pathlib import Path

PORT = 8765


def _ps(script: str) -> str:
    """PowerShell を動かして標準出力を返す（文字化けしないよう UTF-8 で受け取る）。"""
    pre = "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8\n"
    enc = base64.b64encode((pre + script).encode("utf-16-le")).decode("ascii")
    r = subprocess.run(["powershell.exe", "-NoProfile", "-NonInteractive", "-EncodedCommand", enc], capture_output=True, timeout=60)
    if r.returncode:
        raise RuntimeError(r.stderr.decode("utf-8", "replace").strip()[:300] or "PowerShell が失敗しました")
    return r.stdout.decode("utf-8", "replace").strip()


def _q(s: str) -> str:
    """PowerShell の '…' 文字列"""
    return "'" + s.replace("'", "''") + "'"


def _wslpath(win: str) -> Path:
    return Path(subprocess.run(["wslpath", "-u", win], capture_output=True, text=True, check=True).stdout.strip())


def available() -> bool:
    return bool(os.environ.get("WSL_DISTRO_NAME")) and subprocess.run(["which", "powershell.exe"], capture_output=True).returncode == 0


def install_desktop_shortcut(core: Path, ws: Path, port: int = PORT, name: str = "Bridge") -> list[str]:
    if not available():
        return ["⚠ WSL の外（Windows）に届かないため、デスクトップのショートカットは作りませんでした"]
    distro = os.environ["WSL_DISTRO_NAME"]
    if not distro or any(c in distro for c in ' "&|<>^'):
        return [f"⚠ WSL のディストリビューション名（{distro}）が想定外なので、ショートカットは作りませんでした"]
    desktop_win, local_win, windir = _ps(
        "[Environment]::GetFolderPath('Desktop'); $env:LOCALAPPDATA; $env:WINDIR"
    ).splitlines()
    app_dir_win = local_win + "\\Bridge"
    lnk_win = desktop_win + f"\\{name}.lnk"
    system32 = windir + "\\System32"
    wsl_win = system32 + "\\wsl.exe"
    vbs_win = app_dir_win + "\\OpenBridge.vbs"
    wscript_win = system32 + "\\wscript.exe"
    args = subprocess.list2cmdline([
        "--distribution", distro, "--cd", str(ws), "--exec", "python3",
        str(core / "tools" / "start_bridge.py"), system32, str(port),
    ])
    if "\r" in args or "\n" in args:
        raise ValueError("ショートカットの引数に改行は使えません。")
    icon = system32 + '\\imageres.dll,14'
    _ps(f"""$ErrorActionPreference = 'Stop'
$shell = New-Object -ComObject WScript.Shell
$linkPath = {_q(lnk_win)}
$s = $shell.CreateShortcut($linkPath)
if (Test-Path -LiteralPath $linkPath) {{
    $legacy = $s.TargetPath -eq {_q(wscript_win)} -and $s.Arguments.Trim([char]34) -eq {_q(vbs_win)}
    $bridge = $s.TargetPath -eq {_q(wsl_win)} -and $s.Arguments -match ' --exec python3 .*/tools/start_bridge\\.py("?( |$))'
    if (!$legacy -and !$bridge) {{ throw "既存のショートカットは別のアプリを指しています: $linkPath" }}
}}
$s.TargetPath = {_q(wsl_win)}
$s.Arguments = {_q(args)}
$s.WorkingDirectory = {_q(system32)}
$s.WindowStyle = 7
$s.Description = 'Bridge を開く（WSL で起動して既定のブラウザで表示）'
$s.IconLocation = {_q(icon)}
$s.Save()""")
    import onboarding
    onboarding.mark_desktop_shortcut(_wslpath(lnk_win))
    return [f"デスクトップ: {lnk_win}（ダブルクリックで、起動してからブラウザで開く）"]


def remove_desktop_shortcut(name: str = "Bridge") -> list[str]:
    if not available():
        return []
    info = _ps("[Environment]::GetFolderPath('Desktop'); $env:LOCALAPPDATA").splitlines()
    out = []
    for win in (info[0].strip() + f"\\{name}.lnk", info[1].strip() + "\\Bridge\\OpenBridge.vbs"):
        p = _wslpath(win)
        if p.exists():
            p.unlink()
            out.append(f"削除: {win}")
    import onboarding
    onboarding.mark_desktop_shortcut(None)
    return out
