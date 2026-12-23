"""Hide secrets in command output, files and search results before the AI of a chat sees them (docs/agents.md).

Claude Code: every command of the AI runs behind output_shell.sh, failed ones included. Where that cannot be used
(Windows, or the user has a wrapper of their own) a PostToolUse hook does it for commands that succeed. The same hook
does it for files and searches (Read, Grep), also for a key file the person allowed, and for connectors (MCP).
marks_over_values() keeps the mark from replacing a value in a file. Bots get the same setup from claude_bot().
Codex: its shells start with codex_shell/, which puts the same wrapper around the AI's commands and leaves the command that
is approved and shown as it is. Where the shell is neither zsh nor bash (Windows) a PostToolUse hook, trusted for this
launch only, does it when a command has finished. codex_key_hook.py is set up beside it (tools/codex_key_files.py). The user's settings and the trust of their hooks stay as they are.
"""
from __future__ import annotations

import json
import os
from pathlib import Path
import shlex
import subprocess
import sys
import tempfile
import threading
import time

import claude_sandbox
import env_values
from secret_patterns import HIDDEN, hide_output

HERE = Path(__file__).resolve().parent
SHELL = HERE / "output_shell.sh"
HOOK = HERE / "output_hook.py"
KEY_HOOK = HERE / "codex_key_hook.py"
PYTHON_ENV = "DAYSHIRUBE_OUTPUT_PYTHON"
SHELL_ENV = HERE / "codex_shell"
GUIDANCE = ("コマンドの出力・読んだファイル・検索結果・外部の接続の結果にある [REDACTED] は、DayShirube がパスワードやトークンらしい文字を伏せた印で、元の値ではない"
            "（元の場所には値が残っている）。.env の値は項目名に関係なくすべて伏せ、名前だけを見せる。この印をファイルや設定に書き戻さず、伏せた行を避けて編集する。"
            "値を別の方法で取り出そうとしない。値が必要なら本人に入力してもらう。")
MARK_REASON = ("This file holds values that were shown to you as [REDACTED]. Writing the mark would erase them, so DayShirube stopped "
               "this change. Use smaller edits that leave those lines alone; if a value itself must change, ask the user to do it.")


def _shell_ready() -> bool:
    if os.name == "nt" or " -" in str(SHELL):   # Claude Code reads " -" as the start of arguments
        return False
    if not os.access(SHELL, os.X_OK):   # some ways of unpacking the app lose the mode
        try:
            SHELL.chmod(0o755)
        except OSError:
            return False
    return True


def add_claude(settings: dict, env: dict, cwd) -> None:
    """Set up a Claude Code launch: `settings` goes to --settings and `env` to the process."""
    if _shell_ready() and not claude_sandbox.own_prefix(cwd, env):
        env[claude_sandbox.SHELL_PREFIX] = str(SHELL)
        env[PYTHON_ENV] = sys.executable
        tools = "Read|Grep"
    else:
        tools = "Read|Grep|Bash|PowerShell"
    after = settings.setdefault("hooks", {}).setdefault("PostToolUse", [])
    after += [{"matcher": m, "hooks": [_claude_hook("claude")]} for m in (tools, "mcp__.*", "ReadMcpResourceTool")]


def _claude_hook(kind: str) -> dict:
    return {"type": "command", "command": sys.executable, "args": ["-ISB", str(HOOK), kind], "timeout": 30}


def claude_bot(argv: list[str], env: dict, cwd, before: list[dict] | None = None) -> None:
    """The same for a Claude Code launch without the hooks of a chat; `argv` has an --append-system-prompt and no --settings.
    before: further PreToolUse entries."""
    settings: dict = {}
    add_claude(settings, env, cwd)
    settings["hooks"]["PreToolUse"] = [{"matcher": "Edit|Write", "hooks": [{**_claude_hook("edit"), "onFailure": "block"}]}, *(before or [])]
    argv[argv.index("--append-system-prompt") + 1] += "\n\n" + GUIDANCE
    argv += ["--settings", json.dumps(settings)]


def marks_over_values(name: str, inp: dict, cwd) -> bool:
    """True when an edit would put the mark into a file that holds hidden values: the AI saw only the mark there."""
    if name not in ("Edit", "Write"):
        return False
    new, old = str(inp.get("new_string" if name == "Edit" else "content") or ""), str(inp.get("old_string") or "")
    if new.count(HIDDEN) <= old.count(HIDDEN):
        return False
    try:
        path = Path(cwd) / str(inp.get("file_path") or "")
        text = path.read_text(encoding="utf-8", errors="surrogateescape")
    except OSError:
        return False   # a new file
    hidden = env_values.hide_file(text, env_values.is_script(path)) if env_values.is_env(path) else hide_output(text)
    return HIDDEN not in text and hidden != text   # a file about the mark itself may gain another one


