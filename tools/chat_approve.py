"""AI の許可の問い合わせを、PC・スマホで共用する承認カードにする。"""
from __future__ import annotations

from dataclasses import dataclass, field
import hashlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import re
import secrets
import threading
import time
from urllib.parse import urlsplit

import chat_approve_stdio
import chat_screen
import code_tests
import command_facts
import command_words
import key_files
import look_only
import look_powershell
from secrets_vault import find_raw

SERVER_NAME = "dayshirube_approval"
TOOL_NAME = "ask"
# Claude Code asks over its own input and output (chat_approve_stdio.py); this server is for DayShirube AI (ask_via_env).
# The screen tool is an MCP server of its own, and is missing where a company policy refuses unlisted servers.
SCREEN_SERVER = "dayshirube_screen"
SCREEN_TOOL = f"mcp__{SCREEN_SERVER}__{chat_screen.TOOL}"
SCREEN_TOKEN_ENV = "DAYSHIRUBE_SCREEN_TOKEN"
TOKEN_ENV = "DAYSHIRUBE_APPROVAL_TOKEN"
URL_ENV = "DAYSHIRUBE_APPROVAL_URL"
OUTSIDE_TOKEN_ENV = "DAYSHIRUBE_OUTSIDE_TOKEN"
OUTSIDE_URL_ENV = "DAYSHIRUBE_OUTSIDE_URL"
WAIT_SECONDS = 30 * 60
# One screen call can wait for the card, then for the person to come to the chat, then for the screen.
SCREEN_CALL_SECONDS = WAIT_SECONDS + chat_screen.HOLD_SECONDS + chat_screen.WAIT_SECONDS + 30
KEEPALIVE_SECONDS = 15   # An HTTP client may drop a tool call that stays silent for minutes
DENY_MESSAGE = "本人が画面で拒否しました。この操作はせず、別の方法を考えるか、文章で確認してください。"
TIMEOUT_MESSAGE = "承認の待ち時間を過ぎました。この操作はせず、別の方法を考えるか、文章で確認してください。"
CLOSED_MESSAGE = "承認の問い合わせは終了しました。この操作は実行しないでください。"

_sessions: dict[str, Approvals] = {}
_codex_screens: dict[str, Approvals] = {}
_outside: dict[str, object] = {}   # token -> chat_outside.Guard
_tests: dict[str, object] = {}     # token -> code_tests.Desk
_server_lock = threading.Lock()
_server: ThreadingHTTPServer | None = None
_remembered: dict[str, str] = {}
_remembered_lock = threading.Lock()


def forget_approvals() -> None:
    with _remembered_lock:
        _remembered.clear()


def _listen() -> int:
    """Start the local server once. Call with _server_lock held."""
    global _server
    if _server is None:
        _server = ThreadingHTTPServer(("127.0.0.1", 0), _McpHandler)
        threading.Thread(target=_server.serve_forever, daemon=True).start()
    return _server.server_port


def codex_screen_options() -> tuple[list[str], dict[str, str]]:
    """Configure this process only. A prewarmed process has no access until its job is bound."""
    with _server_lock:
        port = _listen()
    config = (f'mcp_servers.{SCREEN_SERVER}={{url="http://127.0.0.1:{port}/screen",'
              f'bearer_token_env_var="{SCREEN_TOKEN_ENV}",tool_timeout_sec={SCREEN_CALL_SECONDS}}}')
    return ["-c", config], {SCREEN_TOKEN_ENV: secrets.token_urlsafe(32)}


def watch_outside(guard) -> tuple[str, dict[str, str]]:
    """Let chat_outside_hook.py reach this guard. Returns (token for unwatch_outside, environment)."""
    token = secrets.token_urlsafe(32)
    with _server_lock:
        port = _listen()
        _outside[token] = guard
    return token, {OUTSIDE_URL_ENV: f"http://127.0.0.1:{port}/outside", OUTSIDE_TOKEN_ENV: token}


