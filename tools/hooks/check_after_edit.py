#!/usr/bin/env python3
"""PostToolUse（Edit・Write）: ハーネスの after_edit（既定は data/** → tasks.py check）に合うファイルを書き換えたら、そのコマンドを実行する。
失敗したら exit 2 で Claude に結果を返し、その場で直させる。約束の元は rules/harness.yaml ＋ data/harness.yaml（tools/harness.py）。"""
import fnmatch, json, subprocess, sys, os
from pathlib import Path

ROOT = Path(os.environ.get("BRIDGE_HOME") or os.environ.get("CLAUDE_PROJECT_DIR") or Path.cwd()).resolve()   # ワークスペース（データ側）
TASKS = Path(__file__).resolve().parents[1] / "tasks.py"   # アプリ本体の tasks.py
sys.path.insert(0, str(TASKS.parent))
try:
    req = json.load(sys.stdin)
except Exception:
    sys.exit(0)
fp = (req.get("tool_input") or {}).get("file_path") or (req.get("tool_response") or {}).get("filePath") or ""
p = Path(fp)
try:
    rel = p.resolve().relative_to(ROOT)
except Exception:
    sys.exit(0)
if ".private." in p.name:
    sys.exit(0)
try:
    import harness
    rules = harness.load(ROOT)["after_edit"]
except Exception:   # 元を読めなくても、既定の check は走らせる
    rules = [{"when": "data/**", "run": "python3 tools/tasks.py check"}]
for a in rules:
    if not fnmatch.fnmatch(str(rel), a["when"]):
        continue
    r = subprocess.run(a["run"], shell=True, capture_output=True, text=True, cwd=ROOT, timeout=60, env={**os.environ, "BRIDGE_HOME": str(ROOT)})
    if r.returncode != 0:
        sys.stderr.write(f"[フック] {rel} の編集後に `{a['run']}` が失敗しました。直してください:\n{(r.stdout + r.stderr)[-3000:]}")
        sys.exit(2)
# 時間割・タスクを書き換えたときは、計画とタスクの食い違いも知らせる（止めはしない。直すかは Claude と本人が決める）
if rel.parts[:1] == ("data",) and rel.parts[1:2] in (("daily",), ("projects",)):
    d = subprocess.run([sys.executable, str(TASKS), "drift"], capture_output=True, text=True, cwd=ROOT, timeout=60).stdout.strip()
    if d and d != "食い違いなし":
        print(json.dumps({"hookSpecificOutput": {"hookEventName": "PostToolUse", "additionalContext":
              f"[フック] 計画とタスクの食い違い（今日以降の時間割）。今の作業に関係するなら、本人に確認して時間割を直す:\n{d[:2000]}"}},
              ensure_ascii=False))