def codex_env(env: dict) -> dict:
    """The environment of a Codex launch whose shells hide secrets in the output of the AI's commands."""
    if os.name == "nt":
        return env
    ours = {"ZDOTDIR": str(SHELL_ENV), "BASH_ENV": str(SHELL_ENV / "bash_env")}
    out = {**env, **ours, PYTHON_ENV: sys.executable, "DAYSHIRUBE_OUTPUT_SHELL": str(HERE / "output_shell.py")}
    for name, value in ours.items():   # the user's own value, which the shell gets back
        if env.get(name) != value:
            out.pop(f"DAYSHIRUBE_{name}", None)
            if env.get(name):
                out[f"DAYSHIRUBE_{name}"] = env[name]
    return out


def _codex_hooks() -> list[str]:
    def one(event, matcher, timeout, *script):
        argv = [sys.executable, "-ISB", *map(str, script)]
        command = subprocess.list2cmdline(argv) if os.name == "nt" else shlex.join(argv)
        return ["-c", f'hooks.{event}=[{{matcher="{matcher}",hooks=[{{type="command",command={json.dumps(command, ensure_ascii=False)},timeout={timeout}}}]}}]']
    # The second one waits for the person's answer on a card (codex_key_hook.WAIT is shorter than its timeout)
    return [*one("PostToolUse", "Bash|mcp__.*|read_mcp_resource", 30, HOOK, "codex"), *one("PreToolUse", "Bash", 1900, KEY_HOOK)]


def _ask_codex(exe: str, options: list[str]) -> list[dict]:
    """What Codex says about our hooks, asked in an empty home so that nothing of the user's is read or changed."""
    with tempfile.TemporaryDirectory(prefix="ds-codex-", ignore_cleanup_errors=True) as home:
        proc = subprocess.Popen([exe, "app-server", *options], cwd=home, env={**os.environ, "CODEX_HOME": home}, text=True,
                                encoding="utf-8", stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
        timer = threading.Timer(10, proc.kill)
        timer.start()
        try:
            for packet in ({"id": 1, "method": "initialize", "params": {"clientInfo": {"name": "DayShirube", "version": "1"},
                                                                        "capabilities": {"experimentalApi": True}}},
                           {"method": "initialized"}, {"id": 2, "method": "hooks/list", "params": {"cwds": [home]}}):
                proc.stdin.write(json.dumps(packet) + "\n")
                proc.stdin.flush()
            for line in proc.stdout:
                reply = json.loads(line)
                if reply.get("id") == 2:
                    hooks = [h for d in reply["result"]["data"] for h in d["hooks"]]
                    return hooks if len(hooks) == 2 else []
        finally:
            timer.cancel()
            proc.kill()
            proc.communicate()
    return []


_codex: dict[tuple, tuple[float, list[str]]] = {}
_codex_lock = threading.Lock()
RETRY = 600   # seconds before a Codex that could not be set up is asked again


def codex_options(exe: str) -> list[str]:
    """Codex options with our hooks, or [] when this Codex does not accept it (its chats then work as before)."""
    try:
        path = Path(exe).resolve(strict=True)
        key = (str(path), path.stat().st_mtime_ns)
    except OSError:
        return []
    with _codex_lock:
        until, options = _codex.get(key, (0.0, []))
        if until > time.monotonic():
            return list(options)
        options = _codex_hooks()
        try:
            # Codex runs a hook only when its hash is trusted. This adds ours for one launch, on top of the user's.
            hooks = _ask_codex(exe, options)
            if not hooks:
                raise ValueError("the hooks are not known")
            trust = ",".join(f'{json.dumps(h["key"])}={{trusted_hash={json.dumps(h["currentHash"])}}}' for h in hooks)
            options += ["-c", f"hooks.state={{{trust}}}"]
            if [h["trustStatus"] for h in _ask_codex(exe, options)] != ["trusted"] * 2:
                raise ValueError("the hooks are not trusted")
            _codex[key] = (float("inf"), options)
        except (OSError, ValueError, KeyError, TypeError) as ex:
            print(f"[output guard] Codex chats run without hiding secrets in command output: {type(ex).__name__}", file=sys.stderr)
            _codex[key] = (time.monotonic() + RETRY, [])
        return list(_codex[key][1])
