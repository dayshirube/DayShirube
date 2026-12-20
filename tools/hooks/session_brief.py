#!/usr/bin/env python3
"""Build the daily schedule and task highlights for SessionStart and chat."""
import datetime as dt, json, re, subprocess, sys, os
from pathlib import Path

TASKS = Path(__file__).resolve().parents[1] / "tasks.py"


def build(root, today, chat_job, summary_fn=None):
    out = [f"# 今日 {today.isoformat()} の状況（SessionStart フックが自動で渡したもの。詳しくは tasks.py summary）"]
    daily = root / "data" / "daily" / f"{today.isoformat()}.md"
    if daily.exists():
        t = daily.read_text(encoding="utf-8")
        for sec in ("今日のゴール", "時間割"):
            m = re.search(rf"^## {sec}\n(.*?)(?=^## |\Z)", t, re.S | re.M)
            if m:
                out.append(f"## {sec}（data/daily/{daily.name}）\n" + m.group(1).strip())
    else:
        out.append("（今日の daily はまだない。/morning で作る）")
    try:
        if summary_fn is not None:
            s = summary_fn(today)
        else:
            s = subprocess.run([sys.executable, str(TASKS), "summary"], capture_output=True,
                               text=True, cwd=root, timeout=60).stdout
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
        if summary_fn is not None:
            raise
        out.append(f"（summary を取れなかった: {ex}）")
    try:  # Start a due backup and report problems only.
        import yaml
        import offsite
        prof = yaml.safe_load((root / "data" / "profile.yaml").read_text(encoding="utf-8")) or {}
        offsite.maybe(TASKS, root, root / ".bridge", prof)
        note = offsite.brief(root / ".bridge", prof)
        if note:
            out.append("## 💾 外へのバックアップ\n" + note)
        if not chat_job:
            import skill_grow
            if hint := skill_grow.guidance(prof):
                out.append("## 🌱 スキルの気づき\n" + hint)
    except Exception:
        pass
    try:  # Report sync conflicts or failures.
        import pcsync
        note = pcsync.brief(root / ".bridge", root)
        if note:
            out.append("## 🔁 PC 間の同期\n" + note)
    except Exception:
        pass
    return "\n\n".join(out)[:9000]


if __name__ == "__main__":
    sys.path.insert(0, str(TASKS.parent))
    root = Path(os.environ.get("BRIDGE_HOME") or os.environ.get("CLAUDE_PROJECT_DIR") or Path.cwd()).resolve()
    try:  # Pull before collecting the schedule and tasks.
        import pcsync
        if pcsync.has_remote(root):
            import yaml
            if pcsync.settings(yaml.safe_load((root / "data" / "profile.yaml").read_text(encoding="utf-8")) or {})["auto"]:
                subprocess.run([sys.executable, str(TASKS), "pcsync", "pull", "--quiet"], capture_output=True, text=True, cwd=root,
                               env={**os.environ, "BRIDGE_HOME": str(root)}, timeout=25)
    except Exception:
        pass
    context = build(root, dt.date.today(), os.environ.get("DAYSHIRUBE_CHAT_JOB"))
    print(json.dumps({"hookSpecificOutput": {"hookEventName": "SessionStart", "additionalContext": context}}, ensure_ascii=False))
