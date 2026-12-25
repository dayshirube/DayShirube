"""Codex App Server の1ターンを、Codex CLI と同じチャットイベントにする。"""
from __future__ import annotations

from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
import json
import os
from pathlib import Path
import re
import shlex
import signal
import subprocess
from threading import Timer

import chat_approve
import chat_screen
import codex_key_files
import output_guard
from codex_connection import sqlite_args


COMMAND_APPROVAL = "item/commandExecution/requestApproval"
FILE_APPROVAL = "item/fileChange/requestApproval"
MCP_ELICITATION = "mcpServer/elicitation/request"
OPENAI_KEY_SETUP = "openai_platform.open_codex_api_key_setup"
OPENAI_PLATFORM_CONNECTOR = "connector_2de447f3f15448ebab48783d7e4f5d81"
OPENAI_KEY_FORM_URI = "ui://openai-platform/codex-api-key-setup.html"
OPENAI_KEY_TARGETS = "openai_platform.list_openai_api_key_targets"
KEY_FORM_READ = 4
KEY_FORM_TARGETS = 5
ITEM_TYPES = {
    "agentMessage": "agent_message", "commandExecution": "command_execution",
    "fileChange": "file_change", "mcpToolCall": "mcp_tool_call", "webSearch": "web_search",
}


def argv(exe: str, workspace: Path, mode: str, *, state: Path | None = None, options=(), roots=()) -> list[str]:
    """roots: extra writable folders (registered work folders of the same project, as Claude gets with --add-dir)."""
    writable = list(dict.fromkeys([str(workspace), *map(str, roots)]))
    return [
        exe, "app-server", *sqlite_args(exe, state), *options,
        "-c", f"sandbox_workspace_write.writable_roots={json.dumps(writable)}",
        "-c", f"sandbox_workspace_write.network_access={json.dumps(mode == 'auto')}",
        *output_guard.codex_options(exe),
    ]


def launch(root, argv, cwd, env, stderr, sandbox, *, screen=False):
    import journal_owner
    if screen:
        options, screen_env = chat_approve.codex_screen_options()
        argv, env = [*argv, *options], {**env, **screen_env}
    asker = codex_key_files.Asker()   # answers nothing until the turn binds it
    try:
        token, key_env = chat_approve.watch_outside(asker)
    except OSError:   # no local port: the hook stays silent and ChatGuard stops the reply as before
        token, key_env = None, {}
    try:
        proc = journal_owner.launch(root, argv, cwd=cwd, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                    stderr=stderr, text=True, env={**env, **key_env}, start_new_session=True, codex=sandbox)
    except BaseException:
        chat_approve.unwatch_outside(token)
        raise
    proc.key_asker, proc.key_token = asker, token
    if screen:
        proc.screen_token = screen_env[chat_approve.SCREEN_TOKEN_ENV]
    return proc


def initialize(proc, guard):
    _send(proc, id=1, method="initialize", params={
        "clientInfo": {"name": "DayShirube", "version": "1"},
        **({"capabilities": {"experimentalApi": True}} if guard else {})})


def _send(proc, **packet) -> None:
    proc.stdin.write(json.dumps(packet) + "\n")
    proc.stdin.flush()


def _tool_request(method: str, params: dict, item: dict) -> tuple[str, dict]:
    if method == FILE_APPROVAL:
        paths, operations = [], {}
        for change in item.get("changes", []):
            kind = change.get("kind") or {}
            pair = list(filter(None, (change.get("path"), kind.get("move_path"))))
            paths.extend(pair)
            action = "delete" if kind.get("type") == "delete" else "move" if kind.get("move_path") else "write"
            if pair:
                operations.setdefault(action, []).append(" → ".join(pair))
        return "Edit", {"path": "、".join(paths) or params.get("grantRoot"),
                        "description": params.get("reason"), "file_operations": operations}
    if network := params.get("networkApprovalContext"):
        return "Network", {"path": network.get("host"), "description": params.get("reason")}
    # commandActions は、外側のシェルを除いたコマンドを返す。引数は承認カードに渡さない。
    actions = params.get("commandActions") or item.get("commandActions") or []
    command = params.get("command") or item.get("command") or ""
    return "Bash", {"command": command, "commands": [action["command"] for action in actions if action.get("command")],
                    "cwd": params.get("cwd") or item.get("cwd"), "description": params.get("reason")}


