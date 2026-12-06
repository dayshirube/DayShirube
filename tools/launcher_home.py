"""ランチャーのホーム（いま・セット・すべて）を支える: Mac での起動、使った回数、追加の候補。

- 使った回数: ワークスペースの .bridge/launcher_usage.json（生成物）に {キー: {n, last}}。キーは項目の id か "link:<大枠>:<番号>"。
- Mac: アプリは /Applications などの .app を名前で探して `open` で開く（Windows の AppID を書いた項目も、名前が合えば開く）。
- 自動で並べる: よく使う仕事のアプリ（KNOWN）のうち、この PC に入っていて、まだランチャーに無いもの。id は auto-<名前>。
  画面で隠したものは .bridge/launcher_auto.json の hidden に残す。起動の対象は、サーバーがこの PC から見つけたものだけ。
- Mac のアイコン: .app の Info.plist の CFBundleIconFile（.icns）を sips で PNG にする。
"""
from __future__ import annotations

import datetime as dt
import json
import os
import plistlib
import re
import shutil
import sys
import threading
import time
from pathlib import Path

IS_MAC = sys.platform == "darwin"
_LOCK = threading.Lock()
_APPS: dict = {"at": 0.0, "apps": None}
TTL = 600

# 候補に出す仕事のアプリ（名前に含まれる語 → アイコン）。Mac・Windows の表示名どちらにも当たる語にする
KNOWN = [("teams", "chat"), ("outlook", "mail"), ("slack", "chat"), ("zoom", "chat"), ("webex", "chat"), ("notion", "note"),
         ("onenote", "note"), ("obsidian", "note"), ("word", "file"), ("excel", "sheet"), ("powerpoint", "file"),
         ("visual studio code", "code"), ("cursor", "code"), ("figma", "globe"), ("discord", "chat"), ("line", "chat"),
         ("chatgpt", "chat"), ("claude", "chat"), ("1password", "link"), ("terminal", "code"), ("iterm", "code")]


# ---------- 使った回数 ----------
def _usage_file(gen: Path) -> Path:
    return gen / "launcher_usage.json"


def load_usage(gen: Path) -> dict:
    try:
        return json.loads(_usage_file(gen).read_text(encoding="utf-8"))
    except Exception:
        return {}


def record(gen: Path, key: str) -> None:
    with _LOCK:
        u = load_usage(gen)
        o = u.get(key) or {}
        u[key] = {"n": int(o.get("n") or 0) + 1, "last": dt.datetime.now().isoformat(timespec="seconds")}
        gen.mkdir(parents=True, exist_ok=True)
        tmp = _usage_file(gen).with_suffix(".tmp")
        tmp.write_text(json.dumps(u, ensure_ascii=False), encoding="utf-8")
        tmp.replace(_usage_file(gen))


# ---------- Mac のアプリ ----------
def mac_apps() -> list[dict]:
    """[{name, path, version}]。/Applications・~/Applications・/System/Applications（とその1段下）の .app。10分覚えておく"""
    with _LOCK:
        if _APPS["apps"] is not None and time.time() - _APPS["at"] < TTL:
            return _APPS["apps"]
    out, seen = [], set()
    for root in (Path("/Applications"), Path.home() / "Applications", Path("/System/Applications")):
        if not root.is_dir():
            continue
        cands = []
        for p in sorted(root.iterdir()):
            if p.suffix == ".app":
                cands.append(p)
            elif p.is_dir() and not p.name.startswith("."):
                cands += [q for q in sorted(p.iterdir()) if q.suffix == ".app"] if os.access(p, os.R_OK) else []
        for p in cands:
            try:
                with (p / "Contents" / "Info.plist").open("rb") as f:
                    info = plistlib.load(f)
            except Exception:
                info = {}
            name = str(info.get("CFBundleDisplayName") or info.get("CFBundleName") or p.stem) if isinstance(info, dict) else p.stem
            if p.stem.lower() in seen:
                continue
            seen.add(p.stem.lower())
            out.append({"name": p.stem, "label": name, "path": str(p), "version": str(info.get("CFBundleShortVersionString") or "") if isinstance(info, dict) else ""})
    with _LOCK:
        _APPS.update(at=time.time(), apps=out)
    return out


def resolve_mac_app(item: dict) -> str | None:
    """項目に合う .app のパス。target が .app ならそれ、そうでなければ mac: の名前か、表示名で探す"""
    t = str(item.get("target") or "")
    if t.endswith(".app") and Path(t).is_dir():
        return t
    want = str(item.get("mac") or item.get("title") or "").strip().lower()
    if not want:
        return None
    apps = mac_apps()
    for test in (lambda n: n == want, lambda n: n == "microsoft " + want, lambda n: re.search(r"\b" + re.escape(want) + r"\b", n)):
        hit = next((a for a in apps if test(a["name"].lower()) or test(a["label"].lower())), None)
        if hit:
            return hit["path"]
    return None


def chrome_app() -> str | None:
    for p in ("/Applications/Google Chrome.app", str(Path.home() / "Applications/Google Chrome.app")):
        if Path(p).is_dir():
            return p
    return None


