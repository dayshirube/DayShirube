#!/usr/bin/env python3
"""SessionStart: 今日の時間割と、期限・待ちの要点を Claude に渡す（summary の全文は長いので要点だけ）。"""
import datetime as dt, json, re, subprocess, sys, os
from pathlib import Path

ROOT = Path(os.environ.get("BRIDGE_HOME") or os.environ.get("CLAUDE_PROJECT_DIR") or Path.cwd()).resolve()   # ワークスペース（データ側）
TASKS = Path(__file__).resolve().parents[1] / "tasks.py"   # アプリ本体の tasks.py
today = dt.date.today()
try:  # PC 間の同期（tools/pcsync.py）: リモートがあれば、要点を作る前に、ほかの PC の変更を取り込む
    sys.path.insert(0, str(TASKS.parent))
    import pcsync
    if pcsync.has_remote(ROOT):
        import yaml
        if pcsync.settings(yaml.safe_load((ROOT / "data" / "profile.yaml").read_text(encoding="utf-8")) or {})["auto"]:
            subprocess.run([sys.executable, str(TASKS), "pcsync", "pull", "--quiet"], capture_output=True, text=True, cwd=ROOT,
                           env={**os.environ, "BRIDGE_HOME": str(ROOT)}, timeout=25)
except Exception:
    pass
out = [f"# 今日 {today.isoformat()} の状況（SessionStart フックが自動で渡したもの。詳しくは tasks.py summary）"]
daily = ROOT / "data" / "daily" / f"{today.isoformat()}.md"
if daily.exists():
    t = daily.read_text(encoding="utf-8")
    for sec in ("今日のゴール", "時間割"):
        m = re.search(rf"^## {sec}\n(.*?)(?=^## |\Z)", t, re.S | re.M)
        if m:
            out.append(f"## {sec}（data/daily/{daily.name}）\n" + m.group(1).strip())
else:
    out.append("（今日の daily はまだない。/morning で作る）")
try:
    s = subprocess.run([sys.executable, str(TASKS), "summary"], capture_output=True, text=True, cwd=ROOT, timeout=60).stdout
    task_sections = ("## 🔴 期限超過", "## 🟠 5営業日以内", "## ⏸ 待ち")
    keep = ("## ⚠ 計画とタスクの食い違い", "## ⏱ 負荷", "## 🗣 今日の会議")
    for block in re.split(r"\n(?=## )", s):
        if block.startswith(task_sections):
            heading, *lines = block.strip().splitlines()
            tasks = [line for line in lines if line.startswith("- ")]
            short = [line[:170] + "…" if len(line) > 170 else line for line in tasks[:3]]
            if len(tasks) > 3:
                short.append(f"ほか {len(tasks) - 3} 件。")
            out.append("\n".join([heading, *short]))
        elif block.startswith(keep):
            out.append(block.strip()[:2500])
except Exception as ex:
    out.append(f"（summary を取れなかった: {ex}）")
try:  # 外へのバックアップ（tools/offsite.py）: 期限なら裏で写し、問題があるときだけ1行添える
    import yaml
    sys.path.insert(0, str(TASKS.parent))
    import offsite
    prof = yaml.safe_load((ROOT / "data" / "profile.yaml").read_text(encoding="utf-8")) or {}
    offsite.maybe(TASKS, ROOT, ROOT / ".bridge", prof)
    note = offsite.brief(ROOT / ".bridge", prof)
    if note:
        out.append("## 💾 外へのバックアップ\n" + note)
    if not os.environ.get("DAYSHIRUBE_CHAT_JOB"):
        import skill_grow
        if hint := skill_grow.guidance(prof):
            out.append("## 🌱 スキルの気づき\n" + hint)
except Exception:
    pass
try:  # PC 間の同期（tools/pcsync.py）: 競合・失敗があるときだけ添える
    import pcsync
    note = pcsync.brief(ROOT / ".bridge", ROOT)
    if note:
        out.append("## 🔁 PC 間の同期\n" + note)
except Exception:
    pass
print(json.dumps({"hookSpecificOutput": {"hookEventName": "SessionStart", "additionalContext": "\n\n".join(out)[:9000]}}, ensure_ascii=False))
