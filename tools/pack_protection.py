"""Match pack protection rules against literal paths, without executing shell input."""
from __future__ import annotations

import ast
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
            # Keep literal Python paths at their original position so preceding
            # cd commands and later shell operations use the same checks.
            def python_command(match):
                if not self.mentions(match[0]):
                    return "python3\n"
                paths = self._python_paths(match[2])
                return shlex.join(["python3", *paths]) + "\n"

            command = re.sub(r"(?ms)(?:^|(?<=;)|(?<=&&))[ \t]*python3 - <<'([A-Za-z_][A-Za-z_0-9]*)'\n(.*?)^\1(?:\n|$)",
                             python_command, command)
            if not self.mentions(command):
                return ""
            lexer = self._path_tokens(command)
            expect_exit = False
            folders = {"PWD": str(cwd)} if cwd and cwd.is_absolute() else {}
            previous = None
            words = []
            found = False
            prefix = True
            separator = ";"
            tokens = [*lexer, ";"]
            for i, word in enumerate(tokens):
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
                if expect_exit:
                    # Only an unconditional exit makes failure to cd terminal.
                    if (separator not in ("", ";") or args[0] != "exit"
                            or len(args) > 2 or (len(args) == 2 and not re.fullmatch(r"[0-9]+", args[1]))):
                        return unknown
                    expect_exit = False
                    continue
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
                    expect_exit = separator == "||"
                    if prior not in ("", ";", "&&") or not (simple or expect_exit) or len(dest) != 1:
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
                    # A later control block cannot affect an already checked path.
                    # Keep rejecting names inside or after unsupported control flow.
                    if (found and prior in ("", ";", "&&")
                            and not any(self.mentions(a) for a in args)
                            and not any(self.mentions(a) for a in tokens[i + 1:])):
                        return ""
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
            return "" if found and not expect_exit else unknown
        except (OSError, ValueError, RuntimeError):
            return unknown

    def _path_tokens(self, command: str) -> list[str]:
        """Keep every pipeline through the last mention, excluding unrelated later checks."""
        lexer = shlex.shlex(command, posix=True, punctuation_chars=";&|<>()\n")
        lexer.commenters = ""
        lexer.whitespace = " \t\r"
        lexer.whitespace_split = True
        words = list(lexer)
        end = len(words)
        for i in reversed(range(len(words))):
            if self.mentions(words[i]):
                return words[:end]
            if words[i] in (";", "\n", ";\n"):
                end = i + 1
        raise ValueError

    def _python_paths(self, body: str) -> list[str]:
        """Recognize simple pathlib edits and text comparisons without running Python."""
        if len(body) > 100_000:
            raise ValueError
        try:
            tree = ast.parse(body)
        except SyntaxError as exc:
            raise ValueError from exc
        parents = {child: node for node in ast.walk(tree) for child in ast.iter_child_nodes(node)}
        paths = []
        bindings = set()
        compared = False
        for node, parent in parents.items():
            if isinstance(node, ast.Call):
                # Unknown calls can change the directory or reinterpret a path.
                if isinstance(node.func, ast.Name) and node.func.id in {"Path", "open", "print", "str", "len"}:
                    continue
                if isinstance(node.func, ast.Attribute) and node.func.attr in {
                    "read_text", "write_text", "replace", "index", "join", "get", "loads", "glob",
                }:
                    continue
                raise ValueError
            if not isinstance(node, ast.Constant) or not isinstance(node.value, str) or not self.mentions(node.value):
                continue
            if (isinstance(parent, ast.Compare) and parent.left is node and len(parent.ops) == 1
                    and isinstance(parent.ops[0], (ast.In, ast.NotIn)) and _stem(node.value) in self.names):
                compared = True
                continue
            if not (isinstance(parent, ast.Call) and isinstance(parent.func, ast.Name)
                    and parent.func.id in {"Path", "open"} and parent.args[:1] == [node]
                    and re.fullmatch(r"[\w./ -]+", node.value)):
                raise ValueError
            if parent.func.id == "Path":
                use = parents[parent]
                if len(parent.args) != 1 or parent.keywords:
                    raise ValueError
                if isinstance(use, ast.Assign) and len(use.targets) == 1 and isinstance(use.targets[0], ast.Name):
                    bindings.add(use.targets[0].id)
                elif not _text_access(use):
                    raise ValueError
            paths.append(node.value)
        # Do not let a relative path be joined to a different root later.
        for node, parent in parents.items():
            if (isinstance(node, ast.Name) and isinstance(node.ctx, ast.Load)
                    and node.id in bindings and not _text_access(parent)):
                raise ValueError
        if not paths and not compared:
            raise ValueError
        return paths


def _text_access(node):
    return isinstance(node, ast.Attribute) and node.attr in {"read_text", "write_text"}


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
