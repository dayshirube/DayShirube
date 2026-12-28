"""Read a shell command and list what it does to what, for the approval card.

command_words.py names the kinds of operation. This names their targets as well: which files are deleted, where
something is sent, which program runs and how that program describes itself. Programs written inside the command
(heredocs, -c, throwaway files) are read too, because that is where most of the work happens.

Only what was found is reported, and what could not be read is said to be unknown. Nothing here decides whether a
command may run. Every fact is {"k": kind, "items": [...], "more"?: n, "strong"?: true}; an item is {"t": literal}
or {"s": Japanese sentence that the screen translates, "a": [values]}, with "d" for a program's own description.
"""
from __future__ import annotations

import json
import os
from pathlib import Path
import re
import shlex
import tempfile

import command_words as words_of

# In the order shown: what cannot be taken back comes first.
KINDS = ("delete", "discard", "send", "admin", "install", "stop", "permission", "commit", "move", "write", "run", "test",
         "network", "read")
STRONG = {"delete", "discard", "send", "admin"}
MAX_ITEMS = 3
UNKNOWN_PLACE = "場所は実行するまで分かりません"
TEMP = "一時ファイル"
_TEMP_MARK = "/tmp/_temporary_"   # stands for a folder made by mktemp

_READERS = set("""cd pushd popd grep egrep fgrep rg head tail cut echo cat ls uniq wc diff cmp comm date which type ps pgrep stat file
shasum sha256sum md5 md5sum pwd sleep printf test [ [[ true false tr sort base64 iconv uptime setopt jq basename dirname seq wait du df tree realpath readlink id whoami
uname hostname lsof otool nm strings column nl rev fold paste join expr bc cal env printenv less more tput mdls sw_vers
export set unset local readonly declare typeset return exit break continue shift read ulimit umask hash command
fi done esac case select in } ]] : for function then do else jobs disown get-childitem get-content select-string""".split())
# Settings that make a harmless-looking command run something else.
_STEERING = re.compile(r"PATH|IFS|ENV|BASH_ENV|LESSOPEN|\w*PAGER|\w*EDITOR|GIT_\w+|LD_\w+|DYLD_\w+")
_ASSIGN = re.compile(r"([A-Za-z_]\w*)\+?=(.*)", re.S)
_ZSH_FLAGS = re.compile(r"\$\{\(([a-zA-Z@%#]+)\)")
_HOST = re.compile(r"https?://([^/\s\"'`|&#?)>\\:]+)(:\d+)?", re.I)
_LOCAL = re.compile(r"(?:.+\.)?localhost|127(?:\.\d+){3}|0\.0\.0\.0|\[?::1\]?", re.I)
_PLAIN = re.compile(r"[\w@./:=+,#~-]{1,80}")
_TEST = re.compile(r"(?:^|/)test_[^/]*$|(?:_test|\.test|\.spec|\.browser)\.\w+$|(?:^|/)verify\.py$")
_TEST_TOOLS = {"pytest", "vitest", "jest", "mocha", "playwright", "tsc", "eslint", "ruff", "mypy", "shellcheck"}
_DEPLOY = re.compile(r"(?:docker push|wrangler (?:pages )?(?:deploy|publish)|vercel(?: deploy)?|netlify deploy|firebase deploy|"
                     r"twine upload|terraform (?:apply|destroy)|kubectl (?:apply|delete)|az \S+(?: \S+)? (?:create|update|delete))\b")
# Files that change how the computer or other apps behave, wherever the work is.
_SETTINGS = re.compile(r"~/\.(?!cache/|npm/|Trash/)[^/]+(?:/|$)|~/Library/(?:LaunchAgents|Preferences)/|/(?:etc|usr|Library|System|opt)/")
_LANGS = {"python": "Python", "node": "JavaScript", "ruby": "Ruby", "perl": "Perl", "bash": "shell", "php": "PHP"}
_SCRIPT = {".py", ".js", ".mjs", ".cjs", ".ts", ".sh", ".rb"}
_GH_READ = {"view", "list", "status", "diff", "checks", "watch", "search", "download", "clone", "checkout"}
_GH_PR = {"create": "GitHub に PR を作成", "merge": "PR を統合", "comment": "PR にコメント", "edit": "PR の内容を変更",
          "close": "PR を閉じる", "review": "PR にレビューを送信", "ready": "PR をレビュー待ちに変更"}
_GH_PR_N = {"merge": "PR {0} を統合", "comment": "PR {0} にコメント", "edit": "PR {0} の内容を変更", "close": "PR {0} を閉じる"}


