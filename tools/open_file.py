"""Hand a file in the chat to the rest of the PC: open it in its default app, show it in the file manager, or copy the file itself.

serve decides which files are allowed (doc_safe_path / doc_safe_any: registered folders, or made by the AI).
"""
from __future__ import annotations

import base64
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path

import linux_session

OPEN_EXT = {".pptx", ".pptm", ".ppt", ".key", ".docx", ".docm", ".doc", ".pages",
            ".xlsx", ".xlsm", ".xls", ".numbers", ".odp", ".odt", ".ods", ".vsdx"}
EXPLORER = "/mnt/c/Windows/explorer.exe"
POWERSHELL = "/mnt/c/Windows/System32/WindowsPowerShell/v1.0/powershell.exe"
# Puts the file (not its path or contents) on the pasteboard, as Finder's Copy does. The path arrives as an argument, never as code.
MAC_COPY = """ObjC.import("AppKit");
function run(argv) {
  const board = argv[1] ? $.NSPasteboard.pasteboardWithName(argv[1]) : $.NSPasteboard.generalPasteboard;
  board.clearContents;
  if (!board.writeObjects($([$.NSURL.fileURLWithPath(argv[0])]))) throw new Error("pasteboard");
}"""


def _start(argv: list[str]) -> None:
    subprocess.Popen(argv, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)


def _windows_path(path: Path) -> str:
    """The path as Windows apps see it. Under WSL it is translated."""
    if os.name == "nt":
        return str(path)
    return subprocess.run(["wslpath", "-w", str(path)], capture_output=True, text=True, check=True).stdout.strip()


def open_with_app(path: Path) -> str:
    """Open in the default app (Mac: open, Windows: association, WSL: Explorer, Linux: xdg-open). Returns the file name."""
    if sys.platform == "darwin":
        _start(["open", str(path)])
    elif os.name == "nt":
        os.startfile(str(path))  # type: ignore[attr-defined]
    elif Path(EXPLORER).exists():
        _start([EXPLORER, _windows_path(path)])
    else:
        linux_session.ensure()
        _start(["xdg-open", str(path)])
    return path.name


def reveal(path: Path) -> str:
    """Show the file selected in Finder / Explorer. Linux opens the folder it is in. Returns the file name."""
    if sys.platform == "darwin":
        _start(["open", "-R", str(path)])
    elif os.name == "nt" or Path(EXPLORER).exists():
        _start(["explorer.exe" if os.name == "nt" else EXPLORER, "/select,", _windows_path(path)])
    else:
        linux_session.ensure()
        _start(["xdg-open", str(path.parent)])
    return path.name


def powershell_copy(path: str) -> list[str]:
    """Arguments that copy a file on Windows. PowerShell also ends a string at a curly quote, so every kind is doubled."""
    quoted = re.sub("['\u2018\u2019\u201a\u201b]", r"\g<0>\g<0>", path)
    script = f"$ErrorActionPreference = 'Stop'; Set-Clipboard -LiteralPath '{quoted}'"
    return ["-NoProfile", "-NonInteractive", "-EncodedCommand", base64.b64encode(script.encode("utf-16-le")).decode()]


def _linux_copy(path: Path) -> str:
    """File managers and browsers paste a text/uri-list. The tool stays in the background to hand it over, so its output is not read."""
    linux_session.ensure()
    wayland = os.environ.get("WAYLAND_DISPLAY") and shutil.which("wl-copy")
    argv = [wayland, "--type", "text/uri-list"] if wayland else [shutil.which("xclip"), "-selection", "clipboard", "-t", "text/uri-list"]
    if not argv[0]:
        raise OSError("ファイルのコピーには wl-clipboard（Wayland）か xclip が必要です。入れるまではフォルダで表示してください")
    try:
        subprocess.run(argv, input=path.resolve().as_uri().encode() + b"\r\n", stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=15, check=True)
    except (OSError, subprocess.SubprocessError) as ex:
        raise OSError("クリップボードに入れられませんでした") from ex
    return path.name


def copy_file(path: Path, board: str = "") -> str:
    """Copy the file itself, ready to paste into a post, a mail or a folder. `board` names another pasteboard (tests). Returns the file name."""
    if sys.platform == "darwin":
        argv = ["osascript", "-l", "JavaScript", "-e", MAC_COPY, str(path), *([board] if board else [])]
    elif os.name == "nt" or Path(POWERSHELL).exists():
        argv = ["powershell.exe" if os.name == "nt" else POWERSHELL, *powershell_copy(_windows_path(path))]
    else:
        return _linux_copy(path)
    try:
        subprocess.run(argv, stdin=subprocess.DEVNULL, capture_output=True, timeout=15, check=True)
    except (OSError, subprocess.SubprocessError) as ex:
        raise OSError("クリップボードに入れられませんでした") from ex
    return path.name