def unwatch_outside(token: str | None) -> None:
    with _server_lock:
        _outside.pop(token, None)


def watch_tests(desk) -> tuple[str, dict[str, str]]:
    """Let DayShirube AI ask this desk to run tests. Returns (token for unwatch_tests, environment)."""
    token = secrets.token_urlsafe(32)
    with _server_lock:
        port = _listen()
        _tests[token] = desk
    return token, {code_tests.URL_ENV: f"http://127.0.0.1:{port}/tests", code_tests.TOKEN_ENV: token}


def unwatch_tests(token: str | None) -> None:
    with _server_lock:
        desk = _tests.pop(token, None)
    if desk:
        desk.close()


def user_line(content, uid: str | None = None) -> str:
    """One message as a stream-json line. The CLI repeats `uid` when it starts on the message."""
    return json.dumps({"type": "user", **({"uuid": uid} if uid else {}), "message": {"role": "user", "content": content}}, ensure_ascii=False) + "\n"


def _mask(text: str) -> str:
    for hit in reversed(find_raw(text)):
        text = text[:hit["start"]] + "•••" + text[hit["end"]:]
    return " ".join(text.split())[:160]


_SUBCOMMAND = re.compile(r"[a-z][a-z-]{0,30}")
_TASK_ID = re.compile(r"[A-Z][A-Z0-9]{0,15}-\d{1,6}")


def _tasks_command(command: str) -> str | None:
    """DayShirube のコマンドなら「tasks.py サブコマンド タスクID」。メモなどの自由記述の引数は出さない。"""
    import shlex
    try:
        words = shlex.split(command)
    except ValueError:
        words = command.split()
    for i, w in enumerate(words):
        if w == "tasks.py" or w.endswith("/tasks.py"):
            shown = ["tasks.py"]
            rest = words[i + 1:]
            if rest and _SUBCOMMAND.fullmatch(rest[0]):
                shown.append(rest[0])
                if len(rest) > 1 and _TASK_ID.fullmatch(rest[1]):
                    shown.append(rest[1])
            return " ".join(shown) + (" …" if len(rest) > len(shown) - 1 else "")
    return None


def _program(command: str) -> str:
    command = command.strip()
    if tasks := _tasks_command(command):
        return tasks
    parts = command.split(maxsplit=1)
    if parts and re.fullmatch(r"[\w./:\\-]+", parts[0]):
        return parts[0] + (" …" if len(parts) > 1 else "")
    return "…" if command else ""


NETWORK_TOOL = "SandboxNetworkAccess"   # Claude Code's question when a sandboxed command wants a new host


def _preview(name: str, inp: dict) -> str:
    # シェルの引数や任意の説明文には、書式で検出できない秘密も入り得る。
    if name in ("Bash", "PowerShell"):
        commands = inp.get("commands") or [str(inp.get("command") or "")]
        preview = "、".join(dict.fromkeys(_program(command) for command in commands))
        if cwd := inp.get("cwd"):
            preview = f"{preview} （{cwd}）"
        return _mask(preview)
    if name == "WebFetch":
        try:
            url = urlsplit(str(inp.get("url") or ""))
            if url.scheme in ("http", "https") and url.hostname and not url.username and not url.password:
                return _mask(url.hostname)
        except ValueError:
            pass
        return ""
    if name == NETWORK_TOOL:
        host = str(inp.get("host") or "")
        return host if re.fullmatch(r"[\w.:*\[\]-]{1,255}", host) else ""
    return _mask(str(inp.get("file_path") or inp.get("notebook_path") or inp.get("path") or ""))


