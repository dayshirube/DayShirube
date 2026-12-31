"""Put DayShirube in the application menu of a desktop Linux (setup.py --desktop-shortcut). Opening it starts the server when needed, then the browser."""
from __future__ import annotations

import os
from pathlib import Path
import sys


def _quote(value: str) -> str:
    """One argument of Exec=: quoted, then escaped once more because every value of a .desktop file is."""
    inside = "".join("\\" + c if c in '"`$\\' else c for c in value).replace("%", "%%")
    return f'"{inside}"'.replace("\\", "\\\\")


def entry_path() -> Path:
    return Path(os.environ.get("XDG_DATA_HOME") or Path.home() / ".local" / "share") / "applications" / "dayshirube.desktop"


def install(core: Path, ws: Path) -> list[str]:
    import onboarding
    words = [sys.executable, str(core / "tools" / "first_run.py"), "--workspace", str(ws), "--detach"]
    if any("\n" in w for w in words):
        return ["⚠ フォルダの名前に改行があるため、アプリの一覧には加えませんでした"]
    entry = entry_path()
    entry.parent.mkdir(parents=True, exist_ok=True)
    icon = str(core / "app" / "brand" / "bridge-64.png").replace("\\", "\\\\")
    entry.write_text("[Desktop Entry]\nType=Application\nName=DayShirube\nCategories=Office;\n"
                     f"Icon={icon}\nExec={' '.join(map(_quote, words))}\n", encoding="utf-8")
    onboarding.mark_desktop_shortcut(entry)
    return [f"アプリの一覧: DayShirube（{entry}）"]


def remove() -> list[str]:
    import onboarding
    entry = entry_path()
    onboarding.mark_desktop_shortcut(None)
    if not entry.is_file():
        return []
    entry.unlink()
    return [f"削除: {entry}"]
