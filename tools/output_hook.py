"""PostToolUse hook: hide secrets in what a tool returned before the AI sees it (tools/output_guard.py sets it up).

`codex`: a `block` decision replaces the result with its reason and the turn goes on; Codex has no other way to change it.
`claude`: files and searches, and commands where the shell wrapper cannot be used. Claude Code does not let a hook change
the output of a failed command.
Both let the output through when a hook breaks, so every failure here answers with a notice in place of the output.
"""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))   # -I leaves this folder out
FAILED = "[REDACTED] (DayShirube could not check this output)"
NOTE = "\n(DayShirube replaced secrets in this output with [REDACTED]. The exit status is not shown here.)"


FILES = ("DayShirube replaced secrets in this result with [REDACTED]. The files still hold the real values: "
         "edit around them and never write the mark back.")
_AS_IS = {"base64", "filePath", "filenames", "type", "mode", "cell_id"}   # pictures, names and what kind of result it is


def command(event, hide):
    """Hide what the command printed; it may have shown a .env file."""
    import env_values
    env = env_values.for_command(str((event.get("tool_input") or {}).get("command") or ""), event.get("cwd"))
    return lambda text: hide(text, env=env)


def codex(event, hide):
    result, hide = event["tool_response"], command(event, hide)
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


def main(kind):
    event = {}
    try:
        event = json.loads(sys.stdin.buffer.read())
        from secret_patterns import hide_output
        answer = {"codex": codex, "claude": claude}[kind](event, hide_output)
    except Exception:
        shape = {"stdout": FAILED, "stderr": "", "interrupted": False, "isImage": False}
        answer = {"decision": "block", "reason": FAILED} if kind == "codex" else replaced(
            texts(event["tool_response"], lambda _: FAILED) if isinstance(event, dict) and event.get("tool_response") else shape)
    if answer:
        sys.stdout.write(json.dumps(answer))   # ASCII, so the console encoding on Windows does not matter


if __name__ == "__main__":
    main(sys.argv[1])