def mac_argv(kind: str, target: str, item: dict | None = None, profile: str = "") -> list[str]:
    """Mac で開くコマンド。kind: url / app / open"""
    opener = shutil.which("open") or "/usr/bin/open"
    if kind == "url":
        if not re.match(r"^https?://", target):
            raise ValueError("url は http(s) のみ")
        ch = chrome_app()
        if ch and profile:
            return [opener, "-na", ch, "--args", f"--profile-directory={profile}", target]
        return [opener, "-a", ch, target] if ch else [opener, target]
    if kind == "app":
        p = resolve_mac_app(item or {"target": target})
        if not p:
            raise ValueError(f"この Mac にアプリが見つかりません: {(item or {}).get('title') or target}")
        return [opener, p]
    if kind == "open":
        if not Path(target).exists():
            raise ValueError(f"パスが存在しません: {target}")
        return [opener, target]
    if kind == "link":   # onenote: など、Mac の既定のアプリに任せるリンク
        return [opener, target]
    raise ValueError("Mac では開けない種類です（url・app・open）")


def mac_icon(app_path: str, out_png: Path, px: int = 64) -> bool:
    """.app のアイコン（.icns）を PNG にする。Assets.car だけのアプリは取れない（False）"""
    import subprocess
    app = Path(app_path)
    try:
        with (app / "Contents" / "Info.plist").open("rb") as f:
            info = plistlib.load(f)
    except Exception:
        return False
    res = app / "Contents" / "Resources"
    names = [str(info.get("CFBundleIconFile") or ""), str(info.get("CFBundleIconName") or ""), "AppIcon", app.stem]
    icns = next((res / (n if n.endswith(".icns") else n + ".icns") for n in names if n and (res / (n if n.endswith(".icns") else n + ".icns")).is_file()), None)
    if not icns:
        icns = next(iter(sorted(res.glob("*.icns"))), None) if res.is_dir() else None
    if not icns:
        return False
    out_png.parent.mkdir(parents=True, exist_ok=True)
    r = subprocess.run(["/usr/bin/sips", "-s", "format", "png", "-Z", str(px), str(icns), "--out", str(out_png)], capture_output=True, timeout=30)
    return r.returncode == 0 and out_png.is_file()


def mac_missing(items: list[dict]) -> list[str]:
    return [i["id"] for i in items if i.get("kind") == "app" and not resolve_mac_app(i)]


def mac_versions(items: list[dict]) -> dict:
    by_path = {a["path"]: a for a in mac_apps()}
    res = {}
    for i in items:
        if i.get("kind") != "app" or i.get("version") is False:
            continue
        p = resolve_mac_app(i)
        v = (by_path.get(p) or {}).get("version") if p else ""
        res[i["id"]] = {"version": v} if v else {"error": "not found"}
    return res


# ---------- 自動で並べるアプリ ----------
def _auto_file(gen: Path) -> Path:
    return gen / "launcher_auto.json"


def auto_hidden(gen: Path) -> list[str]:
    try:
        return list(json.loads(_auto_file(gen).read_text(encoding="utf-8")).get("hidden") or [])
    except Exception:
        return []


def set_auto_hidden(gen: Path, item_id: str, hide: bool) -> None:
    if not re.match(r"^auto-[\w.\-]+$", item_id):
        raise ValueError("自動で並べた項目ではありません")
    h = [x for x in auto_hidden(gen) if x != item_id] + ([item_id] if hide else [])
    gen.mkdir(parents=True, exist_ok=True)
    _auto_file(gen).write_text(json.dumps({"hidden": h}, ensure_ascii=False), encoding="utf-8")


def auto_items(items: list[dict], gen: Path, include_hidden: bool = False) -> list[dict]:
    """この PC に入っている仕事のアプリのうち、まだ登録していないもの。ランチャーの項目の形（auto: true）"""
    hidden = set(auto_hidden(gen))
    out = []
    for s in suggestions(items, limit=40):
        iid = "auto-" + re.sub(r"[^a-z0-9]+", "-", s["title"].lower()).strip("-")
        if include_hidden or iid not in hidden:
            out.append({"id": iid, "title": s["title"], "kind": "app", "target": s["target"], "icon": s["icon"], "auto": True, **({"hidden": True} if iid in hidden else {})})
    return out


def suggestions(items: list[dict], limit: int = 8) -> list[dict]:
    """よく使う仕事のアプリのうち、この PC に入っていて、まだ登録していないもの。[{title, kind, target, icon}]"""
    def icon_of(name: str) -> str | None:
        n = name.lower()
        return next((ic for k, ic in KNOWN if re.search(r"\b" + re.escape(k) + r"\b", n)), None)
    res = []
    try:
        if IS_MAC:
            have = {resolve_mac_app(i) for i in items if i.get("kind") == "app"} | {str(i.get("target")) for i in items}
            for a in mac_apps():
                ic = icon_of(a["name"])
                if ic and a["path"] not in have and not a["path"].startswith("/System/"):
                    res.append({"title": a["name"].removeprefix("Microsoft "), "kind": "app", "target": a["path"], "icon": ic})
        else:
            import launcher_apps
            have = {str(i.get("target")) for i in items}
            for a in launcher_apps.start_apps():
                ic = icon_of(a["name"])
                if ic and a["appid"] not in have and not re.search(r"uninstall|アンインストール|help|readme", a["name"], re.I):
                    res.append({"title": a["name"].removeprefix("Microsoft "), "kind": "app", "target": a["appid"], "icon": ic})
    except Exception:
        return []
    titles = {str(i.get("title") or "").lower() for i in items}
    seen, out = set(), []
    for s in res:
        k = s["title"].lower()
        if k in seen or k in titles:
            continue
        seen.add(k)
        out.append(s)
    return out[:limit]
