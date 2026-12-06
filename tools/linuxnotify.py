"""Linux のデスクトップ通知サービスに DayShirube の通知を送る。"""
from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
from html import escape
from pathlib import Path
from tempfile import NamedTemporaryFile

APP_ID = "com.dayshirube.DayShirube"
ICON = Path(__file__).resolve().parent.parent / "app" / "brand" / "bridge-64.png"
SERVICE = "org.freedesktop.Notifications"


def _call(method: str, *args: str) -> bool:
    gdbus = shutil.which("gdbus")
    if not gdbus:
        return False
    try:
        result = subprocess.run(
            [gdbus, "call", "--session", "--timeout", "2", "--dest", SERVICE,
             "--object-path", "/org/freedesktop/Notifications", "--method", f"{SERVICE}.{method}",
             "--", *args],
            stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=3,
        )
        return result.returncode == 0
    except (OSError, subprocess.SubprocessError):
        return False


def available() -> bool:
    return sys.platform == "linux" and ICON.is_file() and _call("GetCapabilities")


def opens_url() -> bool:
    return False


def _register_desktop_entry() -> None:
    """GNOME などがアプリ ID から DayShirube の名前とアイコンを探せるようにする。"""
    data_home = Path(os.environ.get("XDG_DATA_HOME", ""))
    if not data_home.is_absolute():
        data_home = Path.home() / ".local" / "share"
    entry = data_home / "applications" / f"{APP_ID}.desktop"
    icon = str(ICON).replace("\\", "\\\\").replace("\n", "\\n").replace("\r", "\\r")
    content = ("[Desktop Entry]\nType=Application\nName=DayShirube\n"
               f"Icon={icon}\nExec=xdg-open http://localhost:8765/\nNoDisplay=true\n")
    try:
        if entry.read_text(encoding="utf-8") == content:
            return
    except FileNotFoundError:
        pass
    entry.parent.mkdir(parents=True, exist_ok=True)
    temp = None
    try:
        with NamedTemporaryFile(mode="w", encoding="utf-8", dir=entry.parent, delete=False) as output:
            temp = Path(output.name)
            output.write(content)
        temp.replace(entry)
    finally:
        if temp is not None:
            temp.unlink(missing_ok=True)


def show(title: str, body: str = "", url: str | None = None, tag: str | None = None,
         sound: bool = False) -> bool:
    """共通の通知引数を受け取る。Linux の通知には現時点でリンクや置き換えを設定しない。"""
    if sys.platform != "linux" or not ICON.is_file():
        return False
    try:
        _register_desktop_entry()
    except (OSError, UnicodeError):
        # 登録できなければ、通知の引数で名前とアイコンを渡す。
        pass
    hints = f"{{'desktop-entry': <'{APP_ID}'>, 'suppress-sound': <{'false' if sound else 'true'}>}}"
    return _call("Notify", "DayShirube", "0", json.dumps(ICON.as_uri(), ensure_ascii=False),
                 json.dumps(title.replace("\0", ""), ensure_ascii=False),
                 json.dumps(escape(body.replace("\0", ""), quote=False), ensure_ascii=False),
                 "[]", hints, "-1")
