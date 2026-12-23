"""Decide whether a shell command only looks at files or status, so a chat can run it without an approval card.

PowerShell reads commands differently and has a file of its own, look_powershell.py.
This is a gate, unlike command_facts.py, which only words the card. It therefore works the other way around: every
character, program and option has to be on a list here, and anything else means "ask". There is no best guess.

The command may run outside the sandbox. So besides changing nothing and sending nothing, it must not
- start another program: no substitutions, no zsh glob qualifiers, no git settings that name a command;
- follow links while it searches folders (rg -L, grep -R, diff -r), since each file is not checked then;
- show what the sandbox would hide: only visible folders of the home folder, Claude Code's temporary folder and
  the output it saved itself.
"""
from __future__ import annotations

import glob
import os
from pathlib import Path
import re
import subprocess

import key_files

_BARE = re.compile(r"[\w./:@%+,\-]")
_VARIABLE = re.compile(r"\$(?:\{([A-Za-z]\d?)\}|([A-Za-z]\d?)(?!\w))(?![\[:])")
_QUIET = re.compile(r"(?:(?:[12&]?>>?[ \t]*/dev/null)|2>&1|1>&2)(?=[\s;|)]|&&|$)")
_ASSIGN = re.compile(r"([A-Za-z]\d?)=(.*)", re.S)
_DOT_NAMES = {".github", ".worktrees", ".gitignore", ".gitattributes", ".editorconfig", ".nvmrc", ".prettierrc", ".dockerignore", ".env.example", ".env.sample"}
_PRIVATE = re.compile(r"secret|credential|passw|private|token|\.key$|\.pem$", re.I)
_CODE = (".py", ".js", ".cjs", ".mjs", ".ts", ".tsx", ".css", ".md", ".html")   # about secrets, not holding them


class _Ask(Exception):
    """Something here is not on the list."""


def _split(command: str) -> list[tuple[str, list[str]]]:
    """[(operator before it, words)]. A word that the shell would match against files starts with a NUL."""
    parts, words, word, matches, literal = [], [], None, False, False
    before, variables = "", {}
    i, quote = 0, ""

    def close_word():
        nonlocal word, matches, literal
        if word is not None:
            if literal and _ASSIGN.fullmatch(word):   # "X=1" in quotes is a command, not a setting
                raise _Ask
            words.append(("\0" if matches else "") + word)
        word, matches, literal = None, False, False

    def close_part(operator):
        nonlocal words, before
        close_word()
        if words:
            parts.append((before, words))
            if all(_ASSIGN.fullmatch(w) for w in words):
                for w in words:
                    name, value = _ASSIGN.fullmatch(w).groups()
                    if name in variables or not re.fullmatch(r"[\w./@%+,:=\-]+", value):
                        raise _Ask
                    variables[name] = value
        elif operator == "\n":   # an empty line, also after | or &&
            return
        else:
            raise _Ask
        before, words = operator, []

    while i < len(command):
        c = command[i]
        if quote == "'":
            if c == "'":
                quote = ""
            else:
                word += c
            i += 1
        elif c == "$":
            m = _VARIABLE.match(command, i)
            if not m or (m[1] or m[2]) not in variables:
                raise _Ask
            word = (word or "") + variables[m[1] or m[2]]
            i = m.end()
        elif quote == '"':
            if c == '"':
                quote = ""
            elif c == "`":
                raise _Ask
            elif c == "\\" and command[i + 1:i + 2] in ('"', "\\", "$", "`"):
                word += command[i + 1]
                i += 1
            elif c == "\\" and command[i + 1:i + 2] == "\n":
                raise _Ask
            else:
                word += c
            i += 1
        elif c in "'\"":
            literal = literal or "=" not in (word or "")
            quote, word = c, word or ""
            i += 1
        elif word is None and (m := _QUIET.match(command, i)):
            i = m.end()
        elif c in " \t":
            close_word()
            i += 1
        elif c == "\\":
            if command[i + 1:i + 2] == "\n":
                close_word()
            elif i + 1 < len(command) and command[i + 1].isprintable():
                literal = literal or "=" not in (word or "")
                word = (word or "") + command[i + 1]
            else:
                raise _Ask
            i += 2
        elif command.startswith(("&&", "||"), i):
            close_part(command[i:i + 2])
            i += 2
        elif c in ";\n|" and not command.startswith((";;", "|&"), i):
            close_part(c)
            i += 1
        elif c in "*?[]":
            word, matches = (word or "") + c, True
            i += 1
        elif c == "~" and word is None and re.match(r"~(?:/|\s|$)", command[i:]):
            word = str(Path.home())
            i += 1
        elif c == "=" or _BARE.match(c):
            word = (word or "") + c
            i += 1
        else:
            raise _Ask
    if quote:
        raise _Ask
    if words or word is not None:
        close_part("\n")
    elif before not in ("", ";", "\n"):
        raise _Ask
    return parts


