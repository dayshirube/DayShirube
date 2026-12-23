"""Files that usually hold keys or connection details (.env, private keys, .tfvars): ask before an AI reads one.

Claude and Codex chats ask on the approval card, through a PreToolUse hook (chat_outside.Guard, codex_key_files.py).
The other AIs run a command before DayShirube can ask, so ChatGuard stops the reply; a line saying "<name> を読んでよい" in the
user's own message lets that file through for the turn.

Only names visible in the call are noticed. A program that opens such a file by itself is not.
"""
from __future__ import annotations

import glob
from itertools import islice
import os
from pathlib import Path
import re
import shlex

import command_words
from env_values import NOT_FILES, SAMPLE

GUIDANCE = ("鍵や接続情報が入るファイル（.env・秘密鍵・.tfvars など）は、値が必要なときだけ読む。"
            "項目名だけで足りるなら .env.example などの見本やコードの参照箇所から調べ、値を返事・ログ・別のファイルに書かない。"
            "読む操作は本人の確認の対象になる。拒否されたら別の方法で読もうとしない。")
GRANT = "read:"   # how an allowed file is stored next to the allowed destinations of a conversation

_NAMES = re.compile(
    r"\.env(?:rc|\..+)?|.+\.env|.+\.(?:pem|key|p8|p12|pfx|jks|keystore|ppk|tfvars|tfvars\.json|tfstate|tfstate\.backup)"
    r"|id_(?:rsa|dsa|ecdsa|ed25519)(?:_[\w-]+)?|\.netrc|_netrc|\.pypirc|\.pgpass|\.git-credentials"
    r"|credentials\.json|service[-_]?account[\w-]*\.json|client_secret[\w.-]*\.json", re.I)
_MAYBE_PUBLIC = (".pem", ".key")   # certificates and public keys, and Keynote slides
# An attribute in a program (self.key) unless a file really has that name. Other missing names still ask, because the
# command may run in another folder or on another computer.
_ATTRIBUTE = re.compile(r"(?:self|this|cls|e|ev|evt|event|item|entry|row)\.key")

# Programs that name a file without showing what is in it.
_QUIET = {"ls", "rm", "test", "[", "[[", "chmod", "chown", "touch", "mkdir", "rmdir", "echo", "printf", "stat", "du",
          "basename", "dirname", "realpath", "readlink", "unlink", "trash", "tree", "cd", "pushd", "which", "file",
          "remove-item", "test-path", "get-childitem", "dir"}
_GIT_READS = {"show", "diff", "log", "grep", "blame", "cat-file"}
_PATTERN_FIRST = {"grep", "egrep", "fgrep", "rg", "ag", "sed", "awk", "gawk", "jq", "yq"}
_INTERPRETER = re.compile(r"(?:python|node|ruby|perl|php|deno|bun)[\d.]*")
_INLINE = re.compile(r"\$\(([^()]*)\)|`([^`]*)`")
_INPUT = re.compile(r"(?<!<)<(?![<(&])\s*([^\s;|&<>()]+)")
_QUOTED = re.compile(r"""["']([^"'\n]{1,300})["']""")


def _holds_key(path: Path) -> bool:
    """A .pem or .key file that can be read and has no private key in it is not worth a question."""
    try:
        with path.open("rb") as fp:
            return b"PRIVATE KEY" in fp.read(65536)
    except OSError:
        return True


def is_key_name(name: str) -> bool:
    return bool(_NAMES.fullmatch(name)) and not SAMPLE.search(name)


def _key(text: str, cwd: Path) -> Path | None:
    name = re.split(r"[/\\]", text)[-1]
    if not name or name in NOT_FILES:
        return None
    path = Path(os.path.expanduser(text))
    path = path if path.is_absolute() else cwd / path
    try:
        real = path.resolve()   # a link with a harmless name
    except (OSError, RuntimeError, ValueError):
        real = path
    if not any(map(is_key_name, (name, real.name))):
        return None
    if _ATTRIBUTE.fullmatch(text) and not os.path.lexists(path):
        return None
    if real.is_dir() or real.suffix.lower() in _MAYBE_PUBLIC and not _holds_key(real):
        return None
    return real


def _find(text: str, cwd: Path) -> list[Path]:
    text = text.strip("\"'").removeprefix("file://")
    if not text or len(text) > 1000 or re.search(r"\s", text):
        return []
    found = []
    # --env-file=.env, -d @.env, host:.env; a file can also have such a character in its own name
    whole = not re.search(r"[=:@,]", text) or os.path.exists(os.path.join(cwd, os.path.expanduser(text)))
    for part in dict.fromkeys([text] if whole else re.split(r"[=:@,]", text)):
        if re.search(r"[|()<>]", part):   # code or a pattern, not a path
            continue
        if re.search(r"[*?\[]", part):
            matches = [p for p in islice(glob.iglob(os.path.join(cwd, os.path.expanduser(part))), 200) if _key(p, cwd)]
            # Nothing matches from here (another folder, a new file): judge by the name
            found += matches or ([] if glob.glob(os.path.join(cwd, os.path.expanduser(part))) else
                                 [str(p) for p in [re.sub(r"[*?]", "", part)] if _key(p, cwd)])
        else:
            found.append(part)
    return [p for part in found if (p := _key(part, cwd))]