_PATH_ARGS = r"(?:[ \t]+(?:[\w./][\w./-]*))+"  # シェルの展開、リダイレクト、オプションを含まない引数
_LITERAL_WORD = r"""(?:[\w./,:@%+=-]+|'[^'\r\n]*'|"[^"\x60$\\!\r\n]*")"""
_LITERAL_ASSIGNMENTS = r"(?:[A-Za-z_][A-Za-z0-9_]*=" + _LITERAL_WORD + r"?[ \t]+)*"
_ENV_PREFIX = re.compile(
    r"(?:/usr/bin/)?env[ \t]+" + _LITERAL_ASSIGNMENTS + r"(?=(?:pwd|ls|cat|git)(?:[ \t]|$))",
    re.ASCII,
)
_SHELL_WRAPPER = re.compile(
    r"""/bin/(?:bash|zsh|sh)[ \t]+-l?c[ \t]+(?:'([^']*)'|"([^"\x60$\\!]*)")"""
)
_PACK_OPERATION = re.compile(
    r"(?:(?:/usr/bin/)?env[ \t]+)?" + _LITERAL_ASSIGNMENTS
    + r"(?:[\w./-]*/)?python3?[ \t]+"
    + r"""(?:(?:[\w./-]*/)?tasks\.py|'(?:[^'\r\n]*/)?tasks\.py'|"(?:[^"\x60$\\!\r\n]*/)?tasks\.py")"""
    + r"[ \t]+pack(?:[ \t]+(?P<action>[a-z-]+)(?P<arguments>(?:[ \t]+" + _LITERAL_WORD + r")*))?",
    re.ASCII,
)
_PACK_SUMMARIES = {
    "show": "パックの情報を確認します。",
    "check": "パックの設定とアイコンを点検します。",
    "add": "パックをワークスペースに取り込みます。",
    "new": "新しいパックのひな形を作ります。",
    "on": "指定したパックや拡張を有効にします。",
    "off": "指定したパックや拡張を無効にします。",
    "pause": "パックを一時停止します。",
    "resume": "パックを再開します。",
    "export": "パックを ZIP ファイルに書き出します。",
    "uninstall": "パックをマイパックから外します。",
    "remove": "取り込んだパックを削除します。",
}
_BASH_SUMMARIES = (
    (r"pwd", "今作業しているフォルダを確認しようとしています。"),
    (r"ls(?:[ \t]+-[alh]{1,3})?(?:" + _PATH_ARGS + r")?", "フォルダの中にあるファイルやフォルダを一覧で確認しようとしています。"),
    (r"cat" + _PATH_ARGS, "ファイルの中身を読み取ろうとしています。"),
    (r"git[ \t]+status(?:[ \t]+(?:--short|-sb))?", "Git で変更されたファイルや未登録のファイルを確認しようとしています。"),
    (r"git[ \t]+diff(?:[ \t]+--(?:stat|cached|name-only))?", "Git に記録した内容との差分を確認しようとしています。"),
    (r"umask(?:[ \t]+-S)?", "新しいファイルを作るときのアクセス権の設定を確認しようとしています。"),
    (r"umask[ \t]+[0-7]{3,4}", "新しいファイルを作るときのアクセス権を設定しようとしています。"),
)


def _shell_summary(name: str, inp: dict) -> str | None:
    # Match the full command. Skip only literal env assignments before an external command.
    if name != "Bash" or not isinstance(command := inp.get("command"), str):
        return None
    command = command.strip()
    if wrapper := _SHELL_WRAPPER.fullmatch(command):
        command = (wrapper[1] or wrapper[2] or "").strip()
    if pack := _PACK_OPERATION.fullmatch(command):
        if not pack["action"]:
            return "パックの一覧を表示します。"
        if pack["arguments"]:
            return _PACK_SUMMARIES.get(pack["action"])
    env_prefix = _ENV_PREFIX.match(command)
    operation = command[env_prefix.end():] if env_prefix else command
    for pattern, summary in _BASH_SUMMARIES:
        if re.fullmatch(pattern, operation, re.ASCII):
            return summary
    if re.match(r"umask[ \t]+[0-7]{3,4}[ \t]*&&[ \t]*\S", command):
        return "新しいファイルを作るときのアクセス権を設定してから、次のコマンドを実行します。"
    return None


