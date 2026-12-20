#!/usr/bin/env python3
"""PreToolUse（Bash・Grep・Glob）: 守るファイル（ハーネスの protect。既定は data/launcher.private.yaml・data/secrets.private.yaml）を
読む・触る操作を止める。秘密の保管庫の値を返す画面の API（/api/secrets）も呼ばせない。
permissions の deny は Read ツールにしか効かないため、コマンド経由の読み取りをここでふさぐ。
文書の中でファイル名に触れるだけ（README の説明など）は止めない。判定は tools/harness.py（チャットで守るときと共通）。"""
import json, os, sys
from pathlib import Path

TOOLS = Path(__file__).resolve().parents[1]
ROOT = Path(os.environ.get("BRIDGE_HOME") or os.environ.get("CLAUDE_PROJECT_DIR") or Path.cwd()).resolve()
sys.path.insert(0, str(TOOLS))
try:
    import harness
    names = harness.protect_names(harness.load(ROOT))
except Exception:   # 元を読めなくても、既定の2つは守る
    import harness
    names = ["launcher.private.yaml", "secrets.private.yaml", "passwords.private.yaml"]
try:
    req = json.load(sys.stdin)
except Exception:
    sys.exit(0)
tool, inp = req.get("tool_name"), req.get("tool_input") or {}
hit = False
if tool == "Bash":
    hit = harness.command_hits(str(inp.get("command") or ""), names)
elif tool in ("Grep", "Glob"):
    hit = any(harness.path_hits(str(inp.get(k) or ""), names) for k in ("path", "glob", "pattern"))
if hit:
    print(json.dumps({"hookSpecificOutput": {"hookEventName": "PreToolUse", "permissionDecision": "deny",
          "permissionDecisionReason": f"本人専用のファイル（{'・'.join(names)}）と /api/secrets は、Claude は読まない・触らない。"
                                      "メモの `🔒名前` は秘密の参照で、値は画面のメモ帳で本人が扱う。data/ を grep -r で探すときは --exclude='*.private.yaml' を付ける"}}, ensure_ascii=False))