def _command(command: str, cwd: Path, depth: int = 0) -> list[Path]:
    found: list[Path] = []
    try:
        segments = [words for words, _ in command_words._segments(command)]
    except ValueError:   # unbalanced quotes
        return [p for word in command.split() for p in _find(word, cwd)]
    interpreter = False
    for words in segments:
        while words and (re.match(r"[A-Za-z_]\w*=", words[0]) or words[0] in command_words._PREFIXES or words[0] == "sudo"):
            words = words[1:]
        if not words:
            continue
        program, args = re.split(r"[/\\]", words[0])[-1].lower().removesuffix(".exe"), words[1:]
        if program in command_words._SHELLS and depth < 3:
            for i, arg in enumerate(args[:-1]):
                if re.fullmatch(r"-l?c|-command", arg, re.I):
                    found += _command(args[i + 1], cwd, depth + 1)
        if program in _QUIET:
            continue
        if program == "find" and not {"-exec", "-execdir", "-ok"} & set(args):
            continue
        if program == "git":
            rest = list(args)
            while rest and rest[0].startswith("-"):
                rest = rest[2:] if rest[0] in ("-C", "-c") else rest[1:]
            if not rest or rest[0] not in _GIT_READS:
                continue
            args = rest[1:]
        if program in _PATTERN_FIRST and not any(re.match(r"-(?:e|f|-regexp|-file)", a) for a in args):
            first = next((i for i, a in enumerate(args) if not a.startswith("-")), None)
            args = [a for i, a in enumerate(args) if i != first]
        found += [p for arg in args for p in _find(arg, cwd)]
        if _INTERPRETER.fullmatch(program):
            interpreter = True
            found += [p for arg in args if re.search(r"\s|\(", arg) for q in _QUOTED.findall(arg) for p in _find(q, cwd)]
    if interpreter:   # a script written in the command itself
        for body in command_words._HEREDOC.finditer(command):
            found += [p for q in _QUOTED.findall(body[0]) for p in _find(q, cwd)]
    bare = command_words._HEREDOC.sub(r"\3", command)
    found += [p for target in _INPUT.findall(bare) for p in _find(target, cwd)]
    if depth < 3:
        for a, b in _INLINE.findall(bare):
            found += _command(a or b, cwd, depth + 1)
    return found


def _unwrapped(command: str) -> str:
    """Codex asks about `<command>` and then reports it as `/bin/zsh -lc '<command>'`. Judge both as the same text:
    otherwise a script inside the quotes looks like a redirect, and the reply stops without a card."""
    try:
        words = shlex.split(command)
    except ValueError:
        return command
    if len(words) == 3 and re.split(r"[/\\]", words[0])[-1].lower().removesuffix(".exe") in command_words._SHELLS \
            and re.fullmatch(r"-l?c|-command", words[1], re.I):
        return words[2]
    return command


def touched(name: str, inp: dict, cwd) -> list[Path]:
    """Key files this call would show to the AI."""
    cwd = Path(cwd or Path.cwd())
    if name == "Read":
        found = _find_path(str(inp.get("file_path") or inp.get("path") or ""), cwd)
    elif name == "Grep":
        found = _find_path(str(inp.get("path") or ""), cwd)
        if inp.get("glob"):
            found += _find(str(inp["glob"]), Path(str(inp.get("path") or cwd)))
    elif name in ("Bash", "PowerShell", "Monitor"):
        found = _command(_unwrapped(str(inp.get("command") or "")), cwd)
    else:
        return []
    return list(dict.fromkeys(found))


def _find_path(text: str, cwd: Path) -> list[Path]:
    """One whole path, which may have spaces."""
    path = _key(text, cwd) if text else None
    return [path] if path else []


def grant(path: Path) -> str:
    return GRANT + str(path)


def allowed_in(message: str) -> set[str]:
    """Names the user let through with a line of their own message."""
    lines = (line.strip().strip("「」").rstrip("。.!！") for line in (message or "").splitlines())
    found = (re.fullmatch(r"[「`]*(\S+?)[」`]*\s*を読んでよい|You may read `?(\S+?)`?", line, re.I) for line in lines)
    return {re.split(r"[/\\]", m[1] or m[2])[-1] for m in found if m}
