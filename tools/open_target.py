"""The command that opens a website, an app, a folder or a program on Windows, WSL and desktop Linux (the Mac side is launcher_home.mac_argv).

Shared by the launcher, "Try it" in its dialog and the links of a project. The caller starts the returned arguments; nothing goes through a shell.
A website opens in Chrome when Chrome is there, as before, and otherwise in the default browser.
"""
from __future__ import annotations

import os
from pathlib import Path
import re
import shutil

import linux_session
import wsl_env
import windows_host

LINUX_CHROME = ("google-chrome", "google-chrome-stable", "chromium", "chromium-browser")


def find_chrome(chosen: str = "") -> str | None:
    """Chrome on this PC. `chosen` is chrome_path in launcher.yaml, which wins when it exists."""
    if chosen and Path(chosen).is_file():
        return chosen
    if wsl_env.native_linux():
        return next((p for name in LINUX_CHROME if (p := shutil.which(name))), None)
    places = [Path(windows_host.CHROME)]
    if windows_host.NATIVE:   # 32-bit and per-user installations
        places += [Path(os.environ[key]) / "Google" / "Chrome" / "Application" / "chrome.exe"
                   for key in ("ProgramFiles(x86)", "LOCALAPPDATA") if os.environ.get(key)]
    return next((str(p) for p in places if p.is_file()), None)


def _default(url: str) -> list[str]:
    if wsl_env.native_linux():
        return ["xdg-open", url]
    return [str(windows_host.SYSTEM32 / "rundll32.exe"), "url.dll,FileProtocolHandler", url]


def argv(kind: str, target: str, *, profile: str = "", chrome: str = "", args: list | None = None) -> list[str]:
    """kind: url / app / open / exe, or link for an address that its own app opens (onenote:)."""
    linux = wsl_env.native_linux()
    linux_session.ensure()
    if kind == "url":
        if not re.match(r"^https?://", target):
            raise ValueError("Web サイトは http:// か https:// で始めてください")
        browser = find_chrome(chrome)
        return [browser, *([f"--profile-directory={profile}"] if profile else []), target] if browser else _default(target)
    if kind == "app":
        if linux:
            import linux_apps
            return linux_apps.argv(target)
        import launcher_apps
        if not launcher_apps.APPID_RE.match(target):
            raise ValueError("AppID が不正です")
        return [windows_host.EXPLORER, "shell:AppsFolder\\" + target]
    if kind == "link":
        return _default(target) if linux else [windows_host.EXPLORER, target]
    if kind not in ("open", "exe"):
        raise ValueError("種類が不正です")
    if not Path(target).exists():
        raise ValueError(f"パスが存在しません: {target}")
    if kind == "exe":
        return [target, *map(str, args or [])]
    return ["xdg-open", target] if linux else [windows_host.EXPLORER, windows_host.windows_path(target)]
