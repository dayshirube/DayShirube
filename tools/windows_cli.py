"""Find native Windows CLI executables, including common per-user installs."""
from __future__ import annotations

import os
from pathlib import Path


def user_app_data(variable: str, folder: str) -> Path:
    return Path(os.environ.get(variable) or Path.home() / "AppData" / folder)


def find_executable(paths: tuple[str | Path, ...], *fallbacks: Path) -> str | None:
    """Search absolute PATH entries and installer directories for known executables."""
    directories = [Path(p.strip().strip('"')) for p in os.environ.get("PATH", "").split(os.pathsep)]
    for directory in dict.fromkeys([*directories, *fallbacks]):
        if not directory.is_absolute():
            continue
        for relative in paths:
            candidate = directory / relative
            if candidate.is_file():
                return str(candidate)
    return None
