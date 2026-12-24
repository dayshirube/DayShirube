#!/usr/bin/env python3
"""SessionStart（ユーザー共通 ~/.claude/settings.json に setup.py が登録）:
作業フォルダ（data/folders.yaml に登録したフォルダ）で会話を始めたとき、その大枠のタスク・次の一手・再開メモを Claude に渡す。
登録していないフォルダ・ワークスペース自身（そちらは session_brief.py）では何も出さない。失敗しても会話は止めない。"""
import json, os, subprocess, sys
from pathlib import Path


def main() -> None:
    try:
        inp = json.load(sys.stdin)
    except Exception:
        inp = {}
    cwd = Path(inp.get("cwd") or os.getcwd()).resolve()
    ws = os.environ.get("BRIDGE_HOME") or ""
    if not ws:
        f = Path.home() / ".config" / "bridge" / "home"
        ws = f.read_text(encoding="utf-8").strip() if f.exists() else ""
    if not ws:
        return
    ws = Path(ws).resolve()
    if cwd == ws or ws in cwd.parents:
        return  # ワークスペースは自分のフック（session_brief）がある
    tasks = ws / "tools" / "tasks.py"
    if not tasks.exists():
        return
    r = subprocess.run([sys.executable, str(tasks), "folder-tasks", str(cwd), "--brief"], capture_output=True, text=True,
                       cwd=ws, env={**os.environ, "BRIDGE_HOME": str(ws)}, timeout=30)
    if r.returncode != 0 or not r.stdout.strip():
        return  # 登録していないフォルダ
    out = [r.stdout.strip()]
    st = next((p for p in [cwd, *cwd.parents] if (p / "STATUS.yaml").exists()), None)
    if st:
        out.append(f"このフォルダの現況: {st / 'STATUS.yaml'}（状況が変わったら更新を提案する）")
    out.append("会話の進め方: 依頼がどのタスクの作業か分かれば、そのタスクの次の一手・再開メモを踏まえて進める。"
               "作業の区切りや会話の終わりには /bridge-log に従う。上に自動記録の案内があれば、毎回の確認を待たずに記録する。")
    try:  # 学習パックを入れているときだけ（tools/packs.py）
        sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
        import packs
        import yaml
        profile = yaml.safe_load((ws / "data/profile.yaml").read_text(encoding="utf-8")) or {}
        learning_on = ((profile.get("preferences") or {}).get("auto_learning_notes") is True
                       and "learning" not in packs.disabled(ws))
    except Exception:
        learning_on = False
    if learning_on:
        out.append("学びの記録: 本人が理解のための質問（〇〇とは・違い・なぜ・仕組み）をして答えたら、答えの最後に "
                   f"`python3 {ws}/tools/tasks.py learn-note <科目> \"<問い>\" \"<要点1〜2文>\" \"<このフォルダ名の作業中>\"` で学習ノートの未整理の学びに残し、"
                   "成功したときだけ「学習ノートに残しました」と一言添える（科目は `tasks.py learn` で確認。手順だけの質問・エラーの直し方は残さない）。")
    if not os.environ.get("DAYSHIRUBE_CHAT_JOB"):
        try:
            import yaml
            sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
            import skill_grow
            hint = skill_grow.guidance(yaml.safe_load((ws / "data" / "profile.yaml").read_text(encoding="utf-8")) or {})
            if hint:
                out.append("スキルの気づき: " + hint)
        except Exception:
            pass
    print(json.dumps({"hookSpecificOutput": {"hookEventName": "SessionStart", "additionalContext": "\n\n".join(out)[:7000]}}, ensure_ascii=False))


if __name__ == "__main__":
    try:
        main()
    except Exception:
        pass