# Only where systems keep them: a program called zsh in a work folder could be anything.
_POSIX_SHELL = re.compile(r"(?:/usr|/usr/local|/opt/homebrew)?/bin/(?:zsh|bash|sh)")
_POWERSHELL = re.compile(r"[a-z]:\\(?:program files\\powershell\\\d+\\pwsh|windows\\system32\\windowspowershell\\v1\.0\\powershell)\.exe", re.I)
_UTF8_OUTPUT = "[Console]::OutputEncoding=[System.Text.Encoding]::UTF8;\n"   # Codex puts this before a PowerShell command


def _script(command: str) -> tuple[str, str] | None:
    """(tool, script) of "/bin/zsh -lc '<script>'". None unless the quoting leaves no doubt about the script."""
    # In double quotes shlex keeps a backslash that a shell drops.
    if "\0" in command or re.search(r"\\[$`\n]", command) and not re.fullmatch(r"[^\s'\"]+(?: -\w+)+ '[^']*'", command):
        return None
    try:
        words = shlex.split(command)
    except ValueError:
        return None
    if len(words) < 3:
        return None
    path, *options, script = words
    if _POSIX_SHELL.fullmatch(path) and options in (["-lc"], ["-c"]):
        return "Bash", script
    if _POWERSHELL.fullmatch(path) and [o.lower() for o in options] in (["-command"], ["-noprofile", "-command"]):
        return "PowerShell", script.removeprefix(_UTF8_OUTPUT)
    return None


def _look(method: str, params: dict) -> tuple | None:
    """What Approvals.request needs to pass a command that only looks: only a plain request to run one whole command."""
    usual = {"itemId", "threadId", "turnId", "startedAtMs", "reason", "command", "cwd", "commandActions", "availableDecisions",
             "proposedExecpolicyAmendment"}   # the last one is only a suggestion; "accept" does not take it up
    if (method != COMMAND_APPROVAL or params.get("kind") not in (None, "command")
            or params.get("environmentId") not in (None, "local")   # another computer
            or any(v is not None for k, v in params.items() if k not in usual | {"kind", "environmentId"})):
        return None
    found = _script(str(params.get("command") or ""))
    return (found[0], {"command": found[1]}, str(params.get("cwd") or "")) if found else None


def _screen_item(item: dict) -> bool:
    return (item.get("type") == "mcpToolCall" and item.get("server") == chat_approve.SCREEN_SERVER
            and item.get("tool") == chat_screen.TOOL)


def _screen_request(params: dict, items: dict) -> bool:
    meta = params.get("_meta")
    return (params.get("serverName") == chat_approve.SCREEN_SERVER and params.get("mode") == "form"
            and params.get("requestedSchema") == {"type": "object", "properties": {}}
            and isinstance(meta, dict) and meta.get("codex_approval_kind") == "mcp_tool_call"
            and meta.get("tool_name") == chat_screen.TOOL and isinstance(meta.get("tool_params"), dict)
            and any(_screen_item(item) and item.get("arguments") == meta["tool_params"] for item in items.values()))


def _openai_key_setup_item(item: dict) -> bool:
    return (item.get("type") == "mcpToolCall" and item.get("server") == "codex_apps"
            and item.get("tool") == OPENAI_KEY_SETUP)


def _openai_key_setup_approval(params: dict, items: dict) -> bool:
    meta = params.get("_meta")
    # The platform setup tool asks for approval with an empty form. A form
    # that asks for values must not be handled as a yes/no approval.
    return (
        params.get("serverName") == "codex_apps"
        and params.get("mode") == "form"
        and params.get("requestedSchema") == {"type": "object", "properties": {}}
        and isinstance(meta, dict)
        and meta.get("codex_approval_kind") == "mcp_tool_call"
        and meta.get("source") == "connector"
        and meta.get("connector_id") == OPENAI_PLATFORM_CONNECTOR
        and meta.get("tool_name") == OPENAI_KEY_SETUP
        and sum(_openai_key_setup_item(item) for item in items.values()) == 1
    )


