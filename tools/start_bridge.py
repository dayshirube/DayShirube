"""Windows のショートカットから、選んだワークスペースの DayShirube を開く。"""

import hashlib
import json
import os
import socket
import subprocess
import sys
import time
from pathlib import Path


def fingerprint(path: Path) -> str:
    return hashlib.sha256(os.fsencode(path.resolve())).hexdigest()


def browser_command(windows_system: Path, url: str) -> list[str]:
    preference = Path.home() / ".config" / "bridge" / "browser"
    browser = preference.read_text(encoding="utf-8").strip().lower() if preference.is_file() else "default"
    choices = {"default": [], "chrome": ["chrome.exe"], "edge": ["msedge.exe"]}
    if browser not in choices:
        raise ValueError("DayShirube の browser 設定は default / chrome / edge のいずれかにしてください。")
    return [str(windows_system / "cmd.exe"), "/d", "/c", "start", "", *choices[browser], url]


def open_in_browser(workspace: Path, windows_system: Path, port: int) -> None:
    url = f"http://localhost:{port}/"
    expected = {"workspace": fingerprint(workspace), "core": fingerprint(Path(__file__).parent.parent)}
    deadline = time.monotonic() + 30
    while time.monotonic() < deadline:
        # Windows 側から届くことと、起動したワークスペースが一致することを確認する。
        check = subprocess.run(
            [str(windows_system / "curl.exe"), "--noproxy", "*", "--fail", "--silent", "--max-time", "2",
             "-H", "X-Focus: 1", url + "api/health"],
            capture_output=True, timeout=4,
        )
        if check.returncode == 0:
            try:
                health = json.loads(check.stdout)
            except ValueError:
                health = None
            if isinstance(health, dict) and all(health.get(key) == value for key, value in expected.items()):
                subprocess.run(browser_command(windows_system, url),
                               check=True, timeout=10)
                return
            if health:
                raise RuntimeError(f"ポート {port} の DayShirube は別の本体またはワークスペースです。")
        time.sleep(0.3)
    raise RuntimeError(f"Windows から指定した DayShirube に接続できません。ポート {port} を確認してください。")


def main() -> int:
    workspace = Path.cwd().resolve()
    state = Path.home() / ".local" / "share" / "bridge"
    state.mkdir(parents=True, exist_ok=True)
    log_path = state / "serve-shortcut.log"
    with log_path.open("a", encoding="utf-8", buffering=1) as log:
        server = None
        try:
            if len(sys.argv) not in (2, 3):
                raise RuntimeError("Windows のシステムフォルダが渡されていません。ショートカットを作り直してください。")
            windows_system = Path(subprocess.check_output(
                ["wslpath", "-u", sys.argv[1]], text=True, timeout=5,
            ).rstrip("\n"))
            port = int(sys.argv[2]) if len(sys.argv) == 3 else 8765
            if not 1 <= port <= 65535:
                raise ValueError("ポート番号が不正です。")
            if not (workspace / "data" / "profile.yaml").is_file():
                raise RuntimeError(f"DayShirube のワークスペースがありません: {workspace}")
            with socket.socket() as probe:
                probe.settimeout(1)
                listening = probe.connect_ex(("127.0.0.1", port)) == 0
            if not listening:
                tasks = Path(__file__).resolve().with_name("tasks.py")
                server = subprocess.Popen(
                    [sys.executable, "-u", str(tasks), "serve", str(port)],
                    cwd=workspace, env={**os.environ, "BRIDGE_HOME": str(workspace)},
                    stdout=log, stderr=subprocess.STDOUT,
                )
            open_in_browser(workspace, windows_system, port)
            print(f"DayShirube の設定で選んだブラウザで開きました: {workspace}", file=log)
            return server.wait() if server else 0
        except (OSError, ValueError, RuntimeError, subprocess.SubprocessError) as error:
            print(f"DayShirube の起動に失敗しました: {error}", file=log)
            print(f"DayShirube の起動に失敗しました。ログ: {log_path}", file=sys.stderr)
            if server and server.poll() is None:
                server.terminate()
                server.wait()
            return 1


if __name__ == "__main__":
    sys.exit(main())
