"""Say in plain words what a shell command does, for approval cards and activity rows.

The sentences report only what was detected; an empty list never means a command is harmless.
"""
from __future__ import annotations

import re
import shlex

from secret_patterns import find_raw   # not the vault: output_hook.py loads this without packages

RUN = "プログラムを実行します。中で何をするかは、コマンドからは分かりません。"
# Claude Code's own sandbox: a command asks to leave it, or to reach a host that is not allowed yet.
UNSANDBOXED = "書き込み先や通信先の制限を外して実行します。"
NEW_HOST = "コマンドが、まだ許可していない接続先と通信しようとしています。"
# Listed in the order shown on the card: what is hardest to undo comes first.
SENTENCES = {
    "delete": "ファイルやフォルダを削除する操作が含まれています。",
    "discard": "まだ保存していない変更を取り消す操作が含まれています。",
    "admin": "管理者の権限を使う操作が含まれています。",
    "send": "外部へ送信・公開する操作が含まれています。",
    "install": "ソフトや部品をインストールする操作が含まれています。",
    "network": "インターネットと通信する操作が含まれています。",
    "stop": "動いているプログラムを止める操作が含まれています。",
    "permission": "ファイルのアクセス権を変える操作が含まれています。",
    "commit": "変更を Git の記録（コミット）に残す操作が含まれています。",
    "move": "ファイルを移動したり名前を変えたりする操作が含まれています。",
    "write": "ファイルに書き込む操作が含まれています。",
    "run": RUN,
}
_PROGRAMS = {
    "delete": "rm rmdir unlink shred trash remove-item ri del erase rd",
    "stop": "kill pkill killall stop-process taskkill",
    "permission": "chmod chown chgrp icacls",
    "move": "mv move-item move ren rename-item",
    "write": "cp tee touch mkdir ln copy-item new-item set-content add-content out-file",
    "network": "curl wget invoke-webrequest invoke-restmethod iwr irm",
    "send": "scp sftp ssh",
    "run": "python python3 node ruby perl php make pytest deno bun swift go cargo npx uvx",
}
_BY_PROGRAM = {name: kind for kind, names in _PROGRAMS.items() for name in names.split()}
_INSTALLERS = {"pip", "pip3", "npm", "pnpm", "yarn", "brew", "apt", "apt-get", "winget", "gem", "cargo"}
_SHELLS = {"bash", "sh", "zsh", "pwsh", "powershell"}
_PREFIXES = {"env", "nohup", "time", "nice", "command", "exec", "xargs", "then", "do", "else", "elif",
             "if", "while", "until", "!", "{"}
_HEREDOC = re.compile(r"<<-?[ \t]*(['\"]?)([A-Za-z_]\w*)\1([^\n]*)\n.*?(?:^[ \t]*\2[ \t]*$|\Z)", re.M | re.S)


def _segments(command: str):
    """(words, redirect targets) for each simple command. Quoted text stays one word."""
    command = _HEREDOC.sub(r"\3", command.replace("\\\n", " "))
    command = re.sub(r"(?m)^[ \t]*#.*$", "", command)
    lexer = shlex.shlex(command, posix=True, punctuation_chars="();<>|&\n")
    lexer.whitespace, lexer.whitespace_split, lexer.commenters = " \t\r", True, ""
    words, targets, redirect = [], [], ""
    for token in lexer:
        if token and set(token) <= set("();<>|&\n"):
            if ">" in token:
                redirect = token
            elif "<" in token:
                redirect = "<"
            else:
                yield words, targets
                words, targets, redirect = [], [], ""
        elif redirect:
            if ">" in redirect and token != "/dev/null" and not (redirect.endswith("&") and token.isdigit()):
                targets.append(token)
            redirect = ""
        else:
            words.append(token)
    yield words, targets


def _git(args: list[str]) -> str | None:
    while args and args[0].startswith("-"):
        args = args[2:] if args[0] in ("-C", "-c") else args[1:]
    sub, rest = (args[0], args[1:]) if args else ("", [])
    if sub in ("rm", "clean"):
        return "delete"
    if sub == "restore" and "--staged" not in rest or sub == "reset" and "--hard" in rest \
            or sub == "checkout" and ("--" in rest or "." in rest):
        return "discard"
    return {"push": "send", "commit": "commit", "pull": "network", "fetch": "network",
            "clone": "network", "mv": "move"}.get(sub)


def _kinds(words: list[str], depth: int) -> set[str]:
    found: set[str] = set()
    while words:
        head = words[0].rsplit("/", 1)[-1].lower()
        if head == "sudo":
            found.add("admin")
            words = words[1:]
            while words and words[0].startswith("-"):
                words = words[2:] if words[0] in ("-u", "-g") else words[1:]
        elif head == "timeout":
            words = words[2:]
        elif head in _PREFIXES or re.match(r"[A-Za-z_]\w*=", words[0]) or words[0].startswith("-"):
            words = words[1:]
        else:
            break
    if not words:
        return found
    program, args = words[0].rsplit("/", 1)[-1].lower().removesuffix(".exe"), words[1:]
    if program in _SHELLS:
        for i, arg in enumerate(args[:-1]):
            if re.fullmatch(r"-l?c|-command", arg, re.I):
                return found | _scan(args[i + 1], depth + 1)
        return found | {"run"}
    kind = _BY_PROGRAM.get(program)
    if program == "git":
        kind = _git(args)
    elif program in _INSTALLERS and any(a in ("install", "i", "add", "ci") for a in args[:2]):
        kind = "install"
    elif program in _INSTALLERS and "publish" in args[:2]:
        kind = "send"
    elif program in ("npm", "pnpm", "yarn"):
        kind = "run"
    elif program in ("python", "python3") and args[:2] == ["-m", "pip"] and "install" in args:
        kind = "install"
    elif program == "curl" and any(
            re.match(r"(-[a-zA-Z]*[dFT]|--data|--form|--upload-file|--json)", a) or a in ("POST", "PUT", "PATCH", "DELETE")
            for a in args):
        kind = "send"
    elif program == "rsync" and any(re.match(r"[\w.@-]{2,}:", a) for a in args):
        kind = "send"
    elif program == "gh" and any(a in ("create", "merge", "comment", "edit", "close", "delete", "upload") for a in args[:3]):
        kind = "send"
    elif program == "find":
        kind = "delete" if "-delete" in args or any(a.rsplit("/", 1)[-1] == "rm" for a in args) else None
    elif program == "sed" and any(a.startswith(("-i", "--in-place")) for a in args):
        kind = "write"
    return found | {kind} if kind else found


def _scan(command: str, depth: int = 0) -> set[str]:
    found: set[str] = set()
    if depth > 2:
        return found
    for words, targets in _segments(command):
        found |= _kinds(words, depth)
        if targets:
            found.add("write")
    return found


def effects(command: str) -> list[str]:
    try:
        found = _scan(command)
    except ValueError:   # unbalanced quotes: say nothing rather than guess
        return []
    return [sentence for kind, sentence in SENTENCES.items() if kind in found]


def hide_secrets(text: str) -> str:
    for hit in reversed(find_raw(text)):
        text = text[:hit["start"]] + "•••" + text[hit["end"]:]
    return text


def note(inp: dict) -> str:
    """The AI's own one-line explanation, with detectable secrets hidden."""
    return " ".join(hide_secrets(str(inp.get("description") or "")).split())[:160]


def shown(command: str, limit: int = 1200) -> str:
    """The command as an activity row shows it: secrets hidden first, then cut to a readable length."""
    text = hide_secrets(command).strip()
    return text if len(text) <= limit else text[:limit] + "…"
