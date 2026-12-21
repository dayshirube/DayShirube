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
        """Disambiguate literal arguments. Keep ambiguous references blocked."""
        if not self.mentions(command):
            return False
        try:
            # Codex reports the outer login shell, including quoting.
            if re.match(r"^\s*(?:/\S+/)?(?:ba|z)?sh\s+-", command):
                argv = shlex.split(command)
                if len(argv) != 3 or argv[1] not in ("-c", "-lc"):
                    return True
                command = argv[2]
            if re.fullmatch(r"\s*(?:echo|printf)\s+[^;|&<>$\x60\n]+", command):
                return False
            lexer = shlex.shlex(command, posix=True, punctuation_chars=";&|<>()\n")
            lexer.commenters = ""
            lexer.whitespace = " \t\r"
            lexer.whitespace_split = True
            words = []
            found = False
            for word in [*lexer, ";"]:
                if word and set(word) <= set(";&|()\n"):
                    if words and words[0] == "cd":
                        args = words[2:] if words[1:2] == ["--"] else words[1:]
                        if (len(args) != 1 or args[0] == "-" or any(c in args[0] for c in "$\x60*?[]{}~")
                                or word.strip() not in ("", ";", "&&")):
                            return True
                        path = Path(args[0])
                        if not path.is_absolute() and not cwd:
                            return True
                        cwd = (path if path.is_absolute() else cwd / path).resolve(strict=True)
                        if not cwd.is_dir():
                            return True
                    elif "cd" in words or any(w in ("pushd", "popd", "-C", "chdir") for w in words):
                        return True
                    if "(" in word or ")" in word:
                        return True
                    words = []
                    continue
                words.append(word)
                if not self.mentions(word):
                    continue
                found = True
                # Embedded programs, patterns and computed paths are not literal filenames.
                if (_stem(Path(word).name) not in self.names or word.startswith("-")
                        or any(c in word for c in "=\n;|&'\"<>:") or self.matches(word, cwd)):
                    return True
            return not found
        except (OSError, ValueError, RuntimeError):
            return True
