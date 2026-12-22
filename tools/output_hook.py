"""PostToolUse hook: hide secrets in what a tool returned before the AI sees it (tools/output_guard.py sets it up).

`codex`: a `block` decision replaces the result with its reason and the turn goes on; Codex has no other way to change it.
`claude`: files, searches and connectors (MCP), and commands where the shell wrapper cannot be used. Claude Code does not let
a hook change the output of a failed command or connector.
`edit`: before an edit of a bot, so that the mark does not replace a value (chats have chat_outside.py for that).
Both let the output through when a hook breaks, so every failure here answers with a notice in place of the output.
"""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))   # -I leaves this folder out
FAILED = "[REDACTED] (DayShirube could not check this output)"
NOTE = "\n(DayShirube replaced secrets in this output with [REDACTED]. The exit status is not shown here.)"

MARKED = "\n(DayShirube replaced secrets in this result with [REDACTED].)"

FILES = ("DayShirube replaced secrets in this result with [REDACTED]. The files still hold the real values: "
         "edit around them and never write the mark back.")
_AS_IS = {"base64", "filePath", "filenames", "type", "mode", "cell_id"}   # pictures, names and what kind of result it is


def command(event, hide):
    """Hide what the command printed; it may have shown a .env file."""
    import env_values
    env = env_values.for_command(str((event.get("tool_input") or {}).get("command") or ""), event.get("cwd"))
    return lambda text: hide(text, env=env)


def connector(event, hide):
    """The result of a connector (MCP) with its secrets hidden: text, JSON in a text, or pictures beside them."""
    import env_values

    def strings(value):
        if isinstance(value, (dict, list)):
            return [s for v in (value.values() if isinstance(value, dict) else value) for s in strings(v)]
        return [value] if isinstance(value, str) else []

    env = env_values.for_command("\n".join(strings(event.get("tool_input"))), event.get("cwd"), elsewhere=True)

    def change(value):
        if isinstance(value, list):
            return [change(v) for v in value]
        if isinstance(value, dict):   # the bytes of a picture or a sound stay
            return value if {"media_type", "mimeType"} & value.keys() and "data" in value else {k: named(k, v) for k, v in value.items()}
        if not isinstance(value, str):
            return value
        if value.lstrip()[:1] in ("{", "["):
            try:
                inner = json.loads(value)
            except (ValueError, RecursionError):
                pass
            else:
                safe = change(inner)
                return value if safe == inner else json.dumps(safe, ensure_ascii=False, indent=2 if "\n" in value.strip() else None)
        return hide(value, env=env)

    def named(key, value):
        safe = change(value)
        if isinstance(value, str) and safe == value and len(value) < 10_000:   # the name may be what tells that it is a secret
            pair = f"{json.dumps(key)}: {json.dumps(value)}"
            return env_values.HIDDEN if hide(pair) != pair else value
        return safe

    return change(event["tool_response"])


def codex(event, hide):
    result = event["tool_response"]
    if "mcp" in event.get("tool_name", ""):
        safe = connector(event, hide)
        return None if safe == result else {"decision": "block", "reason": (safe if isinstance(safe, str) else json.dumps(safe, ensure_ascii=False)) + MARKED}
    hide = command(event, hide)
    text = result if isinstance(result, str) else json.dumps(result, ensure_ascii=False)
    safe = hide(text)
    return None if safe == text else {"decision": "block", "reason": safe + NOTE}


def texts(value, change):
    """The same result with its texts changed: Claude Code accepts only the shape the tool returned."""
    if isinstance(value, str):
        return change(value)
    if isinstance(value, dict):
        return {k: v if k in _AS_IS else texts(v, change) for k, v in value.items()}
    return [texts(v, change) for v in value] if isinstance(value, list) else value


def claude(event, hide):
    result, files = event["tool_response"], event.get("tool_name") in ("Read", "Grep")
    if "mcp" in event.get("tool_name", "").lower():
        safe = connector(event, hide)
        return None if safe == result else replaced(safe)
    if files:
        import env_values
        given = event["tool_input"]
        path = given.get("file_path") or given.get("path")
        env, script = env_values.is_env(path, event.get("cwd")), env_values.is_script(path)
        change = lambda text: hide(env_values.hide_file(text, script) if env else text, True)
    else:
        change = command(event, hide)
    safe = texts(result, change)
    return None if safe == result else replaced(safe, FILES if files else None)


def replaced(result, note=None):
    return {"hookSpecificOutput": {"hookEventName": "PostToolUse", "updatedToolOutput": result,
                                   **({"additionalContext": note} if note else {})}}


def edit(event):
    import output_guard
    if output_guard.marks_over_values(event["tool_name"], event["tool_input"], event.get("cwd") or "."):
        return denied(output_guard.MARK_REASON)
    return None


def denied(reason):
    return {"hookSpecificOutput": {"hookEventName": "PreToolUse", "permissionDecision": "deny", "permissionDecisionReason": reason}}


def main(kind):
    event = {}
    try:
        event = json.loads(sys.stdin.buffer.read())
        if kind == "edit":
            return answer_with(edit(event))
        from secret_patterns import hide_output
        answer = {"codex": codex, "claude": claude}[kind](event, hide_output)
    except Exception:
        if kind == "edit":
            return answer_with(denied("DayShirube could not check this edit."))
        shape = {"stdout": FAILED, "stderr": "", "interrupted": False, "isImage": False}
        answer = {"decision": "block", "reason": FAILED} if kind == "codex" else replaced(
            texts(event["tool_response"], lambda _: FAILED) if isinstance(event, dict) and event.get("tool_response") else shape)
    answer_with(answer)


def answer_with(answer):
    if answer:
        sys.stdout.write(json.dumps(answer))   # ASCII, so the console encoding on Windows does not matter


if __name__ == "__main__":
    main(sys.argv[1])
