"""PreToolUse hook: pass the event to the running DayShirube (tools/chat_outside.py). Any failure blocks the tool."""
import os
import sys
import urllib.request

try:
    request = urllib.request.Request(os.environ["DAYSHIRUBE_OUTSIDE_URL"], sys.stdin.buffer.read(), {
        "Content-Type": "application/json", "Authorization": "Bearer " + os.environ["DAYSHIRUBE_OUTSIDE_TOKEN"]})
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))   # never through a proxy
    with opener.open(request, timeout=10) as reply:
        sys.stdout.write(reply.read().decode("utf-8"))
except Exception as ex:
    print(f"DayShirube could not check this action ({type(ex).__name__}), so it did not run.", file=sys.stderr)
    sys.exit(2)   # 2 blocks the tool on every Claude Code version