def _visible(path: str) -> bool:
    home, uid = os.path.realpath(Path.home()), getattr(os, "getuid", lambda: "")()
    return all(_shown(candidate, home, uid, windows=os.name == "nt") for candidate in {os.path.normpath(path), os.path.realpath(path)})


def _shown(path: str, home: str, uid, *, windows: bool) -> bool:
    if windows:   # one spelling: C:\\Users\\x and c:/users/X are the same folder
        path, home = (p.replace("\\", "/").lower() for p in (path, home))
        if ":" in path[2:]:   # a stream of a file
            return False
    if re.match(re.escape(home) + r"/\.claude/projects/[^/.][^/]*/[^/]+/tool-results/[\w-]+\.txt$", path):
        return True
    if (home + "/").startswith(path.rstrip("/") + "/"):   # the home folder itself, or one around it
        return False
    if path.startswith(home + "/"):
        names = path[len(home) + 1:].split("/")
        if names[0].lower() in ("library", "appdata") or any(n.startswith(".") and n not in _DOT_NAMES for n in names):
            return False
    elif m := re.fullmatch(rf"(?:/private)?/tmp/claude-{uid}/(.+)", path):
        if re.match(r"bash-edit-diff|claude-settings", m[1]):
            return False
        names = [m[1].split("/")[-1]]
    else:
        return False
    if key_files.is_key_name(names[-1]):
        return False
    return not _PRIVATE.search(names[-1]) or names[-1].lower().endswith(_CODE)


