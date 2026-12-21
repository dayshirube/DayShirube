"""Match pack protection rules against literal paths, without executing shell input."""
from __future__ import annotations

from pathlib import Path
import re
import shlex


def scoped(path: Path) -> bool:
    # Private files and user-wide rules retain the existing basename guard.
    return (len(path.parts) >= 3 and path.parts[0] == "packs" and ".." not in path.parts
            and ".private." not in path.name and not path.name.startswith(".env"))


def _key(path: Path) -> str:
    return str(path.resolve()).casefold()


def _stem(name: str) -> str:
    return re.sub(r"\.ya?ml$", "", name.casefold())


class PackPaths:
    def __init__(self, ws: Path, rules):
        self.ws = ws.resolve()
        self.paths = [Path(p) for p in rules if scoped(Path(p))]
        self.names = {_stem(p.name) for p in self.paths}
        self.targets = {_stem(_key(self.ws / p)) for p in self.paths}

    def mentions(self, text: str) -> bool:
        return any(name in text.casefold() for name in self.names)

    def matches(self, text: str, cwd: Path | None) -> bool:
        if not self.paths:
            return False
        for raw in text.split("、"):
            raw = raw.strip()
            if not raw:
                continue
            if any(c in raw for c in "$\x60*?[]{}~\n"):
                if self.mentions(raw):
                    return True
                continue
            path = Path(raw)
            if not path.is_absolute() and not cwd:
                if self.mentions(raw):
                    return True
                continue
            try:
                target = path if path.is_absolute() else cwd / path
                if _stem(_key(target)) in self.targets:
                    return True
                # Some agents return workspace-relative paths even in a project.
                if path.parts[:1] == ("packs",) and _stem(_key(self.ws / path)) in self.targets:
                    return True
            except (OSError, ValueError, RuntimeError):
                return True
        return False

    def command(self, command: str, cwd: Path | None) -> bool:
        return bool(self.command_reason(command, cwd))

    def command_reason(self, command: str, cwd: Path | None) -> str:
        """Return only a bounded reason code. Never evaluate shell input."""
        if not self.mentions(command):
            return ""
        unknown = "pack_unresolved"
        try:
            if re.match(r"^\s*(?:/\S+/)?(?:ba|z)?sh\s+-", command):
                argv = shlex.split(command)
                if len(argv) != 3 or argv[1] not in ("-c", "-lc"):
                    return unknown
                command = argv[2]
            if re.fullmatch(r"\s*(?:echo|printf)\s+[^;|&<>$`\n]+", command):
                return ""
            # A quoted Python here-document is opaque. Never ignore a protected
            # name in the body, or interpret Python syntax as shell commands.
            def opaque(match):
                if self.mentions(match[0]):
                    raise ValueError
                return "python3\n"
            command = re.sub(r"(?ms)(?:^|(?<=;))[ \t]*python3 - <<'([A-Za-z_][A-Za-z_0-9]*)'\n.*?^\1[ \t]*(?:\n|$)", opaque, command)
            lexer = shlex.shlex(command, posix=True, punctuation_chars=";&|<>()\n")
            lexer.commenters = ""
            lexer.whitespace = " \t\r"
            lexer.whitespace_split = True
            folders = {"PWD": str(cwd)} if cwd and cwd.is_absolute() else {}
            previous = None
            words = []
            found = False
            prefix = True
            separator = ";"
            for word in [*lexer, ";"]:
                if not word or not set(word) <= set(";&|()\n"):
                    words.append(word)
                    continue
                if "(" in word or ")" in word:
                    return unknown
                if not words:
                    continue
                args, words = words, []
                prior, separator = separator, word.strip()
                simple = word.strip() in ("", ";", "&&")
                # Only unconditional, stand-alone assignments at the start.
                if prefix and simple and word.strip() != "&&":
                    if args == ["umask", "077"]:
                        continue
                    assign = re.fullmatch(r"([A-Za-z_]\w*)=(.+)", args[0]) if len(args) == 1 else None
                    if assign and not self.mentions(args[0]):
                        key, value = assign.groups()
                        if key == "PWD":
                            return unknown
                        value = _directory(value, folders)
                        folders.pop(key, None)
                        if value:
                            folders[key] = value
                        continue
                prefix = False
                # Discard bindings after a potential mutation (read, export,
                # reassignment, etc.). Unknown roots always fail closed.
                for key in list(folders):
                    if any(a == key or a.startswith((key + "=", key + "+=")) for a in args):
                        del folders[key]
                if args[0] == "cd":
                    dest = args[2:] if args[1:2] == ["--"] else args[1:]
                    if dest[-2:] == [">", "/dev/null"]:
                        dest = dest[:-2]
                    if prior not in ("", ";", "&&") or not simple or len(dest) != 1:
                        return unknown
                    raw = dest[0]
                    if not raw or "{" in raw.replace("${", ""):
                        return unknown
                    if raw == "-":
                        if previous is None:
                            return unknown
                        path = previous
                    else:
                        expanded = _expand(raw, folders)
                        if "{" in expanded or "}" in expanded:
                            return unknown
                        path = Path(expanded)
                        if not path.is_absolute() and not cwd:
                            return unknown
                        path = (path if path.is_absolute() else cwd / path).resolve(strict=True)
                    if not path.is_dir():
                        return unknown
                    previous, cwd = cwd, path
                    folders["PWD"] = str(path)
                elif args[0] in ("eval", "source", ".") or any(a in ("cd", "pushd", "popd", "chdir") for a in args):
                    return unknown
                if args[0] in ("if", "then", "else", "fi", "for", "while"):
                    return unknown
                if not any(self.mentions(a) for a in args):
                    continue
                if "-C" in args or any(a.startswith("--directory=") for a in args):
                    return unknown
                for a in args:
                    if not self.mentions(a):
                        continue
                    found = True
                    if a.startswith("-") or any(c in a for c in "=\n;|&'\"<>:"):
                        return unknown
                    for literal in _alternatives(_expand(a, folders)):
                        if _stem(Path(literal).name) not in self.names:
                            return unknown
                        if self.matches(literal, cwd):
                            return "pack_path"
            return "" if found else unknown
        except (OSError, ValueError, RuntimeError):
            return unknown


def _expand(value, folders):
    var = re.match(r"^\$(?:([A-Za-z_]\w*)|\{([A-Za-z_]\w*)\})(?=/|$)", value)
    if var:
        root = folders.get(var[1] or var[2])
        if not root:
            raise ValueError
        value = root + value[var.end():]
    if any(c in value for c in "$`*?[]~\\"):
        raise ValueError
    return value


def _directory(value, folders):
    try:
        path = _expand(value, folders)
    except ValueError:
        return None
    if re.fullmatch(r"/[\w./-]*", path):
        return path
    return None


def _alternatives(value):
    """A single brace list of literal path segments, including an empty one."""
    if "{" not in value and "}" not in value:
        return [value]
    m = re.fullmatch(r"([^{}]*)\{([\w./-]*(?:,[\w./-]*)+)\}([^{}]*)", value)
    if not m or m[2].count(",") > 15:
        raise ValueError
    return [m[1] + part + m[3] for part in m[2].split(",")]
