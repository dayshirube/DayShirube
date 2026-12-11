"""Open a local terminal for a supported AI CLI's interactive sign-in."""
from __future__ import annotations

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
    return (sys.platform in ("darwin", "win32") and agent in LOGIN_ARGS and bool(exe)
            and Path(exe).is_absolute() and (sys.platform != "win32" or Path(exe).suffix.lower() == ".exe"))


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


def open_login(agent: str) -> dict:
    import agents
    import claude_setup

    if sys.platform not in ("darwin", "win32") or agent not in LOGIN_ARGS:
        raise ValueError("この接続はターミナルからログインしてください。")
    exe = claude_setup.find_bin() if agent == "claude" else agents.AGENTS[agent].bin()
    if not can_launch(agent, exe):
        raise ValueError("CLI を検出できませんでした。接続画面で探し直してください。")
    argv = [exe, *LOGIN_ARGS[agent]]
    if sys.platform == "darwin":
        _open_mac_terminal(argv)
        return {"ok": True}
    with _LOCK:
        process = _PROCESSES.get(agent)
        if process is None or process.poll() is not None:
            _PROCESSES[agent] = subprocess.Popen(argv, cwd=Path.home(),
                                                 creationflags=subprocess.CREATE_NEW_CONSOLE)
    return {"ok": True}