class _Look:
    def __init__(self, cwd: str):
        self.cwd = cwd

    def path(self, word: str) -> None:
        matches, word = word.startswith("\0"), word.removeprefix("\0")
        path = os.path.join(self.cwd, word)
        if not matches:
            if not _visible(path):
                raise _Ask
            return
        fixed = re.split(r"[*?\[]", path, maxsplit=1)[0]
        folder = fixed.rsplit("/", 1)[0]
        if re.search(r"/\.", path[len(folder):]) or "**" in path or not (_visible(folder) or _visible(folder + "/x") and folder.startswith(("/tmp/", "/private/tmp/"))):
            raise _Ask
        found = glob.glob(path)
        if len(found) > 300 or not all(_visible(p) for p in found):
            raise _Ask

    @staticmethod
    def options(args: list[str], switches: str, valued: str = "", long: str = "") -> list[str]:
        """Check the options and return the other words. `long` is a regular expression for whole long options."""
        rest, i = [], 0
        while i < len(args):
            arg = args[i]
            if arg == "--":
                return rest + args[i + 1:]
            if arg.startswith("--"):
                if not long or not re.fullmatch(f"--(?:{long})", arg, re.S):
                    raise _Ask
            elif arg.startswith("-") and len(arg) > 1:
                flags, takes = f"[{switches}]" if switches else "(?!)", f"[{valued}]" if valued else "(?!)"
                m = re.fullmatch(rf"-(?:{flags}+|{flags}*({takes})(.*))", arg, re.S)
                if not m:
                    raise _Ask
                if m[1] and not m[2]:
                    i += 1
                    if i >= len(args) or args[i].startswith("\0"):
                        raise _Ask
            else:
                rest.append(arg)
            i += 1
        return rest

    def run(self, words: list[str]) -> None:
        program, args = words[0], words[1:]
        if program not in _PROGRAMS:
            raise _Ask
        # A file called "-ofile" or "--pre=x" would turn a match into an option.
        if any(re.match(r"\0[*?\[-]", a) and not (program == "grep" and re.match(r"\0--(?:in|ex)clude(?:-dir)?=", a)) for a in args):
            raise _Ask
        for word in _PROGRAMS[program](self, args) or []:
            self.path(word)

    # Each returns the words that name files.
    def files(switches, valued="", long=""):   # noqa: N805 - builds the entries below
        return lambda self, args: self.options(args, switches, valued, long)

    def words(switches="", valued="", long=""):   # noqa: N805
        def check(self, args):
            if any(w.startswith("\0") for w in self.options(args, switches, valued, long)):
                raise _Ask
        return check

    def head(self, args):
        return self.options([a for a in args if not re.fullmatch(r"-\d+", a)], "qr", "nc")

    def grep(self, args):
        given = any(re.fullmatch(r"-[a-zA-Z]*e.*", a) and not a.startswith("--") for a in args)
        rest = self.options([a.removeprefix("\0") if a.startswith("\0--") else a for a in args], "abcEFGHhIiLlnoqrsvwx", "eABCm",
                            r"(?:include|exclude|exclude-dir|color|colour)=.*|color|line-number|count|recursive|ignore-case")
        return rest if given else rest[1:]

    def rg(self, args):
        given = any(re.fullmatch(r"-[a-zA-Z]*e.*", a) for a in args) or "--files" in args
        rest = self.options(args, "acFHhiIlNnoPSsUvwx", "egtTABCmM",
                            r"files|hidden|no-heading|no-ignore|count|files-with-matches|line-number|multiline|(?:glob|type|max-count|max-columns|color|sort)=.*")
        return rest if given else rest[1:]

    def sed(self, args):
        scripts, others, args = [], [], list(args)
        while args:
            if args[0] == "-e" and len(args) > 1:
                scripts, args = scripts + [args[1]], args[2:]
            else:
                others, args = others + args[:1], args[1:]
        rest = self.options(others, "nEr")
        if not scripts:
            scripts, rest = rest[:1], rest[1:]
        place = r"(?:\d+|\$|/[^/\n]*/)"
        command = rf"(?:{place}(?:,(?:{place}|\+\d+))?)?(?:[pdq=]|s([/|#,])(?:(?!\1)[^\\\n]|\\[^\n])*\1(?:(?!\1)[^\\\n]|\\[^\n])*\1[gpiI\d]*)"
        for script in scripts or [""]:
            # Inside [ ] a separator is an ordinary character for sed, which would shift where its commands start.
            if re.search(r"\[[^\]]*[/|#,;]", script) or not all(re.fullmatch(command, s.strip()) for s in script.strip("; ").split(";")):
                raise _Ask
        return rest

    def test(self, args):
        if not all(re.fullmatch(r"[\w./-]+|=|!=|!", a) for a in args):   # numbers are evaluated, so no brackets or signs
            raise _Ask

    def echo(self, args):
        if any(a.startswith("\0") for a in args):
            raise _Ask

    def printf(self, args):   # zsh evaluates numbers, and a subscript can hold a command
        if any(re.search(r"[\0$`\[]", a) for a in args) or args[:1] == ["-v"]:
            raise _Ask

    def sleep(self, args):
        if len(args) != 1 or not re.fullmatch(r"\d{1,3}(?:\.\d+)?", args[0]):
            raise _Ask

    def date(self, args):
        if not all(a == "-u" or a.startswith("+") for a in args):
            raise _Ask

    def ps(self, args):   # "ps e" and "ps -E" show the settings, keys included, that a program was started with
        rest = self.options(args, "Aafjlmrvwxe", "opuU")
        if not all(re.fullmatch(r"[auxwrlm]+|\d+", a) for a in rest) or any(re.match(r"-o", a) and re.search("env", a) for a in args):
            raise _Ask

    def lsof(self, args):
        if not all(re.fullmatch(r"-[nPtla]+|-[nPt]*i(?:TCP|UDP|tcp|udp)?[:\d,-]*|-sTCP:LISTEN|-p|\d+", a) for a in args) or "-i" not in "".join(args) and "-p" not in args:
            raise _Ask

    def uniq(self, args):
        rest = self.options(args, "cdiu")
        if len(rest) > 1 or rest and rest[0].startswith("\0"):   # the second one is written
            raise _Ask
        return rest

    def find(self, args):
        roots = []
        while args and not args[0].startswith("-") and args[0] not in ("(", "!"):
            roots, args = roots + args[:1], args[1:]
        while args:
            if args[0] in ("-print", "-print0", "-prune", "-empty", "-ls", "-o", "-or", "-a", "-and", "-not", "!", "(", ")"):
                args = args[1:]
            elif args[0] in ("-name", "-iname", "-path", "-ipath", "-type", "-maxdepth", "-mindepth", "-size", "-mtime", "-mmin") and len(args) > 1 \
                    and not args[1].startswith("\0"):
                args = args[2:]
            elif args[0] == "-newer" and len(args) > 1:
                roots, args = roots + [args[1]], args[2:]
            else:
                raise _Ask
        return roots or ["."]

    def jq(self, args):
        rest = self.options(args, "rcesnMSj", "", "raw-output|compact-output|slurp")
        if not rest or rest[0].startswith("\0") or re.search(r"env|input|import|include|\$__|debug|stderr|halt", rest[0], re.I):
            raise _Ask
        return rest[1:]

    def git(self, args):
        folder = self.cwd
        while args and args[0].startswith("-"):
            if args[0] == "-C" and len(args) > 1:
                self.path(args[1])
                folder, args = os.path.join(folder, args[1]), args[2:]
            elif args[0] == "--no-pager":
                args = args[1:]
            else:
                raise _Ask
        if not args:
            raise _Ask
        sub, args = args[0], args[1:]
        if sub in ("stash", "worktree"):
            if args[:1] != ["list"] or len(args) > 1:
                raise _Ask
        elif sub == "remote":
            if args not in ([], ["-v"]):
                raise _Ask
        elif sub in ("branch", "tag"):
            listing = any(re.fullmatch(r"-l|--list|--contains(?:=.*)?|--points-at(?:=.*)?|--merged|--no-merged", a) for a in args)
            if self.options(args, "arvln" if sub == "branch" else "ln", "", _GIT_LONG) and not listing:
                raise _Ask
        elif sub in _GIT:
            for word in self.options([a for a in args if not re.fullmatch(r"-\d+|-[SGL].+", a)], _GIT[sub], "nUSGL" if sub != "grep" else "eABCm", _GIT_LONG):
                if word.startswith(("\0", "/", "~")) or ".." in word.split("/"):
                    if word.startswith("\0") and self.cwd != folder:
                        raise _Ask
                    self.path(word)
        else:
            raise _Ask
        _plain_repository(os.path.realpath(folder), nested=sub in ("status", "diff"))