class _Reader:
    def __init__(self, cwd: str = ""):
        self.cwd = cwd if os.path.isabs(cwd or "") else ""
        self.base = self.cwd
        self.vars: dict[str, str | None] = {"HOME": str(Path.home()), "TMPDIR": _TEMP_MARK, "PWD": self.cwd or None}
        self.files: dict[str, str] = {}      # written earlier in this command: path -> text
        self.bodies: list[tuple[str, bool]] = []
        self.functions: set[str] = set()
        self.found: dict[str, list[dict]] = {}
        self.strong: set[str] = set()
        self.scanned: set[str] = set()

    # ---- collecting ----
    def add(self, kind: str, item: dict, *, strong: bool | None = None) -> None:
        rows = self.found.setdefault(kind, [])
        if item not in rows:
            rows.append(item)
        if kind in STRONG if strong is None else strong:
            self.strong.add(kind)

    def expand(self, word: str) -> str:
        """Put in the variables this command itself has set. Unknown ones stay as written."""
        def value(m):
            got = self.vars.get(m[1] or m[2])
            return m[0] if got is None else got
        return re.sub(r"\$(?:\{(\w+)\}|(\w+))", value, word)

    def path(self, word: str) -> str:
        word = self.expand(word)
        if word == "~" or word.startswith("~/"):
            word = str(Path.home()) + word[1:]
        if not os.path.isabs(word):
            if not self.cwd:
                return word
            word = os.path.join(self.cwd, word)
        return os.path.normpath(word)

    @staticmethod
    def unclear(path: str) -> bool:
        return not path or "$" in path or "`" in path or path in ("{}", "-") or path.endswith("/{}")

    def temporary(self, path: str) -> bool:
        if self.unclear(path):
            return False
        if path == _TEMP_MARK or path.startswith(_TEMP_MARK + "/"):
            return True
        # The work folder itself may sit under the temporary folder (a test checkout, a throwaway clone): what is in it is
        # still the user's work, so it is named rather than called temporary.
        if self.base and (path == self.base or path.startswith(self.base + "/")):
            return False
        roots = ("/tmp", "/private/tmp", "/var/folders", "/private/var/folders", os.path.normpath(tempfile.gettempdir()))
        return any(path.startswith(root + "/") for root in roots)

    def place(self, word: str, *, full: bool = False) -> dict:
        path = self.path(word)
        if self.unclear(path):
            return {"s": UNKNOWN_PLACE}
        if self.temporary(path):
            return {"s": TEMP}
        home = str(Path.home())
        if not full and self.base and path.startswith(self.base + "/"):
            path = path[len(self.base) + 1:]
        elif path == home or path.startswith(home + "/"):
            path = "~" + path[len(home):]
        if len(path) > 72:
            path = path[:20] + "…" + path[-50:]
        return {"t": path}

    # ---- shell ----
    def shell(self, command: str, depth: int = 0) -> None:
        if depth > 3:
            self.add("run", {"s": "読み取れない部分があります"})
            return

        def keep(m):
            body = re.sub(r"\n[ \t]*%s[ \t]*$" % re.escape(m[2]), "", m[0].split("\n", 1)[1] if "\n" in m[0] else "")
            self.bodies.append((body, bool(m[1])))
            return f" __HEREDOC_{len(self.bodies) - 1}__ {m[3]}"
        command = words_of._HEREDOC.sub(keep, command.replace("\\\n", " "))
        command = re.sub(r"(?m)^[ \t]*#.*$", "", command)
        outer = self.cwd
        for words, targets in self.segments(self.substitute(command, depth)):
            self.simple(words, targets, depth)
        if depth:
            self.cwd = outer

    def substitute(self, text: str, depth: int, *, quotes: bool = True) -> str:
        """Read the commands inside $( ) and backticks, and leave a variable in their place."""
        out, i, single, double = [], 0, False, False
        while i < len(text):
            c = text[i]
            if c == "\\" and not single:
                out.append(text[i:i + 2]); i += 2
                continue
            if quotes and c == "'" and not double:
                single = not single
            elif quotes and c == '"' and not single:
                double = not double
            # Keep zsh flags such as ${(f)files} in one word through shlex.
            # Only escape the flag parentheses so nested commands are still inspected.
            if c == "$" and not single and not double and (flags := _ZSH_FLAGS.match(text, i)):
                out.append(r"${\(" + flags[1] + r"\)")
                i = flags.end()
                continue
            if not single and (text.startswith("$(", i) or c == "`"):
                end = text.find("`", i + 1) if c == "`" else _closing(text, i + 1)
                if end > 0:
                    if text.startswith("$((", i):
                        out.append("0")   # arithmetic
                    else:
                        inner = text[i + 1:end] if c == "`" else text[i + 2:end]
                        name = f"__SUB_{len(self.vars)}__"
                        self.vars[name] = None
                        self.shell(inner, depth + 1)
                        if re.match(r"\s*mktemp\b", inner):
                            self.vars[name] = _TEMP_MARK
                        out.append("${" + name + "}")
                    i = end + 1
                    continue
            out.append(c); i += 1
        return "".join(out)

    @staticmethod
    def segments(command: str):
        """(words, files written by redirects) for each simple command."""
        lexer = shlex.shlex(command, posix=True, punctuation_chars="();<>|&\n")
        lexer.whitespace, lexer.whitespace_split, lexer.commenters = " \t\r", True, ""
        words, targets, redirect = [], [], ""
        for token in lexer:
            if token and set(token) <= set("();<>|&\n"):
                if ">" in token or "<" in token:
                    redirect = token
                    if words and words[-1] in ("1", "2"):   # 2>file
                        words.pop()
                else:
                    if token.startswith("()") and len(words) == 1:
                        words = ["function", words[0]]
                    yield words, targets
                    words, targets, redirect = [], [], ""
            elif redirect:
                if ">" in redirect and token != "/dev/null" and not (redirect.endswith("&") and re.fullmatch(r"\d|-", token)):
                    targets.append(token)
                redirect = ""
            else:
                words.append(token)
        yield words, targets

    def simple(self, words: list[str], targets: list[str], depth: int) -> None:
        bodies = [self.bodies[int(m[1])] for w in words if (m := re.fullmatch(r"__HEREDOC_(\d+)__", w))]
        words = [w for w in words if not re.fullmatch(r"__HEREDOC_\d+__", w)]
        for body, quoted in bodies:
            if not quoted:
                self.substitute(body, depth, quotes=False)
        for target in targets:
            self.write(target)
            if bodies and words[:1] == ["cat"]:
                self.files[self.path(target)] = bodies[0][0]
        while words:
            head = words[0].rsplit("/", 1)[-1].lower()
            if m := _ASSIGN.fullmatch(words[0]):
                value = self.expand(m[2])
                self.vars[m[1]] = None if re.search(r"[$`]", value) else value
                if _STEERING.fullmatch(m[1]):
                    self.found.setdefault("_env", [])
                words = words[1:]
            elif head in ("export", "local", "readonly") and len(words) > 1:
                words = [w for w in words[1:] if "=" in w]
                for w in words:
                    self.simple([w], [], depth)
                return
            elif head == "sudo":
                self.add("admin", {"s": "パソコン全体の設定に触れることがあります"})
                words = _skip_flags(words[1:], ("-u", "-g"))
            elif head == "timeout":
                words = _skip_flags(words[1:], ("-s", "-k"))[1:]
            elif head in ("env", "nice", "xargs", "caffeinate") and len(words) > 1:
                words = _skip_flags(words[1:], ("-u", "-n", "-P", "-L", "-s", "-t"))
                if head == "xargs" and words:
                    words = [*words, "$xargs"]
            elif head in ("nohup", "time", "command", "exec", "then", "do", "else", "elif", "if", "while", "until", "!", "{"):
                if head == "command" and words[1:2] in (["-v"], ["-V"]):
                    return self.read()
                words = words[1:]
            else:
                break
        if words:
            self.program(words, bodies, depth)

    def read(self) -> None:
        self.found.setdefault("read", [])

    def write(self, word: str) -> None:
        path, item = self.path(word), self.place(word)
        if "t" in item and _SETTINGS.match("~" + path[len(str(Path.home())):] if path.startswith(str(Path.home()) + "/") else path):
            return self.add("write", {"s": "{0}（パソコンやアプリの設定）", "a": [item["t"]]}, strong=True)
        self.add("write", item)

    def delete(self, word: str) -> None:
        path, item = self.path(word), self.place(word, full=True)
        temporary = self.temporary(path)
        if "t" in item and os.path.isdir(path):
            item = {"s": "{0}（フォルダごと）", "a": [item["t"]]}
        self.add("delete", item, strong=not temporary)

    def program(self, words: list[str], bodies: list, depth: int) -> None:
        program = words[0].rsplit("/", 1)[-1].lower().removesuffix(".exe")
        args = [self.expand(a) for a in words[1:]]
        plain = [a for a in args if not a.startswith("-")]
        if words[0] == "function" and len(words) == 2:
            self.functions.add(words[1])
        elif words[0] in self.functions:
            pass
        elif program == "cd" or program == "pushd":
            target = self.path(plain[0]) if plain else str(Path.home())
            self.cwd = "" if self.unclear(target) else target
            self.read()
        elif deploy := _DEPLOY.match(" ".join([program, *args])):
            self.add("send", {"s": "公開先やクラウドに反映（{0}）", "a": [deploy[0]]})
        elif program == "git":
            self.git(args)
        elif program == "gh":
            self.gh(args)
        elif program in ("curl", "wget", "invoke-webrequest", "invoke-restmethod", "iwr", "irm"):
            self.fetch(program, args)
        elif program in ("rm", "rmdir", "unlink", "trash", "shred", "remove-item", "ri", "del", "erase", "rd"):
            for word in plain or ["$"]:
                self.delete(word)
        elif program in ("kill", "pkill", "killall", "stop-process", "taskkill"):
            names = [a for a in plain if re.fullmatch(r"[\w .:/@-]{1,60}", a) and not a.isdigit()]
            by_name = program != "kill"
            for name in names if by_name else []:
                self.add("stop", {"s": "名前に「{0}」が付くプログラム", "a": [name]}, strong=True)
            if not by_name or not names:
                self.add("stop", {"s": "番号で指定したプログラム"}, strong=False)
        elif program in ("chmod", "chown", "chgrp", "icacls"):
            for word in plain[1:]:
                self.add("permission", self.place(word))
        elif program in ("mv", "move-item", "move", "ren", "rename-item") and len(plain) > 1:
            source, target = self.place(plain[0]), self.place(plain[-1])
            self.add("move", {"s": "{0} → {1}", "a": [source["t"], target["t"]]} if "t" in source and "t" in target
                     else target if "t" in target else source)
        elif program in ("cp", "ln", "copy-item", "rsync", "ditto", "install") and len(plain) > 1:
            if program == "rsync" and (m := re.match(r"([\w.@-]{2,}):", plain[-1])):
                self.add("send", {"s": "{0} へ送信", "a": [m[1]]})
            else:
                self.write(plain[-1])
                if program == "rsync" and any(a.startswith("--delete") for a in args):
                    self.add("delete", {"s": "{0} の中の、コピー元に無いファイル", "a": [self.place(plain[-1], full=True).get("t", "?")]},
                             strong=not self.temporary(self.path(plain[-1])))
        elif program in ("scp", "sftp", "ssh"):
            m = next((m for a in plain if (m := re.match(r"(?:[\w.-]+@)?([\w.-]+)(?=:|$)", a))), None)
            self.add("send", {"s": "{0} へ接続して操作", "a": [m[1] if m else "?"]})
        elif program in ("tee", "touch", "mkdir", "new-item", "set-content", "add-content", "out-file", "truncate"):
            for word in plain:
                self.write(word)
        elif program == "sed" and any(re.match(r"-[a-zA-Z]*i|--in-place", a) for a in args):
            names = [a for a in plain if a]
            for word in names[1:] if not any(a in ("-e", "-f") for a in args) else names[-1:]:
                self.write(word)
        elif program in ("sort", "tree", "iconv", "base64") and "-o" in args[:-1]:
            self.write(args[args.index("-o") + 1])
        elif program == "rg" and any(a.startswith("--pre") for a in args):
            self.add("run", {"s": "読み取れない部分があります"})
        elif program == "tar" and args and re.match(r"-?[a-zA-Z]*x", args[0]) or program in ("unzip", "gunzip", "zip", "tar", "gzip"):
            self.add("write", {"s": "まとめたファイル（圧縮・展開）"})
        elif program == "find":
            self.find(args, plain, depth)
        elif program in words_of._INSTALLERS | {"npx", "bunx", "uvx"}:
            self.package(program, args, plain, bodies, depth)
        elif program == "docker":
            self.docker(args, plain)
        elif re.fullmatch(r"python[\d.]*|node|bun|deno|ruby|perl|php|bash|sh|zsh|pwsh|powershell", program):
            self.interpreter(program, args, bodies, depth)
        elif program in ("source", ".") and plain:
            self.script_file(plain[0], [], depth)
        elif program == "trap" and plain:
            self.shell(plain[0], depth + 1)
        elif program in ("claude", "codex"):
            free = re.search(r"danger|bypass|--yolo|--full-auto", " ".join(args))
            self.add("run", {"s": "別の AI を確認なしの設定で起動（{0}）" if free else "別の AI を起動（{0}）", "a": [program]}, strong=bool(free))
        elif program == "osascript":
            self.add("run", {"s": "ほかのアプリを操作（AppleScript）"}, strong=True)
        elif program == "open":
            self.add("run", {"s": "アプリや画面を開く（{0}）", "a": [" ".join(a for a in plain[:1])[-60:] or "?"]})
        elif program in ("az", "kubectl", "terraform") and any(
                a in ("show", "list", "get", "logs", "plan", "output", "validate", "fmt", "describe") for a in plain[:4]):
            self.add("network", {"s": "クラウドの情報を読む（{0}）", "a": [_label(program, plain)]})
        elif program == "eval":
            self.add("run", {"s": "読み取れない部分があります"})
        elif program == "mktemp":
            self.add("write", {"s": TEMP})
        elif program in _TEST_TOOLS:
            self.add("test", {"t": program})
        elif program in ("make", "cargo", "go", "swift", "xcodebuild", "xcrun", "swiftc"):
            self.add("test" if "test" in plain[:1] else "run", {"t": _label(program, plain)})
        elif program == "awk" and not re.search(r"system|getline|[>|]", args[0] if args else "") or program == "sed":
            self.read()
        elif program in _READERS:
            self.read()
        elif "/" in words[0] or words[0].startswith("$"):
            self.script_file(words[0], args, depth)
        else:
            self.add("run", {"t": _label(program, plain)})

    def git(self, args: list[str]) -> None:
        safe, cwd = True, self.cwd
        while args and args[0].startswith("-"):
            if args[0] == "-C" and len(args) > 1:
                self.cwd = self.path(args[1])
            safe = safe and args[0] in ("-C", "--no-pager", "-P")
            args = args[2:] if args[0] in ("-C", "-c", "--git-dir", "--work-tree") else args[1:]
        sub, rest = (args[0], args[1:]) if args else ("", [])
        plain = [a for a in rest if not a.startswith("-")]
        if sub == "push":
            names = " ".join(a for a in plain if _PLAIN.fullmatch(a))[:80]
            if any(a in ("--delete", "-d") for a in rest) or any(a.startswith(":") for a in plain):
                self.add("send", {"s": "GitHub などのブランチを削除（{0}）", "a": [names]})
            elif any(a in ("-f", "--force", "--mirror") or a.startswith("--force") for a in rest) or any(a.startswith("+") for a in plain):
                self.add("send", {"s": "GitHub などの履歴を上書き（{0}）", "a": [names]})
            else:
                self.add("send", {"s": "GitHub などへ push（{0}）", "a": [names]} if names else {"s": "GitHub などへ push"})
        elif sub == "commit":
            self.add("commit", {"s": "直前の記録を作り直す"} if "--amend" in rest else {"s": "変更を記録（コミット）"})
        elif sub in ("fetch", "pull", "clone", "ls-remote"):
            self.add("network", {"s": "GitHub などから最新を取得"})
        elif sub == "rm":
            for word in plain:
                self.delete(word)
        elif sub == "clean":
            self.add("delete", {"s": "Git に登録していないファイル"})
        elif sub == "restore" and "--staged" not in rest or sub == "checkout" and ("--" in rest or "." in rest):
            for word in plain or ["."]:
                self.add("discard", {"s": "{0} の未保存の変更", "a": [self.place(word).get("t", "?")]})
        elif sub == "reset" and "--hard" in rest:
            self.add("discard", {"s": "まだコミットしていない変更すべて"})
        elif sub == "stash" and plain[:1] in (["drop"], ["clear"]):
            self.add("discard", {"s": "よけておいた変更（stash）"})
        elif sub == "branch" and any(a in ("-d", "-D", "--delete") for a in rest):
            for name in plain:
                self.add("delete", {"s": "ブランチ {0}", "a": [name]})
        elif sub == "worktree" and plain[:1] == ["remove"] and len(plain) > 1:
            self.delete(plain[1])
        elif sub == "worktree" and plain[:1] == ["add"] and len(plain) > 1:
            self.write(plain[1])
        elif sub in ("status", "log", "diff", "show", "rev-parse", "grep", "ls-files", "ls-tree", "blame", "describe", "cat-file",
                     "merge-base", "rev-list", "hash-object", "shortlog", "check-ignore", "for-each-ref", "") and safe \
                and not any(a.startswith(("--output", "--ext-diff", "--open", "-O")) for a in rest) \
                or sub in ("branch", "remote", "tag", "worktree", "stash", "config") and (not plain or plain[0] in ("list", "get-url", "show")):
            self.read()
        else:
            self.add("commit", {"s": "Git の状態を変更（{0}）", "a": [f"git {sub}"]})
        self.cwd = cwd

    def gh(self, args: list[str]) -> None:
        plain = [a for a in args if not a.startswith("-")]
        group, action = (plain + ["", ""])[:2]
        number = next((f"#{a}" for a in plain[2:3] if a.isdigit()), "")
        if group == "api":
            method = next((a for flag, a in zip(args, args[1:]) if flag in ("-X", "--method")), "").upper()
            if method not in ("", "GET") or any(re.match(r"-[Ff]|--(?:field|raw-field|input)|-X(?!GET)\w", a) for a in args) and method != "GET":
                self.add("send", {"s": "GitHub の設定やデータを変更"})
            else:
                self.add("network", {"s": "GitHub の情報を読む"})
        elif group == "pr" and action in _GH_PR:
            self.add("send", {"s": _GH_PR_N[action], "a": [number]} if number and action in _GH_PR_N else {"s": _GH_PR[action]})
        elif action in _GH_READ or group in ("search", "status", "auth", "browse", "--version", ""):
            self.add("network", {"s": "GitHub の情報を読む"})
        else:
            self.add("send", {"s": "GitHub を操作（{0}）", "a": [_label("gh", plain)]})

    def fetch(self, program: str, args: list[str]) -> None:
        hosts = _hosts(" ".join(args))
        outside = [h for h in hosts if not _LOCAL.fullmatch(h.split(":")[0])]
        sending = any(re.match(r"-(?:[a-zA-Z]*[dFT]$|-data|-form|-upload-file|-json|-post-|X(?i:POST|PUT|PATCH|DELETE))", a)
                      or a.upper() in ("POST", "PUT", "PATCH", "DELETE") or a.lower() in ("-body", "-infile") for a in args)
        for flag, value in zip(args, args[1:]):
            if flag in ("-o", "--output", "-O") and value != "/dev/null" and (program != "curl" or flag != "-O"):
                self.write(value)
        self.reach(outside, sending=sending, unknown=not hosts)
        if sending and hosts and not outside:
            self.add("run", {"s": "この PC で動いているサーバーを操作（{0}）", "a": [hosts[0]]})
        elif hosts and not outside:
            self.read()

    def reach(self, hosts: list[str], *, sending: bool, unknown: bool = False) -> None:
        kind = "send" if sending else "network"
        for host in hosts:
            self.add(kind, {"s": "{0} へ送信" if sending else "{0} から読む", "a": [host]})
        if unknown:
            self.add(kind, {"s": "相手は実行するまで分かりません"})

    def find(self, args: list[str], plain: list[str], depth: int) -> None:
        root = plain[0] if plain else "."
        for flag in ("-exec", "-execdir", "-ok"):
            if flag in args and args[args.index(flag) + 1:]:
                self.program([a if a != "{}" else "$found" for a in args[args.index(flag) + 1:]], [], depth + 1)
        if "-delete" in args:
            self.add("delete", {"s": "{0} の中の条件に合うファイル", "a": [self.place(root, full=True).get("t", TEMP)]},
                     strong=not self.temporary(self.path(root)))
        self.read()

    def package(self, program: str, args: list[str], plain: list[str], bodies: list, depth: int) -> None:
        if program in ("npx", "bunx", "uvx") and plain:
            name = plain[0].rsplit("@", 1)[0] or plain[0]
            if name in _TEST_TOOLS or _DEPLOY.match(" ".join(plain)):
                self.program(plain, bodies, depth)
            else:
                self.add("run", {"s": "公開されている部品 {0}（無ければ取得する）", "a": [_label(name, plain[1:])]})
            return
        action = next(iter(plain), "")
        if action in ("install", "i", "add", "ci", "upgrade", "update"):
            names = [a for a in plain[1:] if _PLAIN.fullmatch(a)]
            for name in names:
                self.add("install", {"t": name})
            if not names:
                self.add("install", {"s": "このプロジェクトが使う部品一式（{0}）", "a": [program]})
        elif action == "publish":
            self.add("send", {"s": "{0} に公開", "a": [program]})
        elif action in ("uninstall", "remove", "rm"):
            self.add("delete", {"s": "インストール済みの {0}", "a": [" ".join(plain[1:])[:60]]})
        elif action in ("list", "ls", "view", "outdated", "audit", "show", "info", "--version", "freeze", ""):
            self.read()
        else:
            script = plain[1] if action in ("run", "run-script") and len(plain) > 1 else action
            item = {"t": f"{program} run {script}"[:80]}
            try:
                body = json.loads((Path(self.cwd) / "package.json").read_text(encoding="utf-8"))["scripts"][script]
                item["d"] = words_of.hide_secrets(str(body))[:80]
            except (OSError, ValueError, KeyError, TypeError):
                pass
            self.add("test" if re.search(r"test|lint|check|typecheck", script) else "run", item)

    def docker(self, args: list[str], plain: list[str]) -> None:
        action = next(iter(plain), "")
        if action in ("ps", "logs", "images", "inspect", "version", "info", "stats", "top", "port", "diff", "events"):
            self.read()
        elif action in ("stop", "kill", "rm", "restart", "down"):
            names = [a for a in plain[1:] if _PLAIN.fullmatch(a)]
            self.add("stop", {"s": "コンテナ {0}", "a": [" ".join(names)[:60]]} if names else {"s": "Docker のコンテナ"})
        elif action in ("rmi", "prune") or "prune" in plain[:2] or plain[:2] == ["volume", "rm"]:
            self.add("delete", {"s": "Docker のデータ（{0}）", "a": [_label("docker", plain)]})
        elif action == "pull":
            self.add("network", {"s": "Docker のイメージを取得"})
        elif action in ("run", "create", "start", "compose", "up"):
            name = next((b if a == "--name" else a[7:] for a, b in zip(args, [*args[1:], ""]) if a == "--name" or a.startswith("--name=")), "")
            self.add("run", {"s": "コンテナを起動（{0}）", "a": [name]} if name else {"s": "コンテナを起動"})
        elif action in ("build", "buildx"):
            self.add("run", {"s": "Docker のイメージを扱う（{0}）", "a": [action]})
        elif action in ("exec", "cp"):
            self.add("run", {"s": "コンテナの中のファイルや処理を操作"})
        else:
            self.add("run", {"t": _label("docker", plain)})

    # ---- programs ----
    def interpreter(self, program: str, args: list[str], bodies: list, depth: int) -> None:
        language = "python" if program.startswith("python") else "bash" if program in words_of._SHELLS else \
            "node" if program in ("bun", "deno") else program
        for i, arg in enumerate(args):
            if language == "bash" and re.fullmatch(r"-[a-z]*c|-command", arg, re.I) and i + 1 < len(args):
                return self.shell(args[i + 1], depth + 1)
            if language != "bash" and arg in ("-c", "-e", "-p", "--eval", "-pe", "-ne") and i + 1 < len(args):
                return self.inline(language, args[i + 1], depth)
            if arg == "-m" and language == "python" and i + 1 < len(args):
                module, rest = args[i + 1], [a for a in args[i + 2:] if not a.startswith("-")]
                if module == "pip":
                    return self.package("pip", rest, rest, [], depth)
                if module in ("unittest", "pytest"):
                    for name in rest or [module]:
                        self.add("test", {"s": "テスト（どれかは実行するまで分かりません）"} if self.unclear(name) else {"t": name[:80]})
                    return
                if module in ("py_compile", "json.tool", "compileall", "pyflakes"):
                    return self.read()
                return self.add("run", {"t": f"python -m {module}"[:80]})
            if arg == "--check" or arg == "-n" and language == "bash" or arg in ("--version", "-V"):
                return self.read()
            if not arg.startswith("-"):
                return self.script_file(arg, args[i + 1:], depth)
            if arg == "-":
                break
        if bodies:
            if language == "bash":
                return self.shell(bodies[0][0], depth + 1)
            return self.inline(language, bodies[0][0], depth)
        if "network" in self.found:   # curl ... | bash
            self.add("run", {"s": "ネットから取った内容をそのまま実行することがあります"}, strong=True)
            return
        self.add("run", {"s": "読み取れない部分があります"})

    def inline(self, language: str, code: str, depth: int) -> None:
        self.add("run", {"s": "この操作のために書いた {0} のプログラム", "a": [_LANGS.get(language, language)]})
        self.code(code, depth)

    def script_file(self, word: str, args: list[str], depth: int) -> None:
        path = self.path(word)
        if self.unclear(path):
            test = re.search(r"(?:^|/)tests?/|\.(?:browser|test|spec)\.", path)
            self.add("test" if test else "run", {"s": "テスト（どれかは実行するまで分かりません）" if test else "プログラム（どれかは実行するまで分かりません）"})
            return
        plain = [a for a in args if not a.startswith("-")]
        if os.path.basename(path) == "tasks.py" and os.path.realpath(path) == str(Path(__file__).resolve().with_name("tasks.py")):
            action = " ".join(a for a in plain[:2] if re.fullmatch(r"[a-z][a-z-]{0,30}|[A-Z][A-Z0-9]{0,15}-\d{1,6}", a))
            if plain[:1] == ["worklog"]:
                self.add("write", {"s": "DayShirube の作業ログ（{0}）", "a": [plain[1] if action.count(" ") else "?"]})
            elif plain[:1] == ["achieve"]:
                self.add("write", {"s": "DayShirube の作業ログ（{0}）", "a": ["achieve"]})
            else:
                self.add("run", {"s": "DayShirube の操作（{0}）", "a": [action or "tasks.py"]})
            return
        text = self.files.get(path)
        if text is None:
            text = _text(path)
        item = self.place(word)
        if self.temporary(path):   # written for this job: its text says more than its name
            item = {"s": "この作業のために書いたプログラム（{0}）", "a": [os.path.basename(path)[:60]]}
            if text and path not in self.scanned:
                self.scanned.add(path)
                self.shell(text, depth + 1) if path.endswith(".sh") else self.code(text, depth)
        elif about := _about(text or ""):
            item = {**item, "d": about}
        self.add("test" if _TEST.search(path) else "run", item)

    def code(self, code: str, depth: int) -> None:
        """What a program written for this command visibly does. Patterns only: a miss is possible."""
        names = dict(re.findall(r"\b(\w+)\s*=\s*['\"]([^'\"\n]{1,300})['\"]", code))

        def targets(pattern):
            for m in re.finditer(pattern, code):
                literal, name = m["q"], m["n"]
                yield literal if literal is not None else names.get(name, "$")
        arg = r"\(\s*(?:[rfb]?['\"](?P<q>[^'\"\n]*)['\"]|(?P<n>[\w.]*))"
        for target in targets(r"(?:\bos\.(?:remove|unlink|rmdir|removedirs)|\brmtree|\b(?:unlink|rm|rmdir)Sync|\bfs(?:\.promises)?\.(?:rm|unlink|rmdir))" + arg):
            self.delete(target)
        for target in targets(r"\bPath" + arg + r"\s*\)\.(?:unlink|rmdir)\("):
            self.delete(target)
        writes = [*targets(r"\bopen" + arg + r"\s*,\s*(?:mode\s*=\s*)?['\"][wax]"),
                  *targets(r"\b(?:Path|P)" + arg + r"\s*\)\.write_(?:text|bytes)\("),
                  *targets(r"\b(?:writeFile|appendFile|copyFile)(?:Sync)?" + arg)]
        if not writes and re.search(r"\.write_(?:text|bytes)\(|\bshutil\.(?:copy|move)", code):
            writes = ["$"]
        known = [w for w in writes if not self.unclear(self.path(w))]
        for target in known:
            self.write(target)
        if len(known) < len(writes):   # the place is worked out by the program: name the files it mentions
            named = [n for n in dict.fromkeys(re.findall(r"['\"]([\w./~-]+\.[A-Za-z]{1,5})['\"]", code))
                     if not re.search(r"^\.|\.(?:com|org|net|dev|io|jp)$", n) and "/" in n or re.fullmatch(r"[\w-]+\.(?:py|js|cjs|css|md|json|html|ya?ml|tsx?|sh)", n)]
            for name in named[:MAX_ITEMS]:
                if "t" in (item := self.place(name.lstrip("/"))) and item not in self.found.get("write", []):
                    self.add("write", {"s": "{0}（プログラムに出てくる名前）", "a": [item["t"]]})
            if not named:
                self.write("$")
        for call in re.findall(r"\b(?:subprocess\.\w+|execFileSync|spawnSync|execFile|spawn)\(\s*(\[[^\]]*\]|['\"][^\n]*)", code):
            parts = [a or b for a, b in re.findall(r"'([^'\n]*)'|\"([^\"\n]*)\"", call)]
            if parts and call.startswith("[") or len(parts) > 1:
                self.program([p for p in parts if p] or ["true"], [], depth + 1)
            elif parts and depth < 3:
                try:
                    self.shell(parts[0], depth + 1)
                except ValueError:
                    self.add("run", {"s": "読み取れない部分があります"})
        if re.search(r"\brequests\.|\burlopen\(|\bhttpx\.|\bfetch\(|\burllib\.request|\bhttps?\.(?:request|get)\(", code):
            hosts = _hosts(code)
            outside = [h for h in hosts if not _LOCAL.fullmatch(h.split(":")[0])]
            sending = bool(re.search(r"\.(?:post|put|patch|delete)\(|method\s*[:=]\s*['\"](?i:post|put|patch|delete)|\bdata\s*=", code))
            self.reach(outside, sending=sending and bool(outside), unknown=not hosts)

    def result(self) -> list[dict]:
        unusual = self.found.pop("_env", None) is not None
        acting = [k for k in self.found if k != "read"]
        rows = []
        for kind in KINDS:
            if kind not in self.found or kind == "read" and (acting or unusual):
                continue
            items = self.found[kind]
            if kind == "read":
                items = [{"s": "ファイルや状態を見るだけで、変更はしません"}]
            elif kind in ("write", "delete", "move") and len(items) > 1:   # real places before throwaway ones
                items = [i for i in items if i != {"s": TEMP}] or items
                items = sorted(items, key=lambda i: i.get("s") == UNKNOWN_PLACE)
            shown = [_masked(item) for item in items[:MAX_ITEMS + 2 if kind in self.strong else MAX_ITEMS]]
            rows.append({"k": kind, "items": shown, **({"more": len(items) - len(shown)} if len(items) > len(shown) else {}),
                         **({"strong": True} if kind in self.strong else {})})
        if not rows:
            rows = [{"k": "run", "items": [{"s": "読み取れない部分があります"}]}]
        return sorted(rows, key=lambda r: not r.get("strong"))


