"""The values in .env files: an AI sees the names of the settings, never their values, whatever the names are.

Only the standard library: output_shell.py and output_hook.py load this. Samples such as .env.example stay readable.
"""
from __future__ import annotations

import glob
import os
from pathlib import Path
import re

HIDDEN = "[REDACTED]"
SAMPLE = re.compile(r"[._-](?:example|sample|template|tmpl|dist|defaults?)\b", re.I)
NOT_FILES = {"process.env", "import.meta.env"}
_ENV = re.compile(r"\.env(?:rc|\..+)?|.+\.env", re.I)

# NAME=value or NAME: value, also commented out, numbered (cat -n, grep -n) or in a diff
_SETTING = re.compile(r"(?P<lead>\s*(?:\d+(?:[:|-]|\s)\s*)?[+-]?\s*)(?P<note>#+\s*)?(?:(?:export|set|declare -x)\s+)?"
                      r"(?P<name>[A-Za-z_][\w.-]*)\s*(?P<sep>=|:(?=\s))\s*(?P<value>\S.*)")
_EMPTY = re.compile(r"\s*(?:\d+[:-])?\s*(?:(?:export|set)\s+)?[A-Za-z_][\w.-]*\s*[=:]\s*")
_DATA = re.compile(r"\s*[A-Za-z0-9+/]+==\s*|\s*[A-Za-z0-9+/]{40,}=?\s*")   # a line of a long value, not a setting
_NUMBER = re.compile(r"\d+[:-]")
_HIT = re.compile(r"(?:.*?[/:])?(?P<file>\.env[\w.-]*?|[\w.-]+\.env)(?P<sep>[:-]\d+[:-]|:)", re.I)   # grep -r: file:12:NAME=value
_WORD = re.compile(r"[^\s'\"=:;,@|&<>()`{}]*\.env[\w.*?-]*(?![\w./*?-])", re.I)
_CD = re.compile(r"\bcd\s+(?:--\s+)?[\"']?([^\s'\";&|]+)")
LIMIT = 1024 * 1024
SHORT = 6   # a shorter value (true, 3000) is hidden only next to its name or alone on a line
TINY = 3    # 1 or on, alone on a line, is more likely a count or an exit code


def env_name(name: str) -> bool:
    return bool(_ENV.fullmatch(name)) and name not in NOT_FILES and not SAMPLE.search(name)


def is_env(path, cwd=None) -> bool:
    """True for a .env file, also behind a link with another name."""
    if not path:
        return False
    path = Path(cwd or ".") / os.path.expanduser(str(path))
    try:
        real = path.resolve()
    except (OSError, RuntimeError, ValueError):
        real = path
    return (env_name(path.name) or env_name(real.name)) and not real.is_dir()


def is_script(path) -> bool:
    return str(path).lower().endswith(".envrc")


def _open_quote(value: str) -> str:
    """The quote a value starts with and does not end on this line."""
    quote = value[0] if value[0] in "\"'`" else ""
    return quote if quote and not re.search(rf"(?<!\\){quote}", value[1:]) else ""


def _setting(line: str):
    match = None if _DATA.fullmatch(line) else _SETTING.match(line)
    return None if match and match["note"] and match["sep"] == ":" else match   # a remark such as "# note: …"


def hide_file(text: str, script: bool = False) -> str:
    """The text of a .env file, or lines found in one, with every value hidden. The number of lines stays.

    script: the file may also hold commands (.envrc).
    """
    out, quote = [], ""
    for line in text.splitlines(keepends=True):
        body = line.rstrip("\r\n")
        end = line[len(body):]
        if quote:
            quote = "" if re.search(rf"(?<!\\){quote}", body) else quote
            body = HIDDEN
        elif match := _setting(body):
            quote = "" if match["note"] else _open_quote(match["value"])
            body = body[:match.start("value")] + HIDDEN
        else:
            number = _NUMBER.match(body)
            rest = body[number.end():] if number else body
            # What is left is a part of a value, unless it is a remark, an empty setting or a gap between matches
            if not (not rest.strip() or rest.lstrip().startswith("#") or rest.strip() == "--"
                    or _EMPTY.fullmatch(rest) and not _DATA.fullmatch(rest)
                    or script and re.match(r"\s*[a-z_]+(?:\s|$)", rest)):
                body = (number[0] if number else "") + HIDDEN
        out.append(body + end)
    return "".join(out)