def shell_words(name: str, inp: dict) -> dict:
    """Plain-language fields for a shell operation: summary / effects / note (the AI's explanation)."""
    if name == NETWORK_TOOL:
        return {"summary": command_words.NEW_HOST}
    if name == "Web" and inp.get("web_op") in chat_screen.web.OPS:
        return {"summary": chat_screen.web.SUMMARIES[inp["web_op"]]}
    if name == chat_screen.CONSENT_NAME:
        return {"summary": chat_screen.CONSENT_SUMMARY}
    if name == code_tests.CARD:
        return {"summary": code_tests.CARD_SUMMARY}
    if name not in ("Bash", "PowerShell"):
        return {}
    summary = _shell_summary(name, inp)
    commands = inp.get("commands")
    effects = command_words.effects(str(inp.get("command") or "") or "\n".join(commands or []))
    if summary:
        effects = [e for e in effects if e != command_words.RUN]
    if inp.get("dangerouslyDisableSandbox") is True:
        effects = [command_words.UNSANDBOXED, *(effects or ([] if summary else [command_words.RUN]))]
    words = {"summary": summary, "effects": effects, "note": command_words.note(inp)}
    return {key: value for key, value in words.items() if value}


def operation_facts(name: str, inp: dict, cwd: str = "") -> dict:
    """{"facts": what the operation touches} for the card (command_facts.py), and whether it leaves the sandbox."""
    if name == "Edit" and isinstance(inp.get("file_operations"), dict):
        rows = []
        for action in ("delete", "move", "write"):
            paths = inp["file_operations"].get(action)
            if isinstance(paths, list) and paths:
                rows.append({"k": action, "items": [{"t": _mask(str(path))} for path in paths[:8]],
                             "more": max(0, len(paths) - 8), "strong": action == "delete"})
        if rows:
            return {"facts": rows}
    if name in ("Edit", "Write", "NotebookEdit", "Read", "ファイルの書き込み", "ファイルの書き換え"):
        path = _preview(name, inp)
        return {"facts": [{"k": "read" if name == "Read" else "write", "items": [{"t": path}]}]} if path else {}
    if name != "Bash":   # PowerShell quotes differently, so its words stay with command_words
        return {}
    commands = [str(inp.get("command") or "")] if inp.get("command") else [str(c) for c in inp.get("commands") or []]
    try:
        found = command_facts.facts("\n".join(commands), str(inp.get("cwd") or cwd or ""))
    except Exception:   # the card has to come up whatever the command looks like
        return {}
    return {"facts": found, **({"unsandboxed": True} if inp.get("dangerouslyDisableSandbox") is True else {})}


def only_looks(name: str, inp: dict, cwd: str) -> bool:
    """True for a command that can run without a card because it only looks (look_only.py, look_powershell.py)."""
    usual = {"command", "description", "timeout", "run_in_background", "dangerouslyDisableSandbox"}
    judge = {"Bash": look_only.allowed, "PowerShell": look_powershell.allowed}.get(name)
    try:
        return bool(judge) and not set(inp) - usual and judge(inp.get("command"), cwd) and not key_files.touched(name, inp, cwd)
    except Exception:   # any surprise means asking
        return False


class Folder:
    """Knows the folder that a bot's commands run in. A bot has no chat_outside.Guard, but the same hook reports to this."""

    def __init__(self, cwd):
        self.cwd = str(cwd)

    def hook(self, event: dict) -> dict:
        self.cwd = str(event.get("cwd") or self.cwd)
        return {}


