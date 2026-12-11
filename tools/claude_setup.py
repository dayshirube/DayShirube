"""Bridge が使う Claude Code（claude コマンド）を探す。

  python3 tools/claude_setup.py status   今使われる claude の場所・版・どこで見つけたか

探す順（docs/agents.md）:
  1. 環境変数 BRIDGE_CLAUDE_BIN（場所を決め打ちしたいとき）
  2. PATH
  3. よく入る場所（PATH に無くても。サービスから動かすと PATH が短いため）
     ~/.local/bin/claude（公式のインストーラ）・~/.claude/local/claude（古い local 版）・
     /opt/homebrew/bin・/usr/local/bin・nvm の npm 版
  4. Claude デスクトップアプリ（Mac）に同梱の claude
     ~/Library/Application Support/Claude/claude-code/<版>/<ID>/claude.app/Contents/MacOS/claude
     アプリが更新すると場所が変わるので、リンクを作らず毎回いちばん新しい版を探す。
"""
from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
from pathlib import Path


def home() -> Path:
    return Path.home()


def desktop_root() -> Path:
    return home() / "Library" / "Application Support" / "Claude" / "claude-code"


def _ok(p: Path) -> bool:
    return p.is_file() and os.access(p, os.X_OK)


def _ver_key(name: str) -> tuple:
    try:
        return tuple(int(x) for x in name.split("."))
    except ValueError:
        return ()


def desktop_bin() -> str | None:
    """Claude デスクトップアプリ同梱の claude（いちばん新しい版。確認済みの印 .verified があるものを先に）。"""
    root = desktop_root()
    if not root.is_dir():
        return None
    found = []
    for vdir in root.iterdir():
        if not vdir.is_dir() or not _ver_key(vdir.name):
            continue
        for idir in vdir.iterdir():
            exe = idir / "claude.app" / "Contents" / "MacOS" / "claude"
            if _ok(exe):
                found.append(((idir / ".verified").exists(), _ver_key(vdir.name), str(exe)))
    return max(found)[2] if found else None


def _candidates() -> list[tuple[str, Path]]:
    h = home()
    out = [("local", h / ".local" / "bin" / "claude"), ("local", h / ".claude" / "local" / "claude"),
           ("brew", Path("/opt/homebrew/bin/claude")), ("brew", Path("/usr/local/bin/claude"))]
    out += [("nvm", c) for c in sorted(h.glob(".nvm/versions/node/*/bin/claude"), reverse=True)]
    return out


def find() -> tuple[str | None, str | None]:
    """(場所, どこで見つけたか)。見つけた先: env / path / local / brew / nvm / desktop。"""
    env = os.environ.get("BRIDGE_CLAUDE_BIN")
    if env and _ok(Path(env)):
        return env, "env"
    if sys.platform == "win32":
        from windows_cli import find_executable, user_app_data

        npm = user_app_data("APPDATA", "Roaming") / "npm"
        b = find_executable(("claude.exe", "node_modules/@anthropic-ai/claude-code/bin/claude.exe"),
                            home() / ".local/bin", npm)
        if b:
            return b, "windows"
    b = shutil.which("claude")
    if b:
        return b, "path"
    for src, c in _candidates():
        if _ok(c):
            return str(c), src
    d = desktop_bin()
    return (d, "desktop") if d else (None, None)


def find_bin() -> str | None:
    return find()[0]


def auth_status(exe: str, env: dict | None = None) -> bool | None:
    """公式 CLI でログイン状態を確認する。判定できないときは None。env: 追加した接続の環境（CLAUDE_CONFIG_DIR）"""
    try:
        result = subprocess.run([exe, "auth", "status"], capture_output=True, text=True, timeout=20, env=env)
        logged_in = json.loads(result.stdout).get("loggedIn")
    except (OSError, ValueError, AttributeError, subprocess.TimeoutExpired):
        return None
    return logged_in if isinstance(logged_in, bool) else None


SOURCE_LABEL = {"env": "BRIDGE_CLAUDE_BIN", "path": "PATH", "local": "公式のインストーラ", "brew": "Homebrew など",
                "nvm": "npm（nvm）", "desktop": "Claude デスクトップアプリに同梱", "windows": "Windows"}


def status() -> dict:
    exe, src = find()
    ver = None
    if exe:
        try:
            ver = subprocess.run([exe, "--version"], capture_output=True, text=True, timeout=15).stdout.strip().splitlines()[0]
        except Exception:
            pass
    return {"path": exe, "source": src, "source_label": SOURCE_LABEL.get(src or ""), "version": ver}


def main(argv: list[str]) -> int:
    if (argv[:1] or ["status"])[0] != "status":
        print(__doc__)
        return 2
    s = status()
    if not s["path"]:
        print("claude が見つかりません。Claude Code を入れるか、Claude デスクトップアプリ（Mac）を入れて一度 Code タブを開いてください")
        return 1
    print(f"claude: {s['path']}（{s['source_label']}・版 {s['version'] or '不明'}）")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
