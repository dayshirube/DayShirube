"""ファイルを PC の既定のアプリで開く（チャットの「アプリで開く」。PowerPoint・Word・Excel・Keynote などの書類）。

画面の中で表示できない書類だけが対象。開いてよい場所の検査は serve の doc_safe_path（登録フォルダか AI が作ったもの）。
"""
from __future__ import annotations

import os
import subprocess
import sys
from pathlib import Path

OPEN_EXT = {".pptx", ".pptm", ".ppt", ".key", ".docx", ".docm", ".doc", ".pages",
            ".xlsx", ".xlsm", ".xls", ".numbers", ".odp", ".odt", ".ods", ".vsdx"}
EXPLORER = "/mnt/c/Windows/explorer.exe"


def open_with_app(path: Path) -> str:
    """既定のアプリで開く（Mac: open・Windows: 関連付け・WSL: エクスプローラー・Linux: xdg-open）。開いたファイル名を返す"""
    p = str(path)
    if sys.platform == "darwin":
        argv = ["open", p]
    elif os.name == "nt":
        os.startfile(p)  # type: ignore[attr-defined]
        return path.name
    elif Path(EXPLORER).exists():
        win = subprocess.run(["wslpath", "-w", p], capture_output=True, text=True).stdout.strip()
        argv = [EXPLORER, win]
    else:
        argv = ["xdg-open", p]
    subprocess.Popen(argv, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
    return path.name