def tool_say(name: str, inp: dict, *, fallback: str | None = None) -> dict:
    """{"say": sentence} for an activity row, when there is one better than the raw command.
    "cmd" is added when the row's short text would cut the command or show a secret."""
    if name == SCREEN_TOOL:
        return {"say": chat_screen.say(inp)}
    if name not in ("Bash", "PowerShell"):
        return {}
    say = command_words.note(inp) or _shell_summary(name, inp) or fallback
    if not say:
        return {}
    command = str(inp.get("command") or "")
    shown = command_words.shown(command)
    return {"say": say, **({"cmd": shown} if len(command) > 120 or shown != command.strip() else {})}


@dataclass
class Pending:
    deadline: float
    ready: threading.Event = field(default_factory=threading.Event)
    response: dict | None = None
    fingerprint: str | None = None
    command: str = ""
    cwd: str = ""
    outside: list = field(default_factory=list)   # destinations and key files "allow in this conversation" would cover


class Approvals:
    """1つの会話の問い合わせ。画面の再接続にはチャットジョブのイベントを再送する。"""

    def __init__(self, emit, *, remember_scope: tuple[str, ...] | None = None):
        self.emit = emit
        self.history = None
        self.agent_label = ""
        self.remember_scope = remember_scope
        self.outside = None   # chat_outside.Guard of a conversation that may read outside text
        self.look_from = None   # Claude: has the folder commands run in (.cwd). Those that only look then need no card
        self.on_request = None   # 問い合わせが来たとき（OS の通知を出す。16_chat.py が付ける）
        self.token = secrets.token_urlsafe(32)
        self.screen_token = None
        self.pending: dict[str, Pending] = {}
        self.lock = threading.Lock()
        self.closed = False

    def _listen(self) -> int:
        with _server_lock:
            port = _listen()
            _sessions[self.token] = self
            return port

    def bind_codex_screen(self, token: str) -> None:
        with _server_lock:
            self.screen_token = token
            _codex_screens[token] = self

    def agent_env(self) -> dict[str, str]:
        """DayShirube AI（tools/bridge_ai_agent.py）が同じ問い合わせ口を使うための環境変数（ask_via_env で呼ぶ）。"""
        return {URL_ENV: f"http://127.0.0.1:{self._listen()}/mcp", TOKEN_ENV: self.token}

    def launch_options(self) -> tuple[list[str], dict[str, str]]:
        """For Claude Code. The caller passes the output lines to chat_approve_stdio.Prompts, which answers the questions."""
        port = self._listen()
        server = lambda path: {
            "type": "http", "url": f"http://127.0.0.1:{port}{path}",
            "headers": {"Authorization": "Bearer ${" + TOKEN_ENV + "}"},
            "timeout": SCREEN_CALL_SECONDS * 1000,   # Claude Code gives up after 60 seconds by default, before the card expires
        }
        config = {"mcpServers": {SCREEN_SERVER: server("/screen")}}
        return [*chat_approve_stdio.ARGS, "--mcp-config", json.dumps(config)], {
                    TOKEN_ENV: self.token,
                    # Claude Code also aborts a tool call that reports nothing for a while, whatever its own timeout is
                    "CLAUDE_CODE_MCP_TOOL_IDLE_TIMEOUT": str(SCREEN_CALL_SECONDS * 1000)}

    def request(self, name: str, inp: dict, *, identity: tuple | None = None, look: tuple | None = None,
                rid: str | None = None) -> dict:
        """look: (tool, input, folder) that says whether this only looks, where `inp` is not in Claude's form."""
        if name == SCREEN_TOOL:   # chat_screen.call asks for consent itself, including each website action
            return {"behavior": "allow", "updatedInput": inp}
        rid = rid or secrets.token_urlsafe(12)
        request = Pending(time.monotonic() + WAIT_SECONDS)
        if name in ("Bash", "PowerShell") and isinstance(inp.get("command"), str):
            request.command = inp["command"]
            request.cwd = str(inp.get("cwd") or "")
        if self.remember_scope is not None and identity is not None:
            payload = json.dumps([self.remember_scope, identity], sort_keys=True, separators=(",", ":"))
            request.fingerprint = hashlib.sha256(payload.encode()).hexdigest()
        read, sends = self.outside.card(name, inp) if self.outside else ([], [])
        files, grants = self.outside.key_card(name, inp) if self.outside else ([], [])
        # One button covers the whole call, so every part of it has to be rememberable.
        request.outside = [] if read and not sends or files and not grants else [*sends, *grants]
        def track(state, prior="", via=""):
            if self.history:
                effects = shell_words(name, inp).get("effects", [])
                labels = [k for k, v in command_words.SENTENCES.items() if v in effects]
                if sends and request.outside and "send" not in labels:
                    labels.append("send")
                category = name if name in ("Bash", "PowerShell", "Edit", "Write", "Read", "WebFetch") else "tool"
                self.history(rid, state, target=category, effects=labels, prior=prior, via=via)

        if look is None and self.look_from is not None:
            look = name, inp, self.look_from.cwd
        looks = look is not None and not files and only_looks(*look)
        with self.lock:
            if self.closed:
                return {"behavior": "deny", "message": CLOSED_MESSAGE}
            if looks:
                track("allowed", via="look")
                return {"behavior": "allow", "updatedInput": inp}
            if request.fingerprint is not None:
                with _remembered_lock:
                    if request.fingerprint in _remembered:
                        track("reused", _remembered[request.fingerprint])
                        return {"behavior": "allow", "updatedInput": inp}
            self.pending[rid] = request
            event = {"k": "approve", "id": rid, "name": _mask(name), "text": _preview(name, inp)}
            if self.agent_label:
                event["agent_label"] = _mask(self.agent_label)
            if name in ("Web", chat_screen.CONSENT_NAME, "Network", "Edit", "Write", "Read", "NotebookEdit", NETWORK_TOOL):
                if note := command_words.note(inp):
                    event["note"] = note
            if name == "Web" and inp.get("web_op") in chat_screen.web.OPS and isinstance(inp.get("web"), dict):
                event["web"] = {k: _mask(v) for k, v in inp["web"].items()
                                if k in ("op", "url", "target", "value") and isinstance(v, str)}
            event.update(shell_words(name, inp))
            event.update(operation_facts(name, inp, getattr(self.outside, "cwd", "")))
            if request.command:
                event["has_command"] = True
            if request.fingerprint is not None:
                event["can_remember"] = True
            if files:
                event["key_files"] = files
            if read:
                event["outside"] = read
                if request.outside:
                    event["text"] = _mask("、".join(sends))
            if request.outside:
                event["can_remember"] = "conversation"
            track("pending")
            self.emit(event)
        if self.on_request:
            try:
                self.on_request()
            except Exception:
                pass
        request.ready.wait(max(0, request.deadline - time.monotonic()))
        with self.lock:
            if request.response is None:
                self._finish(rid, False, expired=True)
            response = request.response
        if response["behavior"] == "allow":
            return {**response, "updatedInput": inp}
        return response

    def _finish(self, rid: str, allow: bool | None, *, expired: bool = False, remember: bool = False, via: str = "") -> None:
        request = self.pending.pop(rid)
        if allow:
            request.response = {"behavior": "allow"}
        else:
            message = TIMEOUT_MESSAGE if expired else DENY_MESSAGE if allow is False else CLOSED_MESSAGE
            request.response = {"behavior": "deny", "message": message}
        if self.history:
            state = "expired" if expired else "allowed" if allow else "denied" if allow is False else "closed"
            scope = ("thread" if request.outside else "session") if remember else "once"
            self.history(rid, state, via=via, scope=scope if allow else "")
        self.emit({"k": "approved", "id": rid, "allow": allow, **({"expired": True} if expired else {}),
                   **({"remembered": True} if remember else {})})
        request.ready.set()

    def answer(self, rid: str, allow: bool, *, remember: bool = False, via: str = "") -> None:
        with self.lock:
            request = self.pending.get(rid)
            if request is None:
                raise ValueError("この問い合わせはもう答えられません")
            if time.monotonic() >= request.deadline:
                self._finish(rid, False, expired=True)
                raise ValueError("承認の待ち時間を過ぎました")
            if remember:
                if not allow or not (request.outside or request.fingerprint):
                    raise ValueError("この許可は記憶できません")
                if request.outside:
                    self.outside.allow(request.outside)
                else:
                    with _remembered_lock:
                        _remembered[request.fingerprint] = rid
            self._finish(rid, allow, remember=remember, via=via)

    def cancel(self, rid: str) -> None:
        """The AI withdrew the question, for example because the turn was interrupted."""
        with self.lock:
            if rid in self.pending:
                self._finish(rid, None)

    def command_details(self, rid: str) -> dict:
        with self.lock:
            request = self.pending.get(rid)
            if not request or not request.command or time.monotonic() >= request.deadline:
                raise ValueError("表示できるコマンドはありません")
            return {"command": request.command, "cwd": request.cwd}

    def latest_waiting(self) -> str | None:
        """ベルに出す、その会話の最新の許可待ち。"""
        with self.lock:
            now = time.monotonic()
            return next((rid for rid in reversed(self.pending) if self.pending[rid].deadline > now), None)

    def is_waiting(self, rid: str) -> bool:
        with self.lock:
            request = self.pending.get(rid)
            return bool(request) and request.deadline > time.monotonic()

    def close(self) -> None:
        with _server_lock:
            _sessions.pop(self.token, None)
            _codex_screens.pop(self.screen_token, None)
        with self.lock:
            self.closed = True
            for rid in list(self.pending):
                self._finish(rid, None)


