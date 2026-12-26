"""draw.io の図を PNG にする（AI が描いた図を自分の目で見直すため。tasks.py drawio png）。

この PC の Chrome か Edge を画面を出さずに動かし、資料の画面と同じ表示用ライブラリ（app/vendor/drawio-viewer.min.js）で描いて
スクリーンショットを撮る。図の中身はこの PC の中だけで扱う（標準のアイコン〔AWS・Azure など〕の絵だけは diagrams.net から読む）。
"""
from __future__ import annotations

import ctypes
import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path
from urllib.parse import quote

CORE = Path(__file__).resolve().parent.parent
VIEWER = CORE / "app" / "vendor" / "drawio-viewer.min.js"
BORDER = 30
LABEL_SLACK = 50   # 図形の下に出る文字の分
MAX_SIDE = 6000


def browser() -> str | None:
    """Locate Chrome, Edge or Chromium, including per-user Windows installs."""
    local = os.environ.get("LOCALAPPDATA") or ""
    cands = [
        "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
        "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
        "/Applications/Chromium.app/Contents/MacOS/Chromium",
        "/mnt/c/Program Files/Google/Chrome/Application/chrome.exe",
        "/mnt/c/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
        "/mnt/c/Program Files/Microsoft/Edge/Application/msedge.exe",
        r"C:\Program Files\Google\Chrome\Application\chrome.exe",
        r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
        os.path.join(local, r"Google\Chrome\Application\chrome.exe") if local else "",   # installed for one user
        r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
        os.path.join(local, r"Microsoft\Edge\Application\msedge.exe") if local else "",
    ]
    for c in cands:
        if c and Path(c).is_file():
            return c
    for name in ("google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "microsoft-edge"):
        p = shutil.which(name)
        if p:
            return p
    return None


def nested() -> bool:
    """macOS already limits this process (the AI's commands, and every chat while the books are protected). Those limits
    also hold for what it starts, but Chromium cannot add its own inside them and stops at once with signal 5."""
    if sys.platform != "darwin":
        return False
    try:
        return ctypes.CDLL(None).sandbox_check(os.getpid(), None, 0) == 1
    except (AttributeError, OSError):
        return False


def headless(exe: str, profile: Path) -> list[str]:
    """The start of a command that draws a page without a window, in a profile of its own."""
    return [exe, "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check",
            f"--user-data-dir={for_browser(exe, profile)[0]}", *(["--no-sandbox"] if nested() else [])]


def for_browser(exe: str, path: Path) -> tuple[str, str]:
    """(path, URL) as the browser sees them. From WSL, the Windows browser needs Windows paths."""
    if sys.platform.startswith("linux") and exe.startswith("/mnt/"):
        win = subprocess.run(["wslpath", "-w", str(path)], capture_output=True, text=True, check=True).stdout.strip()
        location = quote(win.replace("\\", "/"), safe="/:")
        return win, ("file:" if location.startswith("//") else "file:///") + location
    return str(path), path.as_uri()


def bounds(model_xml: str) -> tuple[float, float, float, float]:
    """ページの図形が収まる範囲（左・上・右・下）。枠の中の図形は枠の位置を足して数える"""
    import xml.etree.ElementTree as ET
    cells = {}
    for c in ET.fromstring(model_xml).iter("mxCell"):
        g = c.find("mxGeometry")
        cid = c.get("id")
        if cid is None:   # object・UserObject に包まれた mxCell は、包んだ側の id
            continue
        cells[cid] = (c, g)
    for o in ET.fromstring(model_xml).iter():
        if o.tag in ("object", "UserObject") and o.get("id"):
            c = o.find("mxCell")
            if c is not None:
                cells[o.get("id")] = (c, c.find("mxGeometry"))

    def origin(cid, depth=0):
        c, g = cells.get(cid, (None, None))
        if c is None or depth > 20 or g is None or c.get("vertex") != "1":
            return 0.0, 0.0
        px, py = origin(c.get("parent"), depth + 1)
        return px + float(g.get("x") or 0), py + float(g.get("y") or 0)
    xs, ys = [], []
    for cid, (c, g) in cells.items():
        if g is None:
            continue
        if c.get("vertex") == "1":
            x, y = origin(cid)
            xs += [x, x + float(g.get("width") or 0)]
            ys += [y, y + float(g.get("height") or 0)]
        for p in g.iter("mxPoint"):   # 線の折れ点・端
            px, py = origin(c.get("parent"))
            xs.append(px + float(p.get("x") or 0))
            ys.append(py + float(p.get("y") or 0))
    if not xs:
        return 0, 0, 400, 300
    return min(xs), min(ys), max(xs), max(ys)


def render(xml: str, out: Path, page: int = 0, scale: float = 1.0, timeout: int = 60) -> dict:
    """図の page 番目のページを PNG にする。{out, width, height, page, pages}"""
    import drawio
    pages = drawio._diagram_models(xml)
    if not pages:
        raise ValueError("ページ（<diagram>）がありません")
    if not 0 <= page < len(pages):
        raise ValueError(f"ページは 0〜{len(pages) - 1} です")
    exe = browser()
    if not exe:
        raise RuntimeError("Chrome か Edge が見つかりません（画像にするのに使います）")
    if not VIEWER.exists():
        raise RuntimeError(f"表示用ライブラリがありません: {VIEWER}（python3 tools/deps.py fetch drawio）")
    x0, y0, x1, y1 = bounds(pages[page][1])
    w = int(min(MAX_SIDE, x1 - x0 + 2 * BORDER + 20))
    h = int(min(MAX_SIDE, y1 - y0 + 2 * BORDER + LABEL_SLACK))
    cfg = {"xml": xml, "page": page, "toolbar": None, "nav": False, "resize": False, "center": False, "border": BORDER, "lightbox": False, "dark-mode": "off"}
    with tempfile.TemporaryDirectory(prefix="drawio-png-") as tmp:
        t = Path(tmp)
        shutil.copyfile(VIEWER, t / "viewer.js")
        (t / "page.html").write_text(
            "<!doctype html><html><head><meta charset='utf-8'><style>html,body{margin:0;background:#fff}</style></head><body>"
            f"<div id='g' class='mxgraph' style='width:{w}px'></div><script src='viewer.js'></script><script>"
            f"var el=document.getElementById('g');el.setAttribute('data-mxgraph',JSON.stringify({json.dumps(cfg, ensure_ascii=False)}));"
            "GraphViewer.createViewerForElement(el);</script></body></html>", encoding="utf-8")
        args = [*headless(exe, t / "profile"), f"--window-size={w},{h}", f"--force-device-scale-factor={scale}",
                "--virtual-time-budget=15000", "--allow-file-access-from-files", f"--screenshot={for_browser(exe, t / 'shot.png')[0]}", for_browser(exe, t / "page.html")[1]]
        r = subprocess.run(args, capture_output=True, text=True, timeout=timeout, env={**os.environ})
        shot = t / "shot.png"
        if not shot.exists():
            raise RuntimeError("画像にできませんでした: " + (r.stderr.strip().splitlines() or ["（理由不明）"])[-1][:300])
        out.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(shot, out)
    return {"out": str(out), "width": w, "height": h, "page": page, "pages": len(pages), "name": pages[page][0]}


def default_out(f: Path, page: int) -> Path:
    """既定の置き場: 一時フォルダ（図のフォルダを散らかさない。サンドボックスの中でも書ける）"""
    base = Path(os.environ.get("TMPDIR") or tempfile.gettempdir()) / "dayshirube-drawio"
    import drawio
    return base / f"{drawio.title(f)}{'' if page == 0 else f'-p{page + 1}'}.png"
