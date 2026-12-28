"""Run a command in a terminal window of a desktop Linux."""
from __future__ import annotations

import os
from pathlib import Path
import shutil
import subprocess

import linux_session

# What goes between the terminal and the command. The first two follow the person's own choice of terminal.
TERMINALS = {
    "xdg-terminal-exec": (), "x-terminal-emulator": ("-e",), "ptyxis": ("--",), "gnome-terminal": ("--",), "kgx": ("--",),
    "konsole": ("-e",), "xfce4-terminal": ("-x",), "mate-terminal": ("-x",), "kitty": (), "ghostty": ("-e",), "alacritty": ("-e",),
    "foot": (), "wezterm": ("start", "--"), "xterm": ("-e",),
}
# A window closes with its command, so an error would vanish: keep it until Enter is pressed
HOLD = '"$@" || read -r _'


def _find() -> list[str] | None:
    return next(([exe, *args] for name, args in TERMINALS.items() if (exe := shutil.which(name))), None)


def available() -> bool:
    linux_session.ensure()
    return any(os.environ.get(n) for n in linux_session.DISPLAYS) and _find() is not None


def run(argv: list[str]) -> None:
    terminal = _find() if available() else None
    if not terminal:
        raise OSError("ターミナルを開けませんでした。")
    proc = subprocess.Popen([*terminal, "/bin/sh", "-c", HOLD, "sh", *argv], cwd=Path.home(), stdin=subprocess.DEVNULL,
                            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
    try:
        if proc.wait(1):
            raise OSError("ターミナルを開けませんでした。")
    except subprocess.TimeoutExpired:   # some terminals stay until the window is closed, others hand it over and end
        pass
