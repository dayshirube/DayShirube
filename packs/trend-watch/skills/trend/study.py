#!/usr/bin/env python3
"""Move selected items to learning notes. Usage: trends study [send [--manual] [--subject ID]]"""
import os
import re
import subprocess
import sys
from pathlib import Path

WS = Path(os.environ["BRIDGE_HOME"]).resolve()
TASKS = Path(__file__).resolve().parents[4] / "tools" / "tasks.py"
sys.path.insert(0, str(TASKS.parent))
import packs
from contained_paths import child
SUBJECT, TITLE = "trend", "毎日のトレンド"
KIND = {"term": "ことば", "quiz": "クイズ", "story": "記事"}


def tasks(*args: str) -> subprocess.CompletedProcess:
    return subprocess.run([sys.executable, str(TASKS), *args], capture_output=True, text=True, cwd=WS, env={**os.environ, "BRIDGE_HOME": str(WS)}, timeout=120)


def load() -> dict:
    return packs.store(WS, "trend-watch") or {}


def send(subject: str, manual: bool) -> int:
    if not manual:
        status = tasks("learn-note", "--status")
        if status.returncode or status.stdout.strip() != "on":
            print("学習ノートへの自動保存はオフです。学ぶリストはそのままです。")
            return 0
    d = load()
    queue = [x for x in d.get("study") or [] if isinstance(x, dict) and x.get("q")]
    if not queue:
        print("学ぶリストは空です")
        return 0
    r = tasks("learn", "path")
    root = Path(r.stdout.strip()) if r.returncode == 0 and r.stdout.strip() else None
    if not root or not root.exists():
        print("学習ノートの置き場がありません（学習パックを入れ、/learn で置き場を作ってから）。学ぶリストはそのままです", file=sys.stderr)
        return 1
    if not re.fullmatch(r"[\w-]+", subject):
        raise SystemExit("学習ノートの科目名を確認してください")
    sd = child(root, subject)
    if not (sd / "map.yaml").exists():
        if subject != SUBJECT:
            print(f"科目 {subject} がありません。学ぶリストはそのままです", file=sys.stderr)
            return 1
        sd.mkdir(parents=True, exist_ok=True)
        (sd / "map.yaml").write_text(f"subject: {SUBJECT}\ntitle: {TITLE}\nareas: []\n", encoding="utf-8")
        print(f"科目「{TITLE}」（{SUBJECT}）を作りました")
    inbox = (sd / "inbox.md").read_text(encoding="utf-8") if (sd / "inbox.md").exists() else ""
    one = lambda t: re.sub(r"\s+", " ", str(t or "")).strip()
    done, left = [], []
    for x in queue:
        q, gist, src = one(x.get("q"))[:200], one(x.get("gist"))[:400], one(x.get("src"))[:80]
        if f"Q: {q}" in inbox:
            done.append((x, "入っていました"))
            continue
        r = tasks("learn-note", *(["--manual"] if manual else []), subject, q, gist, src)
        if r.returncode == 0:
            done.append((x, "残しました"))
            inbox += f"Q: {q}\n"
        else:
            left.append(x)
            print(f"× {q}: {(r.stderr or r.stdout).strip().splitlines()[-1] if (r.stderr or r.stdout).strip() else '失敗'}", file=sys.stderr)
    with packs.state_lock(WS):
        fresh = load()
        moved = {x.get("id") for x, _ in done}
        fresh["study"] = [x for x in fresh.get("study") or [] if x.get("id") not in moved]
        fresh["studied"] = ([{"id": x.get("id"), "q": x.get("q"), "subject": subject, "at": x.get("at")} for x, _ in done] + (fresh.get("studied") or []))[:300]
        packs.store(WS, "trend-watch", fresh, write=True)
    print(f"学習ノート（{subject}）の未整理の学びに {sum(1 for _, s in done if s == '残しました')}件 残しました" + (f"（{len(left)}件は残せませんでした）" if left else ""))
    for x, state in done:
        print(f"- [{KIND.get(x.get('kind'), '学び')}] {x.get('q')}（{state}）")
    print("章にまとめて復習に乗せるのは、学習の枠の /learn（「章にまとめる」）です")
    return 1 if left else 0


def main(argv: list) -> int:
    if argv[:1] == ["send"]:
        return send(argv[argv.index("--subject") + 1] if "--subject" in argv else SUBJECT, "--manual" in argv)
    if argv:
        print(__doc__)
        return 1
    d = load()
    queue = d.get("study") or []
    print(f"学ぶリスト {len(queue)}件（学習ノートに残した {len(d.get('studied') or [])}件）")
    for x in queue:
        print(f"- [{KIND.get(x.get('kind'), '学び')}] {x.get('q')} — {x.get('gist', '')[:60]}（{x.get('src', '')}）")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
