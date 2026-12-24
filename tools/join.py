"""2台目の PC を、同期しているワークスペースに参加させる（tools/setup.py <ワークスペース> --join <URL> から呼ぶ）。

手で clone するだけだと、前のワークスペースで serve が動き続けたり、2台で同じ自動処理が動いたりする。
ここでまとめて:
  1. ワークスペースが無ければ clone（あれば、リモートが同じか確かめる）
  2. 裏の同期で使う GitHub の認証が保存されているか確かめる（入力を求められて止まらない形で fetch）
  3. data/local.yaml（この PC だけの設定）が無ければ、自動処理を止める skip を書く（1台目と二重に動かさない）
  4. 前のワークスペースから切り替えたことを知らせ、自動起動（WSL の bridge-serve）が前のを指していたら付け替える
本体へのリンクや ~/.config/bridge/home は、このあと setup.py の --link と同じ流れで作る。
"""
from __future__ import annotations

import os
import re
import subprocess
import sys
from pathlib import Path

SKIP = "skip: [gcal_memo, gcal_push, recurring, plan_draft, routines]   # 1台目と二重に動かさない自動の処理（docs/commands.md の「PC 間の同期」）\n"
UNIT = Path.home() / ".config" / "systemd" / "user" / "bridge-serve.service"


def _git(*a, cwd: Path | None = None, timeout: int = 120):
    env = {**os.environ, "GIT_TERMINAL_PROMPT": "0"}   # 裏の同期と同じく、入力を求めない
    return subprocess.run(["git", *a], cwd=str(cwd) if cwd else None, capture_output=True, text=True, timeout=timeout, env=env)


def _norm(u: str) -> str:
    return re.sub(r"(\.git)?/*$", "", (u or "").strip())


def _auth_hint(err: str) -> str:
    if re.search(r"Username|Authentication|could not read|403|denied|not found", err or "", re.I):
        return "GitHub の認証が保存されていません。`gh auth login` と `gh auth setup-git` のあと、もう一度実行してください"
    return (err or "失敗").strip().splitlines()[-1][:200]


def prepare(ws: Path, url: str) -> list[str]:
    """clone・認証・local.yaml まで。問題があれば ValueError（何も壊さずに止める）。"""
    url = (url or "").strip()
    if not re.match(r"^(https://|git@|ssh://|file://|/)", url):
        raise ValueError("--join には、1台目が同期しているリモートの URL を渡してください（1台目で git remote get-url origin）")
    made = []
    if not ws.exists() or not any(ws.iterdir()):
        r = _git("clone", "-q", url, str(ws), timeout=600)
        if r.returncode != 0:
            raise ValueError(f"clone できません: {_auth_hint(r.stderr)}")
        made.append(f"clone: {url} → {ws}")
    else:
        cur = _git("remote", "get-url", "origin", cwd=ws).stdout.strip()
        if not (ws / ".git").exists() or _norm(cur) != _norm(url):
            raise ValueError(f"{ws} は既にあり、このリモートの clone ではありません（origin: {cur or 'なし'}）。別の場所を指定してください")
    r = _git("fetch", "-q", "origin", cwd=ws)
    if r.returncode != 0:
        raise ValueError(f"裏の同期が使う取り込みができません: {_auth_hint(r.stderr)}")
    made.append("取り込みの確認: OK（裏の同期で GitHub に届きます）")
    local = ws / "data" / "local.yaml"
    if not local.exists():
        local.parent.mkdir(parents=True, exist_ok=True)
        local.write_text(SKIP, encoding="utf-8")
        made.append("data/local.yaml: 自動の処理（カレンダーのメモ取り込み・書き出し・繰り返し）をこの PC では止める")
    return made


def switch(ws: Path, app: Path, prev: str) -> list[str]:
    """--link の流れのあと: 前のワークスペースからの切り替えと、自動起動の付け替え。"""
    out = []
    if prev and Path(prev).resolve() != ws.resolve():
        out.append(f"⚠ 前のワークスペース {prev} から切り替えました（前のデータはそのまま残っています。要るものは移してください）")
    if UNIT.exists():
        m = re.search(r"^Environment=BRIDGE_HOME=(.+)$", UNIT.read_text(encoding="utf-8"), re.M)
        if not m or Path(m.group(1).strip()).resolve() != ws.resolve():
            r = subprocess.run(["bash", str(app / "tools" / "autostart.sh"), "install"], env={**os.environ, "BRIDGE_HOME": str(ws)},
                               capture_output=True, text=True, timeout=120)
            out.append("自動起動（bridge-serve）をこのワークスペースに付け替えました" if r.returncode == 0
                       else f"⚠ 自動起動を付け替えられませんでした。BRIDGE_HOME={ws} bash tools/autostart.sh install を実行してください")
    if sys.platform == "darwin":
        import autostart_mac
        prev_ws = autostart_mac.installed_workspace()
        if prev_ws and prev_ws.resolve() != ws.resolve():
            r = subprocess.run([sys.executable, str(app / "tools" / "autostart_mac.py"), "install"], env={**os.environ, "BRIDGE_HOME": str(ws)},
                               capture_output=True, text=True, timeout=120)
            out.append("自動起動（launchd）をこのワークスペースに付け替えました" if r.returncode == 0
                       else f"⚠ 自動起動を付け替えられませんでした。BRIDGE_HOME={ws} bash tools/autostart.sh install を実行してください")
    out.append("次: serve を起動（または起動し直し）→ `python3 tools/tasks.py pcsync now` → 片方でタスクを変えて、もう片方に数分で届くか確かめる")
    return out
