"""PostToolUse hook: hide secrets in what a command printed before the AI sees it (tools/output_guard.py sets it up).

`codex`: a `block` decision replaces the result with its reason and the turn goes on; Codex has no other way to change it.
`claude`: used where the shell wrapper cannot be. Claude Code does not let a hook change the output of a failed command.
Both let the output through when a hook breaks, so every failure here answers with a notice in place of the output.
"""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))   # -I leaves this folder out
FAILED = "[REDACTED] (DayShirube could not check this output)"
NOTE = "\n(DayShirube replaced secrets in this output with [REDACTED]. The exit status is not shown here.)"


def codex(result, hide):
    text = result if isinstance(result, str) else json.dumps(result, ensure_ascii=False)
    safe = hide(text)
    return None if safe == text else {"decision": "block", "reason": safe + NOTE}


def claude(result, hide):
    """Claude Code accepts only the shape the tool returned."""
    if isinstance(result, str):
        safe = hide(result)
    else:
        safe = {k: hide(v) if isinstance(v, str) else v for k, v in result.items()}
    return None if safe == result else {"hookSpecificOutput": {"hookEventName": "PostToolUse", "updatedToolOutput": safe}}


def main(kind):
    try:
        event = json.loads(sys.stdin.buffer.read())
        from secret_patterns import hide_output
        answer = {"codex": codex, "claude": claude}[kind](event["tool_response"], hide_output)
    except Exception:
        shape = {"stdout": FAILED, "stderr": "", "interrupted": False, "isImage": False}
        answer = {"decision": "block", "reason": FAILED} if kind == "codex" else {
            "hookSpecificOutput": {"hookEventName": "PostToolUse", "updatedToolOutput": shape}}
    if answer:
        sys.stdout.write(json.dumps(answer))   # ASCII, so the console encoding on Windows does not matter


if __name__ == "__main__":
    main(sys.argv[1])