def hide_hit(line: str) -> str:
    """A line that starts with the name of the .env file it was found in."""
    match = _HIT.match(line)
    if not match or not env_name(match["file"]):
        return line
    rest = line[match.end():]
    return line[:match.end()] + hide_file(rest, is_script(match["file"])) if len(match["sep"]) > 1 or _setting(rest) else line


class Known:
    """What a command that names .env files may print: their settings, or a value on its own."""

    def __init__(self, texts: list[str], every_name: bool, upper: bool):
        self.every_name, self.upper, self.names = every_name, upper, set()
        values: set[str] = set()
        parts: set[str] = set()   # the later lines of a value, however short
        for text in texts:
            quote = ""
            for line in text.splitlines():
                if quote:
                    parts.add(line.strip().rstrip(quote))
                    quote = "" if re.search(rf"(?<!\\){quote}", line) else quote
                elif match := _setting(line):
                    value = match["value"].strip()
                    self.names.add(match["name"])
                    quote = "" if match["note"] else _open_quote(value)
                    if value[0] in "\"'`":
                        values.add(value[1:].split(value[0])[0])
                    else:
                        values.update((value, re.split(r"\s+#", value)[0]))
        self.alone = {v for v in values if len(v) >= TINY} | {v for v in parts if re.search(r"\w", v)}
        values = {v for v in values | parts if len(v) >= SHORT}
        self.values = re.compile("|".join(rf"(?<![A-Za-z0-9]){re.escape(v)}(?![A-Za-z0-9])" for v in sorted(values, key=len, reverse=True))) if values else None

    def line(self, line: str) -> str:
        body = line.rstrip("\r\n")
        match = _setting(body)
        if match and (match["name"] in self.names or match["sep"] == "=" and (
                self.every_name or self.upper and re.fullmatch(r"[A-Z][A-Z0-9_]*", match["name"]))):
            return body[:match.start("value")] + HIDDEN + line[len(body):]
        number = re.match(r"\s*\d+(?:[:-]|\t)", body)
        start = number.end() if number else 0
        if {body.strip().strip("\"'"), body[start:].strip().strip("\"'")} & self.alone:
            return body[:start] + HIDDEN + line[len(body):]
        return self.values.sub(HIDDEN, line) if self.values else line


def for_command(command: str, cwd, elsewhere: bool = False) -> Known | None:
    """None when the command names no .env file. A file that cannot be read from here makes every setting count.

    elsewhere: the file may be on another machine, whatever a file of that name here says (a connector).
    """
    if ".env" not in command.lower():
        return None
    folders = [str(cwd or "."), *(os.path.join(cwd or ".", os.path.expanduser(p)) for p in _CD.findall(command))]
    texts, unknown, named = [], elsewhere, False
    for word in dict.fromkeys(_WORD.findall(command)):
        if not env_name(re.sub(r"[*?]", "", re.split(r"[/\\]", word)[-1])):
            continue
        path = os.path.expanduser(os.path.expandvars(word))
        found = [p for folder in dict.fromkeys(folders) for p in glob.glob(os.path.join(glob.escape(folder), path))]
        if found and all(map(os.path.isdir, found)):   # a Python environment in a folder of that name
            continue
        named, unknown = True, unknown or not found
        for file in filter(os.path.isfile, found):
            try:
                with open(file, encoding="utf-8", errors="surrogateescape") as fp:
                    texts.append(fp.read(LIMIT))
            except OSError:
                unknown = True
    # Git can show settings that are no longer in the file.
    return Known(texts, unknown, bool(re.search(r"\bgit\b", command))) if named else None