def _key_form_output(item: dict) -> dict | None:
    context = item.get("appContext") or {}
    result = item.get("result") or {}
    output = result.get("structuredContent") or {}
    if (item.get("status") == "completed" and not result.get("isError")
            and context.get("connectorId") == OPENAI_PLATFORM_CONNECTOR
            and context.get("resourceUri") == OPENAI_KEY_FORM_URI
            and output.get("mode") == "codex_target_selection"):
        return {"mode": "codex_target_selection", "api_key_name": str(output.get("api_key_name") or "")[:200]}
    return None


def _key_form_html(result: dict, origin: str) -> str | None:
    contents = result.get("contents") or []
    if result.get("originCallId") != origin or len(contents) != 1:
        return None
    resource = contents[0]
    html = resource.get("text")
    if (resource.get("uri") == OPENAI_KEY_FORM_URI and resource.get("mimeType") == "text/html"
            and isinstance(html, str) and 0 < len(html) <= 1_000_000):
        return html
    return None


def _turn_result(turn: dict, usage: dict | None) -> dict:
    if turn["status"] == "completed":
        return {"type": "turn.completed", "usage": usage}
    return {"type": "turn.failed", "error": turn.get("error") or {"message": "Codex の処理を中断しました"}}


def _approval_identity(method: str, params: dict, item: dict, tool_input: dict, cwd: Path) -> tuple | None:
    # 要求ごとの識別子と自由記述を除き、操作の詳細を省略せずに照合する。
    details = {k: v for k, v in params.items()
               if k not in {"itemId", "threadId", "turnId", "approvalId", "startedAtMs", "reason"}}
    if method == COMMAND_APPROVAL:
        if (params.get("kind") not in (None, "command") or params.get("networkApprovalContext")
                or params.get("proposedNetworkPolicyAmendments")):
            return None
        subcommand = bool(params.get("approvalId"))
        if subcommand and not (params.get("command") and params.get("cwd")):
            return None
        command, location = tool_input.get("command"), tool_input.get("cwd")
        if not command or not location or not Path(location).is_absolute():
            return None
        return method, subcommand, details, command, str(Path(location).resolve())
    changes = item.get("changes") or []
    if params.get("grantRoot") or not changes or any(
        not c.get("path") or not isinstance(c.get("diff"), str) or not c["diff"] for c in changes
    ):
        return None
    paths = [str((cwd / path).resolve()) for c in changes
             for path in (c["path"], (c.get("kind") or {}).get("move_path")) if path]
    return method, details, changes, paths


def _legacy_item(item: dict) -> dict:
    kind = ITEM_TYPES.get(item.get("type"))
    if kind == "file_change":
        return {**item, "type": kind, "changes": [
            {"path": c["path"], "kind": c["kind"]["type"]} for c in item.get("changes", [])
        ]}
    return {**item, "type": kind, "exit_code": item.get("exitCode"), "aggregated_output": item.get("aggregatedOutput")}