_GIT = {"status": "sbuvz", "log": "piqwbc", "diff": "pwbqMCR", "show": "pqswb", "rev-parse": "q", "ls-files": "omdcstz", "ls-tree": "rdtlz",
        "blame": "swMCe", "merge-base": "a", "rev-list": "", "grep": "nilIwcEFPhHv", "shortlog": "snec", "describe": "", "cat-file": "tsep"}
_GIT_LONG = (r"stat|shortstat|numstat|name-only|name-status|oneline|short|cached|staged|graph|all|decorate|no-decorate|no-color|follow|reverse|"
             r"abbrev-ref|abbrev-commit|show-toplevel|show-current|show-prefix|git-dir|git-common-dir|list|merged|no-merged|no-merges|merges|count|left-right|"
             r"is-ancestor|verify|quiet|branch|others|exclude-standard|modified|deleted|first-parent|summary|patch|no-patch|check|raw|no-renames|tags|always|"
             r"ignore-all-space|ignore-space-change|porcelain(?:=v?\d)?|"
             r"(?:format|pretty|since|until|after|before|author|grep|date|abbrev|unified|max-count|skip|diff-filter|sort|contains|points-at|untracked-files|stat)=.*")
# Any git setting that names a command, or reads further settings from elsewhere.
_GIT_COMMANDS = re.compile(r"fsmonitor|pager|textconv|external|command|include|hookspath|alias|editor|program|process|clean|smudge|worktree\s*=|driver|"
                           r"promisor|partialclone|uploadpack|gpg|recurse", re.I)


