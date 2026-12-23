"""Manage the installed Windows app's shortcut in the current user's Startup folder."""
from __future__ import annotations

import ctypes
import os
import subprocess
import tempfile
from pathlib import Path
from uuid import UUID

from windows_host import POWERSHELL

PRODUCTS = {"DayShirube": "DayShirube", "DayShirubePreview": "DayShirube Preview"}
STARTUP_FOLDER = UUID("b97d20bb-f46a-4c97-ba10-5e3608430854")
KF_FLAG_DONT_VERIFY = 0x4000
CREATE_SHORTCUT = r"""
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$shell = New-Object -ComObject WScript.Shell
$link = $shell.CreateShortcut($env:DAYSHIRUBE_SHORTCUT_PATH)
$link.TargetPath = $env:DAYSHIRUBE_SHORTCUT_EXE
$link.Arguments = $env:DAYSHIRUBE_SHORTCUT_ARGS
$link.WorkingDirectory = Split-Path -Parent $link.TargetPath
$link.Save()
"""


def _product(core: Path) -> str | None:
    local = os.environ.get("LOCALAPPDATA")
    if not local or not (core / "DayShirube.exe").is_file():
        return None
    programs = Path(local) / "Programs"
    return next((label for folder, label in PRODUCTS.items() if core == programs / folder / "app"), None)


def supported(core: Path) -> bool:
    return _product(core) is not None


def _startup_dir() -> Path:
    folder_id = (ctypes.c_ubyte * 16).from_buffer_copy(STARTUP_FOLDER.bytes_le)
    path = ctypes.c_wchar_p()
    result = ctypes.windll.shell32.SHGetKnownFolderPath(
        ctypes.byref(folder_id), KF_FLAG_DONT_VERIFY, None, ctypes.byref(path))
    try:
        if result or not path.value:
            raise OSError("Could not locate the Windows Startup folder")
        return Path(path.value)
    finally:
        ctypes.windll.ole32.CoTaskMemFree(path)


def enabled(core: Path) -> bool:
    label = _product(core)
    try:
        return bool(label and (_startup_dir() / f"{label}.lnk").is_file())
    except OSError:
        return False


def configure(core: Path, workspace: Path, *, enable: bool) -> None:
    label = _product(core)
    if label is None:
        raise ValueError("Install DayShirube with Windows Setup to configure startup")
    folder = _startup_dir()
    link = folder / f"{label}.lnk"
    if not enable:
        link.unlink(missing_ok=True)
        return

    folder.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="dayshirube-", dir=folder) as directory:
        staged = Path(directory) / link.name
        env = {**os.environ, "DAYSHIRUBE_SHORTCUT_PATH": str(staged),
               "DAYSHIRUBE_SHORTCUT_EXE": str(core / "DayShirube.exe"),
               "DAYSHIRUBE_SHORTCUT_ARGS": subprocess.list2cmdline(["--minimized", "--workspace", str(workspace)])}
        try:
            result = subprocess.run([POWERSHELL, "-NoProfile", "-NonInteractive", "-Command", CREATE_SHORTCUT],
                                    env=env, capture_output=True, encoding="utf-8", errors="replace",
                                    creationflags=subprocess.CREATE_NO_WINDOW, timeout=10)
        except subprocess.TimeoutExpired as ex:
            raise OSError("Timed out creating the Windows Startup shortcut") from ex
        if result.returncode or not staged.is_file():
            raise OSError("Could not create the Windows Startup shortcut")
        staged.replace(link)
