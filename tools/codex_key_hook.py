"""PreToolUse hook of Codex: ask before a command reads a key file (tools/codex_key_files.py answers).

Codex has no "ask" answer, so this waits for the approval card and then lets the command go or denies it. Codex runs a
command whose hook failed or timed out, so every failure here is a denial, given before Codex stops waiting.
Without the address (a turn nobody can answer) it says nothing, and harness.ChatGuard stops the reply as before.
"""
import json
import os
import sys
import urllib.request

WAIT = 30 * 60 + 30   # longer than the card, shorter than the hook's timeout in output_guard.py


def main() -> None:
    url, token = os.environ.get("DAYSHIRUBE_OUTSIDE_URL"), os.environ.get("DAYSHIRUBE_OUTSIDE_TOKEN")
    if not url or not token:
        return
    try:
        request = urllib.request.Request(url, sys.stdin.buffer.read(), {
            "Content-Type": "application/json", "Authorization": "Bearer " + token})
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))   # never through a proxy
        with opener.open(request, timeout=WAIT) as reply:
            answer = json.load(reply)
    except Exception as ex:
        answer = {"hookSpecificOutput": {
            "hookEventName": "PreToolUse", "permissionDecision": "deny",
            "permissionDecisionReason": f"DayShirube could not check this action ({type(ex).__name__}), so it did not run."}}
    if answer:
        sys.stdout.write(json.dumps(answer))   # ASCII, so the console encoding on Windows does not matter


if __name__ == "__main__":
    main()
