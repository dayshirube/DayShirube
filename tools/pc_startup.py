"""PC の状態の「ログイン時に起動するもの」: 起動・ログインのたびに動き出すアプリ・常駐プログラムの一覧（読むだけ。止めるのは OS の設定画面で）。

  python3 tools/pc_startup.py         一覧を出す

- macOS:
  - 常駐プログラム（LaunchAgents）: ~/Library/LaunchAgents（自分）と /Library/LaunchAgents（全員）の plist。許可は要らない。
    launchctl list で今動いているか（pid）も見る。/Library/LaunchDaemons（システム全体のサービス）は数が多く、止める対象でもないので出さない。
  - ログイン項目（システム設定の「ログイン時に開く」）: System Events に聞くので、初回に「Bridge（ターミナルなど）が System Events を
    操作する」許可を求められる。そのため画面のボタンを押したときだけ読む（login_items=True）。
- Windows: スタートアップのアプリ（Win32_StartupCommand。レジストリの Run とスタートアップのフォルダ）。管理者の権限は要らない。
- Desktop Linux: the autostart entries and the enabled user services (pc_health_linux.py).
- 何も変えない・何も保存しない。止めたいときは設定画面へ（open_settings）。
"""
from __future__ import annotations

import json
import os
import plistlib
import re
import subprocess
import sys
from pathlib import Path

import wsl_env

AGENT_DIRS = ((Path.home() / "Library/LaunchAgents", "自分"), (Path("/Library/LaunchAgents"), "全員"))


def _running() -> dict[str, int]:
    """{launchd のラベル: pid}（今動いているものだけ）"""
    out = subprocess.run(["/bin/launchctl", "list"], capture_output=True, timeout=10, encoding="utf-8", errors="replace").stdout
    res = {}
    for line in out.splitlines()[1:]:
        m = re.match(r"(\d+)\s+\S+\s+(.+)", line)
        if m:
            res[m[2].strip()] = int(m[1])
    return res


def _agent_name(label: str, prog: str) -> str:
    app = re.match(r"^(?:.*/)?([^/]+)\.app/", prog or "")
    if app:
        return app[1]
    return label


def _mac_agents() -> list[dict]:
    running = _running()
    out = []
    for d, scope in AGENT_DIRS:
        if not d.is_dir():
            continue
        for f in sorted(d.glob("*.plist")):
            try:
                with f.open("rb") as fh:
                    p = plistlib.load(fh)
            except Exception:
                out.append({"n": f.stem, "kind": f"常駐（{scope}）", "detail": "plist を読めませんでした", "file": str(f)})
                continue
            label = str(p.get("Label") or f.stem)
            prog = str(p.get("Program") or (p.get("ProgramArguments") or [""])[0])
            when = []
            if p.get("RunAtLoad"):
                when.append("ログイン時")
            if p.get("KeepAlive"):
                when.append("常に動かす")
            if p.get("StartInterval"):
                when.append(f"{int(p['StartInterval']) // 60 or 1} 分ごと")
            if p.get("StartCalendarInterval"):
                when.append("決まった時刻")
            if p.get("WatchPaths") or p.get("QueueDirectories"):
                when.append("ファイルの変化で")
            out.append({"n": _agent_name(label, prog), "kind": f"常駐（{scope}）", "label": label, "detail": prog,
                        "when": "・".join(when) or "呼ばれたとき", "disabled": bool(p.get("Disabled")),
                        "running": label in running, "file": str(f)})
    return out


LOGIN_JS = """
function run() {
  const se = Application("System Events");
  return JSON.stringify(se.loginItems().map((i) => ({ n: i.name(), path: i.path(), hidden: i.hidden() })));
}
"""


def _mac_login_items() -> list[dict]:
    r = subprocess.run(["/usr/bin/osascript", "-l", "JavaScript", "-e", LOGIN_JS], capture_output=True, timeout=30, encoding="utf-8", errors="replace")
    if r.returncode != 0:
        err = r.stderr.strip()
        if "-1743" in err or "not allowed" in err.lower() or "許可" in err:
            raise PermissionError("System Events を操作する許可がありません。システム設定 › プライバシーとセキュリティ › オートメーション で、Bridge を動かしているアプリ（ターミナルなど）の System Events をオンにしてください")
        raise RuntimeError(err[:200] or "ログイン項目を読めませんでした")
    return [{"n": i["n"], "kind": "ログイン項目", "detail": i.get("path") or "", "when": "ログイン時" + ("（隠して）" if i.get("hidden") else "")}
            for i in json.loads(r.stdout or "[]")]


PS_STARTUP = r"""
$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
@(Get-CimInstance Win32_StartupCommand | ForEach-Object { @{ n = $_.Name; detail = $_.Command; loc = $_.Location; user = $_.User } }) | ConvertTo-Json -Compress -Depth 3
"""


def _win() -> list[dict]:
    import installed_apps
    r = installed_apps.ps_json(PS_STARTUP, timeout=60) or []
    r = [r] if isinstance(r, dict) else r
    out = []
    for x in r:
        loc = str(x.get("loc") or "")
        kind = "スタートアップのフォルダ" if "Startup" in loc or "スタートアップ" in loc else "レジストリ（Run）"
        scope = "全員" if loc.startswith("HKLM") or "Common" in loc else "自分"
        out.append({"n": x.get("n") or "?", "kind": f"{kind}（{scope}）", "detail": x.get("detail") or "", "when": "ログイン時"})
    return out


def startup(login_items: bool = False) -> dict:
    import datetime as dt
    errors, items = [], []
    if sys.platform == "darwin":
        if login_items:
            try:
                items += _mac_login_items()
            except Exception as ex:
                errors.append(f"ログイン項目: {ex}")
        try:
            items += _mac_agents()
        except Exception as ex:
            errors.append(f"常駐プログラム: {ex}")
    elif wsl_env.native_linux():
        import pc_health_linux
        items += pc_health_linux.startup()
    else:
        try:
            items += _win()
        except Exception as ex:
            errors.append(f"スタートアップ: {ex}")
    return {"at": dt.datetime.now().isoformat(timespec="seconds"), "items": items, "errors": errors,
            "login_items": login_items, "platform": "macos" if sys.platform == "darwin" else "linux" if wsl_env.native_linux() else "windows"}


def open_settings() -> None:
    if sys.platform == "darwin":
        subprocess.run(["/usr/bin/open", "x-apple.systempreferences:com.apple.LoginItems-Settings.extension"], check=True, timeout=10)
    else:
        from pc_health import EXPLORER
        subprocess.Popen([EXPLORER, "ms-settings:startupapps"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


if __name__ == "__main__":
    print(json.dumps(startup("--login" in sys.argv), ensure_ascii=False, indent=1))