class _McpHandler(BaseHTTPRequestHandler):
    """Claude CLI（画面の操作）と DayShirube AI（承認）が呼ぶローカル専用の MCP ツール。トークンは会話ごとに発行する。"""

    def log_message(self, *_args):
        pass

    def do_GET(self):
        self.send_error(405)

    def do_POST(self):
        auth = self.headers.get("Authorization", "")
        with _server_lock:
            known = {"/mcp": _sessions, "/screen": _sessions, "/outside": _outside, "/tests": _tests}.get(self.path, {})
            approvals = known.get(auth.removeprefix("Bearer ")) if auth.startswith("Bearer ") else None
            if self.path == "/screen" and approvals is None and auth.startswith("Bearer "):
                approvals = _codex_screens.get(auth.removeprefix("Bearer "))
        if self.headers.get("Origin") or approvals is None:
            self.send_error(403)
            return
        try:
            size = int(self.headers.get("Content-Length", "0"))
            if not 0 < size <= 8 * 1024 * 1024:
                self.send_error(413)
                return
            self.connection.settimeout(10)
            msg = json.loads(self.rfile.read(size))
        except (OSError, ValueError):
            self.send_error(400)
            return
        if self.path in ("/outside", "/tests"):
            if not isinstance(msg, dict):
                self.send_error(400)
                return
            self._reply(approvals.hook(msg))
            return
        if not isinstance(msg, dict) or msg.get("jsonrpc") != "2.0":
            self.send_error(400)
            return
        if "id" not in msg:
            self.send_response(202)
            self.end_headers()
            return

        if msg.get("method") == "tools/call" and "text/event-stream" in self.headers.get("Accept", ""):
            self._stream(approvals, msg)
        else:
            self._reply(self._respond(approvals, msg))

    def _respond(self, approvals: Approvals, msg: dict) -> dict:
        response = {"jsonrpc": "2.0", "id": msg["id"]}
        try:
            response["result"] = self._call(approvals, msg, screen=self.path == "/screen")
        except ValueError as err:
            response["error"] = {"code": -32602, "message": str(err)}
        return response

    def _stream(self, approvals: Approvals, msg: dict) -> None:
        """Answer as an event stream, with a comment line now and then while the person has not answered yet."""
        done: list[dict] = []
        worker = threading.Thread(target=lambda: done.append(self._respond(approvals, msg)), daemon=True)
        worker.start()
        try:
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream")
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            while True:
                worker.join(KEEPALIVE_SECONDS)
                if not worker.is_alive():
                    break
                self.wfile.write(b": waiting\n\n")
                self.wfile.flush()
            if done:
                body = json.dumps(done[0], ensure_ascii=False)
                self.wfile.write(f"event: message\ndata: {body}\n\n".encode("utf-8"))
        except OSError:
            pass   # The CLI stopped and closed the connection

    def _reply(self, response: dict) -> None:
        body = json.dumps(response, ensure_ascii=False).encode("utf-8")
        try:
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
        except OSError:
            pass   # CLI が停止して接続を閉じた

    @staticmethod
    def _call(approvals: Approvals, msg: dict, screen: bool = False) -> dict:
        method, params = msg.get("method"), msg.get("params") or {}
        if not isinstance(params, dict):
            raise ValueError("Expected an object for params")
        if method == "initialize":
            return {"protocolVersion": params.get("protocolVersion", "2025-03-26"),
                    "capabilities": {"tools": {}}, "serverInfo": {"name": SCREEN_SERVER if screen else SERVER_NAME, "version": "1"}}
        if method == "ping":
            return {}
        if screen:
            if method == "tools/list":
                return {"tools": [{"name": chat_screen.TOOL, "description": chat_screen.DESCRIPTION, "inputSchema": chat_screen.SCHEMA}]}
            if method != "tools/call" or params.get("name") != chat_screen.TOOL:
                raise ValueError("Unknown MCP method or tool")
            text = chat_screen.call(approvals, params.get("arguments") or {})
            return {"content": [{"type": "text", "text": text}]}
        if method == "tools/list":
            return {"tools": [{
                "name": TOOL_NAME, "description": "Ask DayShirube to confirm the pending Claude tool call.",
                "inputSchema": {"type": "object", "properties": {
                    "tool_name": {"type": "string"}, "input": {"type": "object"},
                }, "required": ["tool_name", "input"]},
            }]}
        if method != "tools/call" or params.get("name") != TOOL_NAME:
            raise ValueError("Unknown MCP method or tool")
        args = params.get("arguments") or {}
        if not isinstance(args, dict) or not isinstance(args.get("tool_name"), str) or not isinstance(args.get("input"), dict):
            raise ValueError("Expected a tool name and input object")
        result = approvals.request(args["tool_name"], args["input"])
        return {"content": [{"type": "text", "text": json.dumps(result, ensure_ascii=False)}]}


def ask_via_env(name: str, inp: dict, env=None, *, probe: bool = False) -> dict | None:
    """子のプロセスから、チャットの承認カードで本人に聞く。問い合わせ口が無ければ None（聞けない）。
    返すのは {"behavior": "allow"} か {"behavior": "deny", "message": …}。"""
    import os
    import urllib.request
    env = os.environ if env is None else env
    url, token = env.get(URL_ENV), env.get(TOKEN_ENV)
    if not url or not token:
        return None
    if probe:   # 聞ける口があるかだけ
        return {"behavior": "allow"}
    body = {"jsonrpc": "2.0", "id": 1, "method": "tools/call",
            "params": {"name": TOOL_NAME, "arguments": {"tool_name": name, "input": inp}}}
    req = urllib.request.Request(url, data=json.dumps(body, ensure_ascii=False).encode(), method="POST",
                                 headers={"Content-Type": "application/json", "Authorization": f"Bearer {token}"})
    with urllib.request.urlopen(req, timeout=WAIT_SECONDS + 30) as r:
        result = json.load(r).get("result") or {}
    return json.loads(result["content"][0]["text"])
