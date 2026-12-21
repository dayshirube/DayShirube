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
    protection = harness.Protection(ROOT, harness.load(ROOT)["protect"])
except Exception:   # 元を読めなくても、既定の2つは守る
    import harness
    protection = harness.Protection(ROOT, ["launcher.private.yaml", "secrets.private.yaml", "passwords.private.yaml"])
try:
    req = json.load(sys.stdin)
except Exception:
    sys.exit(0)
tool, inp = req.get("tool_name"), req.get("tool_input") or {}
cwd = Path(req.get("cwd") or ROOT)
if tool == "Bash":
    hit = protection.blocked(tool, str(inp.get("command") or ""), cwd)
else:
    path = str(inp.get("path") or "")
    hit = protection.blocked(tool, path, cwd)
    for key in ("glob", "pattern"):
        hit = hit or protection.blocked(tool, str(inp.get(key) or ""), cwd / path)
if hit:
    print(json.dumps({"hookSpecificOutput": {"hookEventName": "PreToolUse", "permissionDecision": "deny",
          "permissionDecisionReason": hit + "対象を除いて作業してください。"}}, ensure_ascii=False))
