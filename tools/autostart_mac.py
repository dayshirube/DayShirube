#!/usr/bin/env python3
"""Mac の自動起動: ログインしたら編集モード（serve）を裏で起動し、落ちたら起動し直す（launchd の LaunchAgent）。

  python3 tools/autostart_mac.py install [--port 8765]     登録して今すぐ起動（BRIDGE_HOME のワークスペース）
  python3 tools/autostart_mac.py uninstall [--port 8765]   登録を消して止める
  python3 tools/autostart_mac.py status [--port 8765]      状態を表示
  （bash tools/autostart.sh install|uninstall|status も、Mac ではここを呼ぶ）

- 置き場所: ~/Library/LaunchAgents/com.dayshirube.serve.plist（ポートが 8765 以外なら com.dayshirube.serve.<ポート>）。
- 中身は first_run.py --workspace <ワークスペース> --no-open を前面で動かす（PyYAML・PATH の用意は first_run と同じ）。
  同じワークスペースの serve が既に動いていれば何もせず終わる（成功の終わり方なので launchd は起こし直さない）。
  落ちたとき（成功以外の終わり方）だけ launchd が起こし直す（30 秒あける）。
- Python は登録したときのもの（launchd の PATH の /usr/bin/python3 は古くて動かないため）。
  PATH も登録したときのものを渡す（チャットが claude・codex・node を見つけられるように）。
- ログは <ワークスペース>/.bridge/autostart.log。管理者の権限は要らない（自分のログインの分だけ）。
"""
from __future__ import annotations

import os
import plistlib
import subprocess
import sys
import urllib.request
from pathlib import Path

CORE = Path(__file__).resolve().parent.parent
AGENTS = Path.home() / "Library" / "LaunchAgents"
LABEL = "com.dayshirube.serve"


def label(port: int = 8765) -> str:
    return LABEL if port == 8765 else f"{LABEL}.{port}"


def plist_path(port: int = 8765) -> Path:
    return AGENTS / f"{label(port)}.plist"


def _domain() -> str:
    return f"gui/{os.getuid()}"


def _launchctl(*args: str) -> subprocess.CompletedProcess:
    return subprocess.run(["/bin/launchctl", *args], capture_output=True, text=True, timeout=30)


def workspace() -> Path:
    """BRIDGE_HOME → 今のフォルダ → ~/.config/bridge/home（tasks.py と同じ順）。ワークスペースでなければ例外"""
    sys.path.insert(0, str(CORE / "tools"))
    import first_run
    for v in (os.environ.get("BRIDGE_HOME"), os.getcwd()):
        if v and first_run.is_workspace(Path(v)):
            return Path(v).expanduser().resolve()
    ws = first_run.find_workspace(None)
    if ws and first_run.is_workspace(ws):
        return ws
    raise SystemExit("ワークスペースが分かりません。BRIDGE_HOME=<ワークスペース> を付けて実行してください")


def build(ws: Path, port: int = 8765, python: str | None = None, path_env: str | None = None) -> dict:
    """LaunchAgent の中身（plist の辞書）"""
    log = str(ws / ".bridge" / "autostart.log")
    return {
        "Label": label(port),
        "ProgramArguments": [python or sys.executable, str(CORE / "tools" / "first_run.py"),
                             "--workspace", str(ws), "--port", str(port), "--no-open"],
        "WorkingDirectory": str(ws),
        "EnvironmentVariables": {"BRIDGE_HOME": str(ws), "PATH": path_env or os.environ.get("PATH", "/usr/bin:/bin")},
        "RunAtLoad": True,
        "KeepAlive": {"SuccessfulExit": False},
        "ThrottleInterval": 30,
        "ProcessType": "Interactive",
        "StandardOutPath": log,
        "StandardErrorPath": log,
    }


def installed(port: int = 8765) -> dict | None:
    """登録してある中身（無ければ None）"""
    try:
        with plist_path(port).open("rb") as f:
            return plistlib.load(f)
    except (OSError, plistlib.InvalidFileException, ValueError):
        return None


def installed_workspace(port: int = 8765) -> Path | None:
    d = installed(port)
    v = ((d or {}).get("EnvironmentVariables") or {}).get("BRIDGE_HOME")
    return Path(v) if v else None


def enabled(port: int = 8765) -> bool:
    return plist_path(port).is_file()


def install(ws: Path, port: int = 8765) -> list[str]:
    (ws / ".bridge").mkdir(parents=True, exist_ok=True)
    AGENTS.mkdir(parents=True, exist_ok=True)
    f = plist_path(port)
    _launchctl("bootout", f"{_domain()}/{label(port)}")   # 前の登録があれば外す（無ければ失敗してよい）
    tmp = f.with_name(f.name + ".tmp")
    with tmp.open("wb") as out:
        plistlib.dump(build(ws, port), out)
    tmp.replace(f)
    r = _launchctl("bootstrap", _domain(), str(f))
    if r.returncode:
        raise SystemExit(f"launchd に登録できませんでした: {(r.stderr or r.stdout).strip()[:300]}")
    return [f"ログイン時の自動起動に登録しました: {f}", f"データ: {ws}（ポート {port}）",
            "今動いている同じワークスペースの DayShirube があれば、そのまま使います"]


def uninstall(port: int = 8765) -> list[str]:
    _launchctl("bootout", f"{_domain()}/{label(port)}")
    f = plist_path(port)
    if f.exists():
        f.unlink()
        return [f"自動起動をやめました（{f} を消しました。自動起動から動いていた DayShirube も止まります）"]
    return ["自動起動は登録されていません"]


def status(port: int = 8765) -> list[str]:
    r = _launchctl("print", f"{_domain()}/{label(port)}")
    state = next((ln.split("=", 1)[1].strip() for ln in r.stdout.splitlines() if ln.strip().startswith("state =")), "") if r.returncode == 0 else ""
    ws = installed_workspace(port)
    try:
        code = urllib.request.urlopen(f"http://127.0.0.1:{port}/", timeout=2).status
    except Exception:
        code = "接続できない"
    return [f"登録:   {'あり（' + str(ws) + '）' if enabled(port) else 'なし'}",
            f"launchd: {state or ('読み込まれていない' if enabled(port) else '-')}",
            f"接続:   http://localhost:{port}/ → {code}"]


def main(argv: list[str]) -> int:
    cmd = argv[0] if argv else "status"
    port = int(argv[argv.index("--port") + 1]) if "--port" in argv and argv.index("--port") + 1 < len(argv) else 8765
    if cmd == "install":
        out = install(workspace(), port)
    elif cmd == "uninstall":
        out = uninstall(port)
    elif cmd == "status":
        out = status(port)
    else:
        print(__doc__)
        return 1
    print("\n".join(out))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
