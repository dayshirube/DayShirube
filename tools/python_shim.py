"""AI（Claude Code・Codex）やフックが打つ `python3` を、DayShirube.app に同梱した Python に向ける中継ファイル。

Mac に最初から入る python3 は 3.9（しかもデベロッパツールを入れるまで使えない）ので、Python を入れていない人は
ルール・スキルの `python3 tools/tasks.py …` が動かない。そこで:

  ~/.config/bridge/python-path   同梱の Python の場所。DayShirube.app を開くたびに書く（アプリを動かしても追いつく）
  ~/.local/bin/python3           中継ファイル。上のファイルを読んで、その Python を起動する

中継ファイルを置くのは、3.10 以上の python3 がほかに見つからないときだけ。自分の印が無いファイルは上書きしない。
消せば元に戻る。フックのコマンドは、中継ファイルがあればその絶対パスで書く（command()。フックは PATH が短いことがある）。
"""
from __future__ import annotations

import os
import shlex
import subprocess
import sys
from pathlib import Path

MARK = "# DayShirube python3 shim"


def shim_path() -> Path:
    return Path.home() / ".local" / "bin" / "python3"


def path_file() -> Path:
    return Path.home() / ".config" / "bridge" / "python-path"


SHIM = f"""#!/bin/bash
{MARK}（tools/python_shim.py が置く。DayShirube.app に同梱した Python を起動する。消せば元に戻る）
PY="$(/bin/cat "$HOME/.config/bridge/python-path" 2>/dev/null)"
if [ -x "$PY" ]; then
    export PYTHONPYCACHEPREFIX="${{PYTHONPYCACHEPREFIX:-$HOME/Library/Caches/DayShirube/pycache}}"   # アプリの中に .pyc を書かない
    exec "$PY" "$@"
fi
for p in /opt/homebrew/bin/python3 /usr/local/bin/python3; do
    [ "$p" -ef /usr/bin/python3 ] && continue
    [ -x "$p" ] && exec "$p" "$@"
done
echo "DayShirube の Python が見つかりません。DayShirube.app を一度開いてください。" >&2
exit 127
"""


def is_ours(f: Path | None = None) -> bool:
    f = f or shim_path()
    try:
        return f.is_file() and MARK in f.read_text(encoding="utf-8", errors="replace")[:300]
    except OSError:
        return False


def usable_python(skip: tuple[Path, ...] = ()) -> str | None:
    """Find Python 3.10+ outside the shim and the bundled interpreter."""
    dirs = [Path(d) for d in os.environ.get("PATH", "").split(os.pathsep) if d]
    dirs += [Path("/opt/homebrew/bin"), Path("/usr/local/bin"), Path("/Library/Frameworks/Python.framework/Versions/Current/bin")]
    skip = (shim_path().parent, *skip)
    for d in dict.fromkeys(dirs):
        p = d / "python3"
        if d in skip or not p.is_file() or not os.access(p, os.X_OK):
            continue
        try:
            # Even a version probe of the macOS stub can prompt for developer tools.
            if sys.platform == "darwin" and p.resolve() == Path("/usr/bin/python3").resolve():
                continue
            r = subprocess.run([str(p), "-c", "import sys; sys.exit(sys.version_info < (3, 10))"], capture_output=True, timeout=10)
        except (OSError, subprocess.TimeoutExpired):
            continue
        if r.returncode == 0:
            return str(p)
    return None


def ensure(executable: str, *, has_python=None) -> str:
    """アプリから起動したときに呼ぶ。同梱の Python の場所を書き、要るときだけ中継ファイルを置く。何をしたかを返す。"""
    pf = path_file()
    pf.parent.mkdir(parents=True, exist_ok=True)
    pf.write_text(executable + "\n", encoding="utf-8")
    shim = shim_path()
    if is_ours(shim):
        if shim.read_text(encoding="utf-8") != SHIM:   # 版が変わった
            shim.write_text(SHIM, encoding="utf-8")
        return "中継ファイルはそのまま（場所を更新）"
    if shim.exists() or shim.is_symlink():
        return f"{shim} は別のものなので触りません"
    found = has_python() if has_python else usable_python(skip=(Path(executable).parent,))
    if found:
        return f"Python 3.10 以上がある（{found}）ので、中継ファイルは置きません"
    shim.parent.mkdir(parents=True, exist_ok=True)
    shim.write_text(SHIM, encoding="utf-8")
    shim.chmod(0o755)
    return f"{shim} に中継ファイルを置きました（AI の python3 が同梱の Python で動きます）"


def command() -> str:
    """フックなどに書く Python のコマンド。中継ファイルがあれば絶対パス、無ければ python3。"""
    return shlex.quote(str(shim_path())) if is_ours() else "python3"
