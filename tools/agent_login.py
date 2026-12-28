"""Open a local terminal for a supported AI CLI's interactive sign-in."""
from __future__ import annotations

import base64
import os
import shlex
import shutil
import subprocess
import sys
import tempfile
import threading
from pathlib import Path

LOGIN_ARGS = {"claude": ("auth", "login"), "codex": ("login",), "antigravity": ()}
_LOCK = threading.Lock()
_PROCESSES: dict[str, subprocess.Popen] = {}


def can_launch(agent: str, exe: str | None) -> bool:
    if agent not in LOGIN_ARGS or not exe or not Path(exe).is_absolute():
        return False
    if sys.platform == "win32":
        return Path(exe).suffix.lower() == ".exe"
    if sys.platform == "darwin":
        return True
    if terminal_kind() == "shell":
        import linux_terminal
        return linux_terminal.available()
    from windows_host import POWERSHELL

    return terminal_kind() == "wsl" and bool(os.environ.get("WSL_DISTRO_NAME")) and Path(POWERSHELL).is_file()


def terminal_kind() -> str:
    if sys.platform == "win32":
        return "powershell"
    if sys.platform == "linux" and (os.environ.get("WSL_DISTRO_NAME") or "microsoft" in os.uname().release.lower()):
        return "wsl"
    return "shell"


def _open_mac_terminal(argv: list[str]) -> None:
    directory = Path(tempfile.mkdtemp(prefix="dayshirube-sign-in-"))
    script = directory / "sign-in.command"
    try:
        # Terminal reads this asynchronously, so let the script remove its own copy.
        script.write_text("#!/bin/sh\n" + shlex.join(["/bin/rm", "-f", str(script)]) + "\n"
                          + shlex.join(["/bin/rmdir", str(directory)]) + "\n"
                          + 'cd "$HOME" || exit 1\nexec ' + shlex.join(argv) + "\n", encoding="utf-8")
        script.chmod(0o700)
        result = subprocess.run(["/usr/bin/open", "-b", "com.apple.Terminal", str(script)],
                                capture_output=True, text=True, timeout=10)
        if result.returncode:
            raise OSError(result.stderr.strip() or "ターミナルを開けませんでした。")
    except (OSError, subprocess.TimeoutExpired) as ex:
        shutil.rmtree(directory, ignore_errors=True)
        if isinstance(ex, subprocess.TimeoutExpired):
            raise OSError("ターミナルを開く操作が時間切れになりました。") from ex
        raise


def _open_wsl_terminal(argv: list[str]) -> None:
    import pwd

    from windows_host import POWERSHELL

    # Use the server's distribution, user and config paths when Windows starts a new WSL process.
    config_vars = ("PATH", "CODEX_HOME", "CLAUDE_CONFIG_DIR", "XDG_CONFIG_HOME", "XDG_DATA_HOME",
                   "XDG_RUNTIME_DIR", "DBUS_SESSION_BUS_ADDRESS")
    env_args = [f"{key}={os.environ[key]}" for key in config_vars if key in os.environ]
    args = subprocess.list2cmdline([
        "--distribution", os.environ["WSL_DISTRO_NAME"], "--user", pwd.getpwuid(os.getuid()).pw_name,
        "--cd", str(Path.home()), "--exec", "/usr/bin/env", *env_args, *argv,
    ]).replace("'", "''")
    script = (
        "$ErrorActionPreference = 'Stop'\n"
        "$process = Start-Process -FilePath \"$env:SystemRoot\\System32\\wsl.exe\" "
        f"-WorkingDirectory \"$env:SystemRoot\" -ArgumentList '{args}' -PassThru\n"
        "if ($process.WaitForExit(600) -and $process.ExitCode -ne 0) { exit 1 }"
    )
    encoded = base64.b64encode(script.encode("utf-16-le")).decode("ascii")
    try:
        result = subprocess.run([POWERSHELL, "-NoProfile", "-NonInteractive", "-EncodedCommand", encoded],
                                capture_output=True, timeout=10)
    except subprocess.TimeoutExpired as ex:
        raise OSError("Timed out opening the WSL sign-in terminal") from ex
    if result.returncode:
        raise OSError("Could not open the WSL sign-in terminal")


def open_login(agent: str) -> dict:
    import agents
    import claude_setup

    if agent not in LOGIN_ARGS:
        raise ValueError("この接続はターミナルからログインしてください。")
    exe = claude_setup.find_bin() if agent == "claude" else agents.AGENTS[agent].bin()
    if not exe:
        raise ValueError("CLI を検出できませんでした。接続画面で探し直してください。")
    if not can_launch(agent, exe):
        raise ValueError("Sign-in must be started from a terminal")
    argv = [exe, *LOGIN_ARGS[agent]]
    if sys.platform == "darwin":
        _open_mac_terminal(argv)
    elif sys.platform == "win32":
        with _LOCK:
            process = _PROCESSES.get(agent)
            if process is None or process.poll() is not None:
                process = subprocess.Popen(argv, cwd=Path.home(), creationflags=subprocess.CREATE_NEW_CONSOLE)
                _PROCESSES[agent] = process
                try:
                    if process.wait(timeout=0.6):
                        raise OSError("The CLI exited before sign-in opened")
                except subprocess.TimeoutExpired:
                    pass
    elif terminal_kind() == "shell":
        import linux_terminal
        linux_terminal.run(argv)
    else:
        _open_wsl_terminal(argv)
    return {"ok": True}
