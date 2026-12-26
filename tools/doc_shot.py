"""資料（Markdown など）を、資料の画面で見えるとおりに PNG にする（tasks.py doc shot）。

AI が書いた資料の見た目（Mermaid・SVG・埋め込みの draw.io・HTML・表）を、自分で画像を見て確かめるため。
動いている編集モード（tasks.py serve）の画面を ?shot=<パス> で開き（app/js/features/doc-shot.js）、
この PC の Chrome か Edge を画面を出さずに動かして撮る。資料の中身はこの PC の中だけで扱う。
1回目で描き終わった高さと問題（描けない図・読めない画像）を受け取り、2回目でその高さの画像を撮る。
"""
from __future__ import annotations

import json
import os
import re
import subprocess
import tempfile
import urllib.parse
import urllib.request
from html import unescape
from pathlib import Path

DEFAULT_URL = "http://127.0.0.1:8765"
MAX_H = 16000


def _alive(url: str) -> bool:
    try:
        with urllib.request.urlopen(url + "/", timeout=3) as r:
            return r.status < 500
    except Exception:
        return False


def _chrome(exe: str, profile: Path, args: list[str], timeout: int) -> subprocess.CompletedProcess:
    import drawio_png
    base = [exe, "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check",
            f"--user-data-dir={drawio_png.for_browser(exe, profile)[0]}", "--virtual-time-budget=25000"]
    return subprocess.run(base + args, capture_output=True, text=True, timeout=timeout, env={**os.environ})


def _ready(url: str) -> tuple[str, str]:
    """(the browser, the address of the running screen)"""
    import drawio_png
    url = (url or os.environ.get("BRIDGE_URL") or DEFAULT_URL).rstrip("/")
    exe = drawio_png.browser()
    if not exe:
        raise RuntimeError("Chrome か Edge が見つかりません（画像にするのに使います）")
    if not _alive(url):
        raise RuntimeError(f"編集モード（tasks.py serve）が {url} で動いていません。起動するか --url で場所を指定してください")
    return exe, url


def _drawn(exe: str, profile: Path, page: str, width: int, timeout: int) -> dict:
    """Open the document once. What doc-shot.js reports when it is drawn."""
    r = _chrome(exe, profile, [f"--window-size={width},1000", "--dump-dom", page], timeout)
    m = re.search(r'<meta name="doc-shot" content="([^"]*)"', r.stdout)
    if not m:
        raise RuntimeError("資料を描き終わりませんでした（時間切れか、画面の読み込みに失敗）" + (": " + r.stderr.strip().splitlines()[-1][:200] if r.stderr.strip() else ""))
    return json.loads(unescape(m.group(1)))


def word(path: Path, overwrite: bool = False, url: str = "", timeout: int = 90) -> dict:
    """Save the Word file as the Word button of the screen does. {path, exists?, problems}"""
    exe, url = _ready(url)
    page = f"{url}/?shot={urllib.parse.quote(str(path))}&word={'overwrite' if overwrite else '1'}#/docs"
    with tempfile.TemporaryDirectory(prefix="doc-word-") as tmp:
        info = _drawn(exe, Path(tmp) / "p1", page, 1000, timeout)
    return {**(info.get("word") or {}), "problems": info.get("problems") or []}


def shot(path: Path, out: Path, width: int = 1000, url: str = "", scale: float = 1.0, timeout: int = 90) -> dict:
    """資料を PNG にする。{out, width, height, problems}"""
    import drawio_png
    exe, url = _ready(url)
    page = f"{url}/?shot={urllib.parse.quote(str(path))}#/docs"
    with tempfile.TemporaryDirectory(prefix="doc-shot-") as tmp:
        t = Path(tmp)
        # 1回目: 描き終わった高さと問題を受け取る
        info = _drawn(exe, t / "p1", page, width, timeout)
        h = max(200, min(MAX_H, int(info.get("height") or 0) + 4))
        # 2回目: その高さで撮る
        _chrome(exe, t / "p2", [f"--window-size={width},{h}", f"--force-device-scale-factor={scale}", f"--screenshot={drawio_png.for_browser(exe, t / 'shot.png')[0]}", page], timeout)
        if not (t / "shot.png").exists():
            raise RuntimeError("画像にできませんでした")
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_bytes((t / "shot.png").read_bytes())
    return {"out": str(out), "width": width, "height": h, "problems": info.get("problems") or [], "cut": int(info.get("height") or 0) > MAX_H}


def default_out(f: Path) -> Path:
    """既定の置き場: 一時フォルダ（資料のフォルダを散らかさない。サンドボックスの中でも書ける）"""
    return Path(os.environ.get("TMPDIR") or tempfile.gettempdir()) / "dayshirube-doc-shot" / (f.stem + ".png")


def cli_word(args: list[str]) -> int:
    """tasks.py doc word <document.md> [--overwrite] [--url http://127.0.0.1:8765]"""
    if not args or args[0].startswith("-"):
        print("使い方: tasks.py doc word <資料.md> [--overwrite] [--url http://127.0.0.1:8765]")
        return 2
    f = Path(args[0]).expanduser().resolve()
    if not f.exists():
        print(f"ありません: {f}"); return 1
    try:
        r = word(f, "--overwrite" in args, args[args.index("--url") + 1] if "--url" in args[:-1] else "")
    except (RuntimeError, ValueError, OSError, subprocess.TimeoutExpired) as ex:
        print(f"{ex}\n（AI のサンドボックスの中ではブラウザが起動できないことがあります。そのときはサンドボックスの外で実行してください）")
        return 1
    for p in r["problems"]:
        print("問題: " + p)
    if r.get("exists"):
        print(f"同じ名前の Word があります: {r['path']}（置き換えてよければ --overwrite）")
        return 1
    if r.get("path"):
        print(r["path"])
        if r.get("toc"):
            print("目次のページ番号は、Word で目次を右クリックして「フィールドの更新」を押すと入ります")
    return 1 if r["problems"] or not r.get("path") else 0


def cli(args: list[str]) -> int:
    """tasks.py doc shot <資料> [--out パス] [--width 1000] [--scale 2] [--url http://127.0.0.1:8765]"""
    if not args or args[0] != "shot" or len(args) < 2:
        print("使い方: tasks.py doc shot <資料のパス> [--out パス] [--width 1000] [--scale 2] [--url http://127.0.0.1:8765]")
        return 2
    opt = lambda k, d: args[args.index(k) + 1] if k in args and args.index(k) + 1 < len(args) else d
    f = Path(args[1]).expanduser().resolve()
    if not f.exists():
        print(f"ありません: {f}"); return 1
    out = Path(opt("--out", "")).expanduser().resolve() if "--out" in args else default_out(f)
    try:
        r = shot(f, out, int(opt("--width", "1000")), opt("--url", ""), float(opt("--scale", "1")))
    except (RuntimeError, ValueError, OSError, subprocess.TimeoutExpired) as ex:
        print(f"{ex}\n（AI のサンドボックスの中ではブラウザが起動できないことがあります。そのときはサンドボックスの外で実行してください）")
        return 1
    print(f"{r['out']}  （{r['width']}x{r['height']}{'・長いので途中まで' if r['cut'] else ''}）")
    for p in r["problems"]:
        print("問題: " + p)
    if not r["problems"]:
        print("問題なし（見た目は画像を開いて確かめる）")
    return 1 if r["problems"] else 0
