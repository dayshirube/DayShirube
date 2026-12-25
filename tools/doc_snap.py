"""資料を Word にするときの画像づくり（tasks.py serve の /api/md の action: snap）。

Word には動く図・表を入れられないので、埋め込みの draw.io と HTML を、この PC の Chrome か Edge を画面を出さずに動かして PNG にする。
- draw.io: tasks.py drawio png と同じ描き方（tools/drawio_png.py）
- HTML: 印刷と同じく、ボタン・入力欄・.no-print を隠して撮る（高さは一度開いて測ってから）
中身はこの PC の中だけで扱う。パスの検査（登録フォルダの中か）は呼ぶ側（12_docs.py の doc_snap）で済ませる。
"""
from __future__ import annotations

import base64
import os
import subprocess
import tempfile
from pathlib import Path

HIDE = "<style>*{-webkit-print-color-adjust:exact;print-color-adjust:exact}button,input,select,textarea,.no-print{display:none!important}html,body{background:#fff}</style>"


def _png(data: bytes) -> dict:
    w, h = int.from_bytes(data[16:20], "big"), int.from_bytes(data[20:24], "big")
    return {"png": base64.b64encode(data).decode(), "w": w, "h": h}


def drawio(f: Path) -> dict:
    """draw.io の図（1ページ目）を PNG に（2倍の細かさ）"""
    import drawio as dw
    import drawio_png
    with tempfile.TemporaryDirectory(prefix="doc-snap-") as tmp:
        out = Path(tmp) / "d.png"
        drawio_png.render(dw._xml_of(f.read_bytes(), dw.is_svg(f)), out, 0, 2.0)
        return _png(out.read_bytes())


def html(f: Path, width: int = 690, height: int = 0, timeout: int = 60) -> dict:
    """HTML を、ボタンなどを隠して幅 width で PNG に（2倍の細かさ）。高さは同じ Chrome で一度開いて測る（画面側の height は測れなかったときの予備）。
    相対パスの画像・CSS はもとの場所から読む"""
    import re
    import drawio_png
    exe = drawio_png.browser()
    if not exe:
        raise RuntimeError("Chrome か Edge が見つかりません（画像にするのに使います）")
    width = max(200, min(2000, width))
    text = f.read_text(encoding="utf-8", errors="replace")
    # 高さ = 見えている要素のいちばん下 + 下の余白 16px（body の大きさは画面の高さに引きずられることがあるので使わない）
    measure = ("<script>addEventListener('load',()=>setTimeout(()=>{let y=0;for(const e of document.body.querySelectorAll('*')){"
               "const r=e.getBoundingClientRect();if(r.width&&r.height&&getComputedStyle(e).display!=='none')y=Math.max(y,r.bottom)}"
               "const m=document.createElement('meta');m.name='snap-h';m.content=Math.ceil(y+16);document.head.appendChild(m)},300))</script>")
    with tempfile.TemporaryDirectory(prefix="doc-snap-") as tmp:
        t = Path(tmp)
        page = t / "page.html"
        page.write_text(f'<base href="{drawio_png.for_browser(exe, f.parent)[1]}/">' + HIDE + measure + text, encoding="utf-8")
        base = [exe, "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check",
                f"--user-data-dir={drawio_png.for_browser(exe, t / 'profile')[0]}", "--virtual-time-budget=8000", "--allow-file-access-from-files"]
        r = subprocess.run(base + [f"--window-size={width},1000", "--dump-dom", drawio_png.for_browser(exe, page)[1]], capture_output=True, text=True, timeout=timeout, env={**os.environ})
        m = re.search(r'<meta name="snap-h" content="(\d+)"', r.stdout)
        h = int(m.group(1)) + 2 if m else (height or 420)
        h = max(80, min(8000, h))
        r = subprocess.run(base + [f"--window-size={width},{h}", "--force-device-scale-factor=2", f"--screenshot={drawio_png.for_browser(exe, t / 'shot.png')[0]}", drawio_png.for_browser(exe, page)[1]],
                           capture_output=True, text=True, timeout=timeout, env={**os.environ})
        shot = t / "shot.png"
        if not shot.exists():
            raise RuntimeError("画像にできませんでした: " + (r.stderr.strip().splitlines() or ["（理由不明）"])[-1][:300])
        return _png(shot.read_bytes())
