"""Decide whether a PowerShell command only looks, like look_only.py does for the other shells.

The same rule holds: every character, command and parameter has to be on a list here, and anything else means "ask".
What PowerShell does differently and this has to respect:
- typographic quotes and dashes count as quotes and dashes, so they are refused;
- cmdlets expand wildcards even inside quotes, and * also matches names that start with a dot;
- a pipeline carries objects: Select-String opens the files that Get-ChildItem hands to it;
- ForEach-Object with a bare name calls that method, so only { $_.Name } is accepted.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from fnmatch import fnmatchcase
import os
from pathlib import Path
import re

from look_only import _Ask, _Look, _visible

MAX_FILES = 5000   # files a search may open and still be checked one by one

_HOME = r"\$(?:HOME|env:USERPROFILE)(?=[\\/\"\s;|,]|$)"
_BARE = re.compile(rf"(?:{_HOME})?[\w./\\:+\-*?~^%=]*", re.I)
_SINGLE = re.compile(r"'((?:[^']|'')*)'")
_DOUBLE = re.compile(rf'"((?:{_HOME})?[^"`$]*)"', re.I)
_QUIET = re.compile(r"(?:[1-6*]?>>?[ \t]*\$null|[2-6*]>&1)(?=[\s;|]|$)", re.I)
_REFUSED = re.compile(r"[\0-\x08\x0b-\x1f\x7f-\xa0\u2000-\u201f\u2028-\u202f\ufeff]")
_PROPERTIES = {"name", "fullname", "length", "lastwritetime", "creationtime", "extension", "basename", "directoryname", "mode", "psiscontainer",
               "line", "linenumber", "path", "filename", "pattern", "count", "id", "processname", "cpu", "workingset", "ws", "pm", "starttime",
               "status", "displayname", "starttype", "lines", "words", "characters", "sum", "hash", "algorithm"}
_LITERAL = r"(?:'[^'\n]*'|\"[^\"`$\n]*\"|\d+(?:\.\d+)?(?:KB|MB|GB)?)"
_ITEM = r"\$(?:_|PSItem)(?:\.(\w+))?"
_TERM = rf"(?:-not\s+)?{_ITEM}(?:\s+-[ci]?(?:eq|ne|gt|ge|lt|le|like|notlike|match|notmatch)\s+{_LITERAL})?"
_BLOCK = re.compile(rf"\{{\s*{_TERM}(?:\s+-(?:and|or)\s+{_TERM})*\s*\}}(?=[\s;|]|$)", re.I)


@dataclass
class _Word:
    values: list[str] = field(default_factory=list)   # more than one: a, b
    bare: bool = False   # not quoted, so a leading "-" makes it a parameter
    block: str = ""

    @property
    def text(self) -> str:
        if len(self.values) != 1:
            raise _Ask
        return self.values[0]


def _expand(text: str) -> str:
    m = re.match(_HOME, text, re.I)
    if not m:
        return text
    home = os.environ.get("USERPROFILE") if m[0].lower() != "$home" else str(Path.home())
    other = os.environ.get("HOMEDRIVE", "") + os.environ.get("HOMEPATH", "")
    if not home or os.name == "nt" and other and os.path.normcase(other) != os.path.normcase(str(Path.home())):
        raise _Ask
    return home + text[m.end():]


def _split(command: str) -> list[tuple[str, list[_Word]]]:
    """[(operator before it, words)]."""
    parts: list[tuple[str, list[_Word]]] = []
    words: list[_Word] = []
    before, joined, i = "", False, 0   # joined: a comma continues the last word

    def close(operator):
        nonlocal words, before
        if joined:
            raise _Ask
        if words:
            parts.append((before, words))
            before, words = operator, []
        elif operator != "\n":
            raise _Ask

    while i < len(command):
        c = command[i]
        if c in " \t":
            i += 1
        elif words and not joined and (m := _QUIET.match(command, i)):
            i = m.end()
        elif command.startswith(("&&", "||"), i):
            close(command[i:i + 2])
            i += 2
        elif c in ";\n|":
            close(c)
            i += 1
        elif c == ",":
            if joined or not words or words[-1].block or words[-1].bare and words[-1].values[0].startswith("-"):
                raise _Ask
            joined = True
            i += 1
        elif c == "{":
            m = _BLOCK.match(command, i)
            if not m or joined:
                raise _Ask
            words.append(_Word(block=m[0]))
            i = m.end()
        else:
            if c == "'":
                m = _SINGLE.match(command, i)
                value = m[1].replace("''", "'") if m else ""
            elif c == '"':
                m = _DOUBLE.match(command, i)
                value = _expand(m[1]) if m else ""
            else:
                m = _BARE.match(command, i)
                value = _expand(m[0]) if m else ""
            # Text that touches a quote is one word or two, depending on the order.
            if not m or m.end() == i or not re.match(r"[\s;|,]|$", command[m.end():]):
                raise _Ask
            if joined:
                if c == "-":   # may be split into two words
                    raise _Ask
                words[-1].values.append(value)
                words[-1].bare, joined = False, False
            else:
                words.append(_Word([value], bare=c not in "'\""))
            i = m.end()
    if joined or not words and before not in ("", ";", "\n"):
        raise _Ask
    close("\n")
    return parts


# What a parameter takes. "path" expands wildcards and "exact" does not.
_COMMON = {"erroraction": "word"}
_FILES = {"path": "path", "literalpath": "exact"}
_SHOW = {"property": "properties", **_COMMON}
_COMMANDS: dict[str, tuple[dict[str, str], list[str]]] = {   # parameters, and which ones a value without a name goes to
    "get-childitem": ({**_FILES, "recurse": "", "force": "", "file": "", "directory": "", "hidden": "", "name": "", "depth": "number", "filter": "word",
                       "include": "words", "exclude": "words", **_COMMON}, ["path", "filter"]),
    "get-content": ({**_FILES, "totalcount": "number", "head": "number", "first": "number", "tail": "number", "last": "number", "raw": "",
                     "encoding": "word", **_COMMON}, ["path"]),
    "get-item": ({**_FILES, "force": "", **_COMMON}, ["path"]),
    "get-filehash": ({**_FILES, "algorithm": "word", **_COMMON}, ["path"]),
    "test-path": ({**_FILES, "pathtype": "word", **_COMMON}, ["path"]),
    "resolve-path": ({**_FILES, "relative": "", **_COMMON}, ["path"]),
    "set-location": ({**_FILES, **_COMMON}, ["path"]),
    "get-location": (_COMMON, []),
    "get-date": ({"format": "word", "uformat": "word"}, []),
    "get-process": ({"name": "words", "id": "numbers", **_COMMON}, ["name"]),
    "get-service": ({"name": "words", **_COMMON}, ["name"]),
    "write-output": ({}, ["*"]),
    "write-host": ({"foregroundcolor": "word", "nonewline": ""}, ["*"]),
    "select-string": ({"pattern": "words", **_FILES, "simplematch": "", "casesensitive": "", "notmatch": "", "list": "", "quiet": "", "allmatches": "",
                       "raw": "", "context": "numbers", "encoding": "word", **_COMMON}, ["pattern", "path"]),
    "select-object": ({**_SHOW, "first": "number", "last": "number", "skip": "number", "unique": "", "expandproperty": "properties"}, ["property"]),
    "sort-object": ({**_SHOW, "descending": "", "unique": ""}, ["property"]),
    "group-object": ({**_SHOW, "noelement": ""}, ["property"]),
    "measure-object": ({**_SHOW, "line": "", "word": "", "character": "", "sum": "", "average": "", "maximum": "", "minimum": ""}, ["property"]),
    "where-object": (_COMMON, ["block"]),
    "foreach-object": (_COMMON, ["block"]),
    "format-table": ({**_SHOW, "autosize": "", "wrap": "", "hidetableheaders": ""}, ["property"]),
    "format-list": (_SHOW, ["property"]),
    "out-string": ({"width": "number", **_COMMON}, []),
}
_FILTERS = {"select-object", "sort-object", "group-object", "measure-object", "where-object", "foreach-object", "format-table", "format-list", "out-string"}
_ALIASES = {"gci": "get-childitem", "dir": "get-childitem", "gc": "get-content", "type": "get-content", "gi": "get-item", "rvpa": "resolve-path",
            "cd": "set-location", "sl": "set-location", "chdir": "set-location", "gl": "get-location", "pwd": "get-location", "gps": "get-process",
            "gsv": "get-service", "echo": "write-output", "write": "write-output", "sls": "select-string", "select": "select-object",
            "group": "group-object", "measure": "measure-object", "where": "where-object", "?": "where-object", "foreach": "foreach-object",
            "ft": "format-table", "fl": "format-list"}
_WINDOWS_ALIASES = {"ls": "get-childitem", "cat": "get-content", "ps": "get-process", "sort": "sort-object"}   # programs of their own elsewhere


def _path(cwd: str, text: str, *, wild: bool) -> list[str]:
    """The files this names, all of them visible."""
    if wild and re.search(r"[\[\]`]", text) or not text or text != text.strip():
        raise _Ask
    text = text.replace("\\", "/")   # a separator for cmdlets on every system
    drive = re.match(r"[A-Za-z]:/", text) if os.name == "nt" else None
    if ":" in (text[2:] if drive else text) or text.startswith("//"):   # another provider, a stream of a file, another computer
        raise _Ask
    if re.match(r"~(?:/|$)", text):
        text = str(Path.home()) + text[1:]
    elif text.startswith(("~", "-", "+")):
        raise _Ask
    if os.name == "nt" and any(re.search(r"[. ]$", name) and name not in (".", "..") for name in text.split("/")):
        raise _Ask
    path = os.path.join(cwd, text)
    if not wild or not re.search(r"[*?]", path):
        if not _visible(path):
            raise _Ask
        return [path]
    folder, _, pattern = path.replace("\\", "/").rpartition("/")
    if re.search(r"[*?]", folder) or not _visible(folder):
        raise _Ask
    names = [n for n in os.listdir(folder) if fnmatchcase(n.lower(), pattern.lower())] if os.path.isdir(folder) else []
    found = [f"{folder}/{n}" for n in names]
    if len(found) > 300 or not all(map(_visible, found)):
        raise _Ask
    return found


def _arguments(name: str, words: list[_Word]) -> dict[str, list[str]]:
    """{parameter: values}, all of them on the list of this command."""
    parameters, positions = _COMMANDS[name]
    given: dict[str, list[str]] = {}
    positions, i = list(positions), 0
    while i < len(words):
        word = words[i]
        if word.bare and word.text.startswith("-"):
            key = word.text[1:].lower()
            kind = parameters.get(key)
            if kind is None or key in given:
                raise _Ask
            if kind == "":
                given[key] = []
                i += 1
                continue
            i += 1
            if i == len(words) or words[i].block or words[i].bare and words[i].text.startswith("-"):
                raise _Ask
            word = words[i]
        elif positions == ["*"]:
            if word.block:
                raise _Ask
            i += 1
            continue
        else:
            while positions and positions[0] in given:
                positions.pop(0)
            if not positions:
                raise _Ask
            key = positions.pop(0)
            kind = "block" if key == "block" else parameters[key]
            if bool(word.block) != (kind == "block"):
                raise _Ask
        if kind == "block":
            if any(m[1] and m[1].lower() not in _PROPERTIES for m in re.finditer(_ITEM, word.block, re.I)):
                raise _Ask
        elif kind in ("number", "numbers") and not all(re.fullmatch(r"\d{1,7}", v) for v in word.values):
            raise _Ask
        elif kind == "properties" and not all(v.lower() in _PROPERTIES for v in word.values):
            raise _Ask
        elif kind in ("word", "number") and len(word.values) != 1:
            raise _Ask
        given[key] = word.values
        i += 1
    return given


def _files(cwd: str, given: dict[str, list[str]]) -> list[str]:
    return [p for key, wild in (("path", True), ("literalpath", False)) for v in given.get(key, []) for p in _path(cwd, v, wild=wild)]


def _opened(roots: list[str], given: dict[str, list[str]]) -> None:
    """Raise unless every file that Get-ChildItem hands on is visible: the next command reads them."""
    if "force" in given or "hidden" in given:
        raise _Ask
    patterns = [p.lower() for key in ("filter", "include") for p in given.get(key, [])]
    if any(re.search(r"[\[\]`]", p) for p in patterns):
        raise _Ask
    left, folders = MAX_FILES, [r for r in roots if os.path.isdir(r)]
    if not all(map(_visible, roots)):
        raise _Ask
    while folders:
        with os.scandir(folders.pop()) as entries:
            listed = list(entries)
        for entry in listed:
            left -= 1
            if left < 0:
                raise _Ask
            if entry.is_dir(follow_symlinks=False):
                if ("recurse" in given or "depth" in given) and (os.name == "nt" or not entry.name.startswith(".")):   # hidden ones are left out there
                    folders.append(entry.path)
            elif os.name != "nt" and entry.name.startswith("."):
                continue
            # A file may match any of the patterns; what else narrows the list is not counted on.
            elif (not patterns or any(fnmatchcase(entry.name.lower(), p) for p in patterns)) and not _visible(entry.path):
                raise _Ask


def _native(cwd: str, program: str, words: list[_Word]) -> None:
    args = []
    for word in words:
        text = "" if word.block else word.text
        if not text or '"' in text or text.endswith("\\"):   # Windows PowerShell passes these on differently
            raise _Ask
        if word.bare and (re.search(r"^[~]|^--%|^-[^-].*[.:]", text) or re.search(r"[*?]", text)):
            raise _Ask
        if re.match(r"[A-Za-z]:|[\\/]{2}", text) or ".." in re.split(r"[\\/]", text):
            _Look(cwd).path(text)
        args.append(text)
    _Look(cwd).run([program, *args])


def _pipeline(cwd: str, commands: list[list[_Word]]) -> str:
    """Check one pipeline and return the folder afterwards."""
    source: tuple[list[str], dict] | None = None   # what Get-ChildItem or Get-Item at the start lists
    for i, words in enumerate(commands):
        first = words[0]
        if first.block or not first.bare:
            raise _Ask
        name = first.text.lower()
        name = _ALIASES.get(name) or (_WINDOWS_ALIASES.get(name) if os.name == "nt" else None) or name
        if name in ("git", "git.exe", "rg", "rg.exe"):
            if i:
                raise _Ask
            _native(cwd, name.removesuffix(".exe"), words[1:])
            continue
        if name not in _COMMANDS or bool(i) != (name in _FILTERS) and name != "select-string":
            raise _Ask
        given = _arguments(name, words[1:])
        if name == "set-location":
            if len(commands) > 1 or len(given.get("path", []) + given.get("literalpath", [])) != 1:
                raise _Ask
            folder = os.path.normpath(_path(cwd, (given.get("path") or given["literalpath"])[0], wild=False)[0])
            if re.search(r"[*?]", folder) or not os.path.isdir(folder):
                raise _Ask
            return folder
        files = _files(cwd, given)
        named = "path" in given or "literalpath" in given
        if name in ("get-childitem", "get-item"):
            if name == "get-item" and not named:
                raise _Ask
            source = files or ([] if named else [cwd]), given
        elif name in ("get-content", "get-filehash", "test-path", "resolve-path") and not named:
            raise _Ask
        elif name == "select-string":
            if "pattern" not in given or named == bool(i):
                raise _Ask
            if source:
                _opened(*source)
        elif name in ("where-object", "foreach-object") and not any(w.block for w in words):
            raise _Ask
    return cwd


def allowed(command: str, cwd: str) -> bool:
    """True when this command, run by PowerShell in this folder, only looks. Any doubt is False."""
    if not isinstance(command, str) or not command.strip() or len(command) > 8000:
        return False
    command = command.replace("\r\n", "\n")
    if _REFUSED.search(command) or not os.path.isabs(cwd or "") or not _visible(cwd):
        return False
    try:
        parts, i, certain = _split(command), 0, True   # certain: this pipeline surely runs
        while i < len(parts):
            before = parts[i][0]
            end = i + 1
            while end < len(parts) and parts[end][0] == "|":
                end += 1
            certain = before in ("", ";", "\n") or before == "&&" and certain
            folder = _pipeline(cwd, [words for _, words in parts[i:end]])
            if folder != cwd:
                if not certain or end < len(parts) and parts[end][0] == "||":
                    return False
                cwd = folder
            else:
                certain = False
            i = end
    except (_Ask, OSError, ValueError, RecursionError):
        return False
    return True
