"""Codex App Server の1ターンを、Codex CLI と同じチャットイベントにする。"""
from __future__ import annotations

import json
import os
from pathlib import Path
import signal
import subprocess

from codex_connection import sqlite_args


COMMAND_APPROVAL = "item/commandExecution/requestApproval"
FILE_APPROVAL = "item/fileChange/requestApproval"
ITEM_TYPES = {
    "agentMessage": "agent_message", "commandExecution": "command_execution",
    "fileChange": "file_change", "mcpToolCall": "mcp_tool_call", "webSearch": "web_search",
}


def argv(exe: str, workspace: Path, mode: str, *, state: Path | None = None, options=()) -> list[str]:
    return [
        exe, "app-server", *sqlite_args(exe, state), *options,
        "-c", f"sandbox_workspace_write.writable_roots={json.dumps([str(workspace)])}",
        "-c", f"sandbox_workspace_write.network_access={json.dumps(mode in ('auto', 'no-confirm'))}",
    ]


def _send(proc, **packet) -> None:
    proc.stdin.write(json.dumps(packet) + "\n")
    proc.stdin.flush()


def _tool_request(method: str, params: dict, item: dict) -> tuple[str, dict]:
    if method == FILE_APPROVAL:
        paths = []
        for change in item.get("changes", []):
            paths.extend(filter(None, (change.get("path"), (change.get("kind") or {}).get("move_path"))))
        return "Edit", {"path": "、".join(paths) or params.get("grantRoot")}
    if network := params.get("networkApprovalContext"):
        return "Network", {"path": network.get("host")}
    # commandActions は、外側のシェルを除いたコマンドを返す。引数は承認カードに渡さない。
    actions = params.get("commandActions") or item.get("commandActions") or []
    command = params.get("command") or item.get("command") or ""
    return "Bash", {"command": command, "commands": [action["command"] for action in actions if action.get("command")],
                    "cwd": params.get("cwd") or item.get("cwd")}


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
           message: str, images: list[Path], blocked=None, sandbox: str = "workspace-write", service_tier: str | None = None):
    thread = {"cwd": str(cwd), "sandbox": sandbox, "approvalPolicy": "on-request" if approvals else "never",
              "approvalsReviewer": "user"}
    if model:
        thread["model"] = model
    if session:
        thread.update(threadId=session, excludeTurns=True)
    inputs = [{"type": "text", "text": message, "text_elements": []}]
    inputs.extend({"type": "localImage", "path": str(path)} for path in images)
    items = {}
    thread_id, turn_id, usage = None, None, None
    try:
        _send(proc, id=1, method="initialize", params={"clientInfo": {"name": "DayShirube", "version": "1"}})
        for line in proc.stdout:
            packet = json.loads(line)
            method, rid = packet.get("method"), packet.get("id")
            if method is None:
                if error := packet.get("error"):
                    yield {"type": "turn.failed", "error": error}
                    return
                result = packet.get("result") or {}
                if rid == 1:
                    _send(proc, method="initialized")
                    _send(proc, id=2, method="thread/resume" if session else "thread/start", params=thread)
                elif rid == 2:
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
                        why = blocked({"k": "tool", "name": name, "text": detail}) if blocked else None
                        if why:
                            yield {"type": "error", "message": why}
                        else:
                            identity = None
                            if approvals.remember_scope is not None:
                                try:
                                    identity = _approval_identity(method, params, item, tool_input, cwd)
                                except (OSError, RuntimeError, ValueError):
                                    pass   # 照合できない操作は1回だけの承認にする。
                            if approvals.request(name, tool_input, identity=identity)["behavior"] == "allow":
                                decision = "accept"
                    _send(proc, id=rid, result={"decision": decision})
                elif method == "item/permissions/requestApproval":
                    _send(proc, id=rid, result={"permissions": {}, "scope": "turn"})
                else:
                    _send(proc, id=rid, error={"code": -32601, "message": "Request is unavailable in DayShirube chat"})
            elif current and method in ("item/started", "item/completed"):
                item = params["item"]
                if method == "item/started" and item["type"] in ("commandExecution", "fileChange"):
                    items[item["id"]] = item
                if method == "item/completed":
                    items.pop(item["id"], None)
                if item["type"] in ITEM_TYPES and item.get("status") != "declined":
                    yield {"type": method.replace("/", "."), "item": _legacy_item(item)}
            elif current and method == "item/agentMessage/delta":
                yield {"type": "item.delta", "item": {"id": params["itemId"], "text": params["delta"]}}
            elif current and method == "thread/tokenUsage/updated":
                tokens = params["tokenUsage"]["total"]
                usage = {"input_tokens": tokens["inputTokens"], "cached_input_tokens": tokens["cachedInputTokens"],
                         "output_tokens": tokens["outputTokens"]}
            elif current and method == "turn/completed" and params["turn"]["id"] == turn_id:
                turn = params["turn"]
                if turn["status"] == "completed":
                    yield {"type": "turn.completed", "usage": usage}
                else:
                    yield {"type": "turn.failed", "error": turn.get("error") or {"message": "Codex の処理を中断しました"}}
                return
            elif current and method == "error":
                yield {"type": "error", **(params.get("error") or {})}
    finally:
        _close(proc)