def _plain_repository(folder: str, *, nested: bool) -> None:
    """Raise unless git would find an ordinary repository here whose own settings start nothing."""
    while True:
        marker = os.path.join(folder, ".git")
        if os.path.lexists(marker):
            break
        if os.path.exists(os.path.join(folder, "HEAD")) or os.path.dirname(folder) == folder:   # a bare repository, or none
            raise _Ask
        folder = os.path.dirname(folder)
    try:
        if os.path.islink(marker):
            raise _Ask
        if os.path.isfile(marker):
            marker = os.path.join(folder, Path(marker).read_text(encoding="utf-8").strip().removeprefix("gitdir:").strip())
        common = os.path.join(marker, "commondir")
        shared = os.path.join(marker, Path(common).read_text(encoding="utf-8").strip()) if os.path.exists(common) else marker
        for base in {marker, shared}:
            if os.path.lexists(os.path.join(base, "hooks/post-index-change")):   # runs when git status saves what it learned
                raise _Ask
            for name in ("config", "config.worktree"):
                path = os.path.join(base, name)
                if os.path.exists(path) and _GIT_COMMANDS.search(Path(path).read_text(encoding="utf-8")):
                    raise _Ask
        if nested:   # git also looks into repositories inside this one, with their settings
            listed = subprocess.run(["git", "-c", "core.fsmonitor=false", "-C", folder, "ls-files", "-s"], capture_output=True, timeout=5)
            if listed.returncode or re.search(rb"(?m)^160000 ", listed.stdout):
                raise _Ask
    except (OSError, UnicodeError, subprocess.SubprocessError):
        raise _Ask from None


_PROGRAMS = {
    "ls": _Look.files("AaBCcdFfGghiklmnoOpqRrSsTtuUvWwx1@", "", r"color(?:=\w+)?"), "cat": _Look.files("benstuv"), "head": _Look.head, "tail": _Look.head,
    "wc": _Look.files("clmwL"), "grep": _Look.grep, "egrep": _Look.grep, "fgrep": _Look.grep, "rg": _Look.rg, "sed": _Look.sed,
    "cut": _Look.files("sn", "bcdf"), "tr": _Look.words("cdsC"), "sort": _Look.files("bdfghiMnRrsuVz", "kt"), "uniq": _Look.uniq,
    "nl": _Look.files("", "bwsv"), "rev": _Look.files(""), "column": _Look.files("t", "s"), "echo": _Look.echo, "printf": _Look.printf, "pwd": _Look.words("LP"),
    "true": _Look.words(), "false": _Look.words(), "sleep": _Look.sleep, "date": _Look.date, "basename": _Look.words("a", "s"), "dirname": _Look.words(),
    "realpath": _Look.files(""), "readlink": _Look.files("fn"), "which": _Look.words("as"), "uptime": _Look.words(), "whoami": _Look.words(), "uname": _Look.words("amnrsv"),
    "sw_vers": _Look.words("", "", "productVersion|buildVersion"), "stat": _Look.files("xLlnqs", "ft"), "file": _Look.files("bihIL", "", "mime-type|brief"),
    "du": _Look.files("shkmcaxg", "d"), "df": _Look.words("hkmgPi"), "shasum": _Look.files("", "a"), "md5": _Look.files("qr"), "sha256sum": _Look.files(""),
    "diff": _Look.files("uNqwbBaiy", "U", "brief|stat"), "cmp": _Look.files("sl"), "comm": _Look.files("123"), "find": _Look.find,
    "test": _Look.test, "ps": _Look.ps, "pgrep": _Look.words("flaxn"), "lsof": _Look.lsof, "jq": _Look.jq, "git": _Look.git,
}


def allowed(command: str, cwd: str) -> bool:
    """True when this command, run in this folder, only looks. Any doubt is False."""
    if not isinstance(command, str) or not command.strip() or len(command) > 8000 or os.name == "nt":
        return False
    if "\0" in command or not os.path.isabs(cwd or "") or not _visible(cwd):
        return False
    try:
        look, certain = _Look(cwd), True   # certain: this part surely runs, in this shell
        parts = _split(command)
        for i, (before, words) in enumerate(parts):
            after = parts[i + 1][0] if i + 1 < len(parts) else ""
            certain = before in ("", ";", "\n") or before == "&&" and certain
            sets = all(_ASSIGN.fullmatch(w) for w in words)
            if sets or words[0] == "cd":
                # Later paths depend on it, so it has to take effect: not in a pipe, and not after something that may fail.
                if not certain or after in ("|", "||"):
                    return False
                if words[0] == "cd":
                    if len(words) != 2 or words[1].startswith(("\0", "-")):
                        return False
                    look.path(words[1])
                    folder = os.path.normpath(os.path.join(look.cwd, words[1]))
                    if not os.path.isdir(folder):
                        return False
                    look.cwd = folder
                continue
            certain = False
            look.run(words)
    except (_Ask, OSError, ValueError, RecursionError):
        return False
    return True
