"""Windows の OS コマンドを、Windows の Python と WSL の双方から呼ぶ。"""
import os
import subprocess
import sys
from pathlib import Path

NATIVE = sys.platform == "win32"
WINDOWS = Path(os.environ.get("SystemRoot", r"C:\Windows")) if NATIVE else Path("/mnt/c/Windows")
STORE = NATIVE and os.environ.get("BRIDGE_WINDOWS_STORE") == "1"   # the Microsoft Store package (set by DayShirube.exe)
SYSTEM32 = WINDOWS / "System32"
POWERSHELL = str(SYSTEM32 / "WindowsPowerShell" / "v1.0" / "powershell.exe")
EXPLORER = str(WINDOWS / "explorer.exe")
PROGRAM_FILES = Path(os.environ.get("ProgramFiles", r"C:\Program Files")) if NATIVE else Path("/mnt/c/Program Files")
CHROME = str(PROGRAM_FILES / "Google" / "Chrome" / "Application" / "chrome.exe")


def windows_path(path: str) -> str:
    if NATIVE:
        return str(Path(path).resolve())
    result = subprocess.run(["wslpath", "-w", path], check=True, capture_output=True, encoding="utf-8", timeout=5)
    return result.stdout.strip()
