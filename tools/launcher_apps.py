"""ランチャー: Windows のスタートメニューのアプリを探す・試しに開く・登録したアプリが見つかるか調べる。

  python3 tools/launcher_apps.py search <語>   スタートメニューのアプリを名前で探す（AppID を調べる手間をなくす）。Mac は /Applications などの .app から探す（appid に .app のパス）

- 一覧は PowerShell の Get-StartApps（名前と AppID）。10分覚えておく。
- 試し起動（保存の前に開けるか確かめる）は、保存と同じ検査を通したものだけ。アプリはスタートメニューにある AppID だけ。
"""
from __future__ import annotations

import json
import re
import subprocess
import sys
import threading
import time
from pathlib import Path

from windows_host import CHROME, EXPLORER, POWERSHELL, windows_path
TTL = 600
_CACHE: dict = {"at": 0.0, "apps": None, "error": None}
_LOCK = threading.Lock()
APPID_RE = re.compile(r"^[\w.!\-{}\\ ]+$")


def start_apps(force: bool = False) -> list[dict]:
    """[{name, appid}]（名前順）。取れなければ例外。"""
    with _LOCK:
        if not force and _CACHE["apps"] is not None and time.time() - _CACHE["at"] < TTL:
            return _CACHE["apps"]
        if not Path(POWERSHELL).exists():
            raise RuntimeError("Windows の PowerShell が見つかりません")
        ps = "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; Get-StartApps | Select-Object Name, AppID | ConvertTo-Json -Compress"
        r = subprocess.run([POWERSHELL, "-NoProfile", "-NonInteractive", "-Command", ps], capture_output=True, timeout=60)
        if r.returncode:
            raise RuntimeError(r.stderr.decode("utf-8", "replace").strip()[:300] or "Get-StartApps に失敗しました")
        raw = json.loads(r.stdout.decode("utf-8", "replace") or "[]")
        raw = raw if isinstance(raw, list) else [raw]
        apps = sorted(({"name": str(a.get("Name") or ""), "appid": str(a.get("AppID") or "")} for a in raw if a.get("AppID")),
                      key=lambda a: a["name"].lower())
        _CACHE.update(at=time.time(), apps=apps, error=None)
        return apps


def search(q: str, limit: int = 30) -> list[dict]:
    words = [w for w in q.lower().split() if w]
    if sys.platform == "darwin":   # Mac: .app の一覧（launcher_home.mac_apps）。選ぶと .app のパスが入る
        import launcher_home
        apps = [{"name": a["label"] or a["name"], "appid": a["path"], "alt": a["name"]} for a in launcher_home.mac_apps()]
        hit = [a for a in apps if all(w in (a["name"] + " " + a["alt"]).lower() for w in words)] if words else apps
        hit.sort(key=lambda a: (0 if words and a["name"].lower().startswith(words[0]) else 1, a["name"].lower()))
        return [{"name": a["name"], "appid": a["appid"]} for a in hit[:limit]]
    apps = start_apps()
    hit = [a for a in apps if all(w in (a["name"] + " " + a["appid"]).lower() for w in words)] if words else apps
    # 名前が語で始まるものを先に
    hit.sort(key=lambda a: (0 if words and a["name"].lower().startswith(words[0]) else 1, a["name"].lower()))
    return hit[:limit]


def appid_known(appid: str) -> bool:
    return any(a["appid"] == appid for a in start_apps())


def missing_apps(items: list[dict]) -> list[str]:
    """登録したアプリ（kind: app）のうち、このPCのスタートメニューに無いものの id。調べられなければ空。"""
    try:
        ids = {a["appid"] for a in start_apps()}
    except Exception:
        return []
    return [i["id"] for i in items if i.get("kind") == "app" and str(i.get("target") or "") not in ids]


def try_launch(kind: str, target: str, profile: str = "", chrome: str = "") -> str:
    """保存する前に、開けるか試す。保存と同じ検査（＋アプリはスタートメニューにある AppID だけ）。"""
    target = (target or "").strip()
    if kind == "url":
        if not re.match(r"^https?://", target):
            raise ValueError("Web サイトは http:// か https:// で始めてください")
        chrome = chrome or CHROME
        if not Path(chrome).exists():
            raise ValueError(f"Chrome が見つかりません: {chrome}")
        argv = [chrome] + ([f"--profile-directory={profile}"] if profile else []) + [target]
    elif kind == "app":
        if not APPID_RE.match(target) or not appid_known(target):
            raise ValueError("スタートメニューに無い AppID です（上の検索から選んでください）")
        argv = [EXPLORER, "shell:AppsFolder\\" + target]
    elif kind == "open":
        if not Path(target).exists():
            raise ValueError(f"パスが存在しません: {target}")
        argv = [EXPLORER, windows_path(target)]
    else:
        raise ValueError("種類が不正です")
    subprocess.Popen(argv, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
    return target


if __name__ == "__main__":
    a = sys.argv[1:]
    if a[:1] == ["search"]:
        for x in search(" ".join(a[1:])):
            print(f"{x['name']}\t{x['appid']}")
    else:
        print(__doc__)
