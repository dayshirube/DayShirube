"""Was a request to the local API made by a screen (a browser or the app), or by another program on this PC?

Any program that reaches localhost can copy a browser's headers, and a Codex chat with network access reaches it.
So the calls that approve things, open the vault or could replace an approval look at the process behind the
connection instead. macOS only: elsewhere the program is not identified and the header checks remain alone.

Not covered: an AI that operates a real browser, and a customization the person already approved (same page).
"""
from __future__ import annotations

import ctypes
import os
import re
import subprocess
import sys
from pathlib import Path
from urllib.parse import urlparse

# Approvals and secrets, and what could be used instead of an approval: starting a chat with wider permissions,
# running a command in the terminal, approving for a bot, adding a phone, turning a check off.
GUARDED = {"/api/pack-data", "/api/chat", "/api/bots", "/api/secrets", "/api/passwords", "/api/extensions/review", "/api/terminal",
           "/api/remote", "/api/routines", "/api/settings"}
REFUSED = "この操作は、DayShirube の画面からだけできます（ブラウザは「アプリケーション」フォルダに入れてください）"
AI = {"claude", "codex", "agy"}
TOOLS = re.compile(r"(node|node_repl|bun|deno|python[\d.]*|ruby|perl|curl|wget|bash|zsh|sh)", re.I)


def guarded(path: str) -> bool:
    return urlparse(path).path in GUARDED


def peers(client_port: int, server_port: int) -> set[int]:
    """Processes that hold the client end of a local connection."""
    out = subprocess.run(["/usr/sbin/lsof", "-nP", "-a", f"-iTCP:{client_port}", "-sTCP:ESTABLISHED", "-Fpn"],
                         stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=5).stdout
    found, pid = set(), 0
    for line in out.splitlines():
        if line.startswith("p"):
            pid = int(line[1:])
        elif line.startswith("n") and re.fullmatch(rf"\S+:{client_port}->\S+:{server_port}", line[1:]):
            found.add(pid)
    return found


def _libproc():
    return ctypes.CDLL("/usr/lib/libproc.dylib")


def parents(pid: int) -> list[int]:
    """The process and its ancestors, without launchd."""
    info, chain = (ctypes.c_uint32 * 16)(), []   # struct proc_bsdshortinfo: pid, parent, ...
    while pid > 1 and pid not in chain:
        chain.append(pid)
        if _libproc().proc_pidinfo(pid, 13, ctypes.c_uint64(0), info, 64) != 64:   # PROC_PIDT_SHORTBSDINFO
            raise OSError("the calling process cannot be identified")
        pid = info[1]
    return chain


def executable(pid: int) -> str:
    buffer = ctypes.create_string_buffer(4096)
    size = _libproc().proc_pidpath(pid, buffer, len(buffer))
    return os.fsdecode(buffer.value) if size > 0 else ""


def is_screen(pid: int, server: int, starter: int) -> bool:
    """server: this process. starter: its parent."""
    if pid == server:   # the phone entrance (remote.py) runs inside the server
        return True
    chain = parents(pid)
    if not chain or server in chain:   # AI chats, their commands and the terminal are children of the server
        return False
    if starter > 1 and starter in chain:   # started by what started the server: the app, or a test with its browser
        return True
    if any(Path(executable(p)).name in AI for p in chain):
        return False
    # A command that cut itself off from its chat has no such parent, so only installed apps count from here.
    program = executable(pid)
    places = ("/Applications/", "/System/", str(Path.home() / "Applications") + "/")
    return program.startswith(places) and not TOOLS.fullmatch(Path(program).name)


def allowed(client_port: int, server_port: int) -> bool:
    if sys.platform != "darwin":
        return True
    try:
        found = peers(client_port, server_port)
        return bool(found) and all(is_screen(p, os.getpid(), os.getppid()) for p in found)
    except (OSError, ValueError, subprocess.SubprocessError):
        return False
