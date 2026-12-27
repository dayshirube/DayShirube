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


def resume_command(cwd, executable, args, env, unset=()):
    """A pasteable PowerShell command. Keep the parent shell's folder and credentials unchanged."""
    import subprocess

    def quote(value):
        # PowerShell treats typographic single quotes as delimiters too.
        text = str(value)
        if any(c in text for c in "\r\n\0"):
            raise ValueError("Invalid character in resume command")
        return "'" + "".join("'" + c if c in "'‘’‚‛" else c for c in text) + "'"

    steps = ["$p = New-Object System.Diagnostics.ProcessStartInfo", "$p.UseShellExecute = $false",
             "$p.FileName = " + quote(executable), "$p.WorkingDirectory = " + quote(cwd),
             "$p.Arguments = " + quote(subprocess.list2cmdline(args))]
    steps.extend(f"$p.EnvironmentVariables.Remove({quote(key)})" for key in unset)
    steps.extend(f"$p.EnvironmentVariables[{quote(key)}] = {quote(value)}" for key, value in env.items())
    steps.append("[System.Diagnostics.Process]::Start($p).WaitForExit()")
    return "& { " + "; ".join(steps) + " }"
