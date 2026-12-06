#!/usr/bin/env python3
"""Stop: 1回の依頼に3分以上かかったときだけ、DayShirube の OS 通知を出す。"""
import datetime as dt
import json
import sys
from pathlib import Path

MIN_SEC = 180
try:
    req = json.load(sys.stdin)
except Exception:
    sys.exit(0)
tp = Path(req.get("transcript_path") or "")
if not tp.is_file():
    sys.exit(0)
last_user, title = None, None
for line in tp.read_text(encoding="utf-8", errors="replace").splitlines()[-3000:]:
    try:
        j = json.loads(line)
    except Exception:
        continue
    if j.get("type") == "user" and not j.get("isSidechain") and not j.get("isMeta"):
        c = (j.get("message") or {}).get("content")
        if isinstance(c, str) and not c.lstrip().startswith("<"):
            last_user = j.get("timestamp")
    elif j.get("type") in ("custom-title", "agent-name"):
        title = j.get("customTitle") or j.get("agentName") or title
if not last_user:
    sys.exit(0)
start = dt.datetime.fromisoformat(last_user.replace("Z", "+00:00"))
sec = (dt.datetime.now(dt.timezone.utc) - start).total_seconds()
if sec < MIN_SEC:
    sys.exit(0)
msg = f"{title or 'Claude Code'}: 終わりました（{int(sec // 60)}分）"
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from osnotify import backend

name, notifier = backend()
if notifier:
    options = {"wait": True} if name == "mac" else {}
    notifier.show("Claude Code", msg, sound=True, **options)