def _closing(text: str, start: int) -> int:
    """Where the parenthesis at `start` closes, or -1. Quoted parentheses do not count."""
    depth, quote, i = 0, "", start
    while i < len(text):
        c = text[i]
        if c == "\\" and quote != "'":
            i += 2
            continue
        if quote:
            quote = "" if c == quote else quote
        elif c in "'\"":
            quote = c
        elif c in "()":
            depth += 1 if c == "(" else -1
            if not depth:
                return i
        i += 1
    return -1


def _skip_flags(words: list[str], with_value: tuple[str, ...]) -> list[str]:
    while words and words[0].startswith("-"):
        words = words[2:] if words[0] in with_value else words[1:]
    return words


def _hosts(text: str) -> list[str]:
    return list(dict.fromkeys(m[0] + m[1] for m in _HOST.findall(text) if re.fullmatch(r"[\w.\[\]-]{1,120}", m[0])))


def _label(program: str, plain: list[str]) -> str:
    return " ".join([program, *(a for a in plain[:2] if _PLAIN.fullmatch(a) and len(a) < 40)])[:80]


def _text(path: str) -> str | None:
    try:
        if Path(path).suffix in _SCRIPT and os.path.isfile(path) and os.path.getsize(path) < 400_000:
            return Path(path).read_text(encoding="utf-8", errors="replace")
    except OSError:
        pass
    return None


def _about(text: str) -> str:
    """The first line of the program's own description."""
    text = re.sub(r"\A(?:#!.*\n)?(?:#.*coding.*\n)?\s*(?:['\"]use strict['\"];?\s*)?", "", text)
    m = re.match(r"(?:'''|\"\"\"|/\*+)\s*(.+)|(?:#|//)+[ \t]*(\S.*)", text)
    line = (m[1] or m[2] or "") if m else ""
    line = re.sub(r"(?:'''|\"\"\"|\*/).*$", "", line).strip()
    if re.match(r"(?i)(?:usage\b|node |python3? |eslint|@ts-|type:|<)", line):
        return ""
    return words_of.hide_secrets(line)[:90]


def _masked(item: dict) -> dict:
    hide = words_of.hide_secrets
    return {**item, **({"t": hide(item["t"])} if "t" in item else {}),
            **({"a": [hide(str(a))[:90] for a in item["a"]]} if "a" in item else {})}


def facts(command: str, cwd: str = "") -> list[dict]:
    """What the command does, most important first. A command that cannot be read says so."""
    reader = _Reader(cwd)
    try:
        reader.shell(command)
    except (ValueError, RecursionError):
        reader.add("run", {"s": "読み取れない部分があります"})
    return reader.result()