def _close(proc) -> None:
    chat_approve.unwatch_outside(getattr(proc, "key_token", None))
    try:
        proc.stdin.close()
    except OSError:
        pass
    proc.stdout.close()
    try:
        proc.wait(timeout=3)
    except subprocess.TimeoutExpired:
        try:
            os.killpg(proc.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
        proc.wait()


def events(proc, approvals, *, cwd: Path, session: str | None, model: str | None, effort: str | None,
           message: str | Callable[[], str], images: list[Path], blocked=None, sandbox: str = "workspace-write",
           service_tier: str | None = None, show_key_form: bool = False, guard=None, connected=False,
           screen_approvals=None):
    """guard: journal_codex.Guard when Codex itself must keep the books read-only (owner mode)."""
    thread = {"cwd": str(cwd), "sandbox": sandbox, "approvalPolicy": "on-request" if approvals else "never",
              "approvalsReviewer": "user"}
    if guard:   # A saved conversation would otherwise bring back its old permissions.
        del thread["sandbox"]
        thread["permissions"] = guard.profile
    if model:
        thread["model"] = model
    if session:
        thread.update(threadId=session, excludeTurns=True)
    items = {}
    thread_id, turn_id, usage = None, None, None
    approved_key_item, key_form, pending, finished = None, None, None, None
    resource_timeout = None
    pool = prompt = None
    try:
        if connected:
            _send(proc, id=2, method="thread/start", params=thread)
        else:
            initialize(proc, guard)
        # Let initialization and thread creation progress during the brief.
        if callable(message):
            pool = ThreadPoolExecutor(max_workers=1, thread_name_prefix="voice-brief")
            prompt = pool.submit(message)
        for line in proc.stdout:
            packet = json.loads(line)
            method, rid = packet.get("method"), packet.get("id")
            if method is None:
                if pending is not None and rid == pending:
                    result = packet.get("result") or {}
                    pending = None
                    if rid == KEY_FORM_READ and (html := _key_form_html(result, approved_key_item)):
                        key_form["html"] = html
                        pending = KEY_FORM_TARGETS
                        _send(proc, id=pending, method="mcpServer/tool/call", params={
                            "threadId": thread_id, "server": "codex_apps", "tool": OPENAI_KEY_TARGETS, "arguments": {},
                        })
                    elif rid == KEY_FORM_TARGETS:
                        targets = (result.get("structuredContent") or {}).get("organizations")
                        if not result.get("isError") and isinstance(targets, list) and len(json.dumps(targets)) <= 256_000:
                            yield {"type": "openai.key_form", **key_form, "targets": targets}
                        else:
                            yield {"type": "openai.key_form"}
                    else:
                        yield {"type": "openai.key_form"}
                    if pending is None and finished is not None:
                        yield finished
                        return
                    if pending is None:
                        resource_timeout.cancel()
                    continue
                if error := packet.get("error"):
                    yield {"type": "turn.failed", "error": error}
                    return
                result = packet.get("result") or {}
                if rid == 1:
                    _send(proc, method="initialized")
                    _send(proc, id=2, method="thread/resume" if session else "thread/start", params=thread)
                elif rid == 2:
                    if guard and (result.get("activePermissionProfile") or {}).get("id") != guard.profile:
                        yield {"type": "turn.failed", "error": {"message": "会計帳簿を守る設定を Codex に適用できなかったため、開始しませんでした"}}
                        return
                    if prompt is not None:
                        try:
                            message = prompt.result(timeout=60)
                        except Exception:
                            yield {"type": "turn.failed", "error": {"message": "会話の準備に失敗しました"}}
                            return
                    inputs = [{"type": "text", "text": message, "text_elements": []}]
                    inputs.extend({"type": "localImage", "path": str(path)} for path in images)
                    thread_id = result["thread"]["id"]
                    yield {"type": "thread.started", "thread_id": thread_id}
                    params = {"threadId": thread_id, "input": inputs}
                    if effort:
                        params["effort"] = effort
                    if service_tier:
                        params["serviceTierForTurn"] = service_tier
                    _send(proc, id=3, method="turn/start", params=params)
                elif rid == 3:
                    turn_id = result["turn"]["id"]
                continue
            params = packet.get("params") or {}
            current = bool(thread_id and params.get("threadId") == thread_id
                           and params.get("turnId", turn_id) == turn_id)
            if current and method == "turn/started" and turn_id is None:
                turn_id = params["turn"]["id"]
            elif rid is not None:
                if method in (COMMAND_APPROVAL, FILE_APPROVAL):
                    decision = "decline"
                    available = params.get("availableDecisions")
                    if approvals and current and turn_id and params.get("turnId") == turn_id and (available is None or "accept" in available):
                        item = items.get(params["itemId"], {})
                        name, tool_input = _tool_request(method, params, item)
                        detail = tool_input.get("command") or tool_input.get("path")
                        why = blocked({"k": "tool", "name": name, "text": detail,
                                       "cwd": tool_input.get("cwd") or cwd}) if blocked else None
                        if not why and guard and guard.refuses(method, params, item, cwd):
                            why = "会計帳簿の本人確認モードがオンのため、帳簿を守れない操作を断りました"
                        if why:
                            yield {"type": "error", "message": why}
                        else:
                            identity = None
                            if approvals.remember_scope is not None:
                                try:
                                    identity = _approval_identity(method, params, item, tool_input, cwd)
                                except (OSError, RuntimeError, ValueError):
                                    pass   # 照合できない操作は1回だけの承認にする。
                            if approvals.request(name, tool_input, identity=identity, look=_look(method, params))["behavior"] == "allow":
                                decision = "accept"
                    _send(proc, id=rid, result={"decision": decision})
                elif method == MCP_ELICITATION and screen_approvals and _screen_request(params, items):
                    allowed = (current and turn_id and params.get("turnId") == turn_id
                               and chat_screen.consent(screen_approvals, params["_meta"]["tool_params"]))
                    _send(proc, id=rid, result={"action": "accept" if allowed else "decline",
                                               "content": {} if allowed else None})
                elif method == MCP_ELICITATION and _openai_key_setup_approval(params, items):
                    allowed = False
                    if approvals and current and turn_id and params.get("turnId") == turn_id:
                        why = blocked({"k": "tool", "name": "OpenAI Platform", "text": OPENAI_KEY_SETUP}) if blocked else None
                        if why:
                            yield {"type": "error", "message": why}
                        else:
                            allowed = approvals.request("OpenAI Platform", {"path": "OpenAI API key setup"})["behavior"] == "allow"
                    if allowed and show_key_form and approved_key_item is None:
                        approved_key_item = next(i for i, item in items.items() if _openai_key_setup_item(item))
                    _send(proc, id=rid, result={"action": "accept" if allowed else "decline",
                                               "content": {} if allowed else None})
                elif method == "item/permissions/requestApproval":
                    _send(proc, id=rid, result={"permissions": {}, "scope": "turn"})
                else:
                    _send(proc, id=rid, error={"code": -32601, "message": "Request is unavailable in DayShirube chat"})
            elif current and method in ("item/started", "item/completed"):
                item = params["item"]
                if screen_approvals and _screen_item(item):
                    if method == "item/started":
                        items[item["id"]] = item
                        screen_approvals.emit({"k": "tool", "name": chat_screen.CONSENT_NAME,
                                               "text": "", "say": chat_screen.say(item.get("arguments"))})
                    else:
                        items.pop(item["id"], None)
                    continue
                if method == "item/started" and (item["type"] in ("commandExecution", "fileChange")
                                                  or _openai_key_setup_item(item)):
                    items[item["id"]] = item
                if method == "item/completed":
                    items.pop(item["id"], None)
                    if item["type"] == "contextCompaction":
                        yield {"type": "context.compacted"}
                    if item["id"] == approved_key_item and _openai_key_setup_item(item):
                        if output := _key_form_output(item):
                            key_form = {"output": output}
                            pending = KEY_FORM_READ
                            _send(proc, id=pending, method="mcpServer/resource/read", params={
                                "threadId": thread_id, "server": "codex_apps", "uri": OPENAI_KEY_FORM_URI,
                                "originCallId": approved_key_item,
                            })
                            resource_timeout = Timer(45, proc.terminate)
                            resource_timeout.daemon = True
                            resource_timeout.start()
                        else:
                            yield {"type": "openai.key_form"}
                if item["type"] in ITEM_TYPES and item.get("status") != "declined":
                    yield {"type": method.replace("/", "."), "item": _legacy_item(item)}
            elif current and method == "turn/plan/updated":
                yield {"type": "turn.plan.updated", "plan": params.get("plan")}
            elif current and method == "item/agentMessage/delta":
                yield {"type": "item.delta", "item": {"id": params["itemId"], "text": params["delta"]}}
            elif current and method == "thread/tokenUsage/updated":
                tokens = params["tokenUsage"]["total"]
                usage = {"input_tokens": tokens["inputTokens"], "cached_input_tokens": tokens["cachedInputTokens"],
                         "output_tokens": tokens["outputTokens"]}
            elif current and method == "turn/completed" and params["turn"]["id"] == turn_id:
                finished = _turn_result(params["turn"], usage)
                if pending is None or finished["type"] == "turn.failed":
                    yield finished
                    return
            elif current and method == "error":
                yield {"type": "error", **(params.get("error") or {})}
        if finished is not None:
            yield {"type": "openai.key_form"}
            yield finished
    finally:
        if resource_timeout is not None:
            resource_timeout.cancel()
        if pool is not None:
            pool.shutdown(wait=False)
        _close(proc)
