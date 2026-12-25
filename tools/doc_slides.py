"""資料（Markdown）からスライドの素材を用意する（tasks.py doc slides）。

AI がスライド（.pptx）を組む前の、決まった作業だけをここでする:
  - 資料を見出し（##）ごとに分け、本文・箇条書き・表・埋め込みを slides.json に書く
  - 埋め込みを、スライドに貼れる画像にする（余白は切る）
      SVG     → SVG のまま使える。SVG を読めないアプリ向けの PNG も作る
      draw.io → 2倍の PNG（tools/drawio_png.py）
      Mermaid → PNG（元の文も残す。流れ図はスライドの図形で作り直すとよい）
      HTML    → 見た目の PNG（動きは載らない。中のデータからカード・表に作り直すとよい）
      PNG・JPEG など → そのまま写す
どう組むか（図形で作り直す・並べ方）は AI が決める。この PC の Chrome か Edge を画面を出さずに使い、中身は外に出さない。
"""
from __future__ import annotations

import json
import os
import re
import shutil
import struct
import subprocess
import tempfile
import zlib
from pathlib import Path

CORE = Path(__file__).resolve().parent.parent
MERMAID = CORE / "app" / "vendor" / "mermaid.min.js"
FONT = '-apple-system, "Hiragino Sans", "Yu Gothic UI", "Meiryo", sans-serif'
IMG_EXT = {".png", ".jpg", ".jpeg", ".gif", ".webp"}


# ---- PNG の余白を切る（標準ライブラリだけで） ----

def _png_read(data: bytes) -> tuple[int, int, int, list[bytearray]]:
    """8bit の RGB・RGBA の PNG を (幅, 高さ, 1画素のバイト数, 行) にする"""
    if data[:8] != b"\x89PNG\r\n\x1a\n":
        raise ValueError("PNG ではありません")
    pos, idat, w = 8, b"", 0
    while pos < len(data):
        n, typ = struct.unpack(">I4s", data[pos:pos + 8])
        body = data[pos + 8:pos + 8 + n]
        if typ == b"IHDR":
            w, h, depth, ctype, _, _, inter = struct.unpack(">IIBBBBB", body)
            if depth != 8 or ctype not in (2, 6) or inter:
                raise ValueError("8bit の RGB・RGBA だけ扱えます")
            bpp = 3 if ctype == 2 else 4
        elif typ == b"IDAT":
            idat += body
        pos += 12 + n
    raw, stride, rows, prev = zlib.decompress(idat), w * bpp, [], bytearray(w * bpp)
    for y in range(h):
        f, line = raw[y * (stride + 1)], bytearray(raw[y * (stride + 1) + 1:(y + 1) * (stride + 1)])
        if f == 1:
            for i in range(bpp, stride):
                line[i] = (line[i] + line[i - bpp]) & 255
        elif f == 2:
            line = bytearray((a + b) & 255 for a, b in zip(line, prev))
        elif f == 3:
            for i in range(stride):
                line[i] = (line[i] + ((line[i - bpp] if i >= bpp else 0) + prev[i]) // 2) & 255
        elif f == 4:
            for i in range(stride):
                a = line[i - bpp] if i >= bpp else 0
                b, c = prev[i], prev[i - bpp] if i >= bpp else 0
                p = a + b - c
                pa, pb, pc = abs(p - a), abs(p - b), abs(p - c)
                line[i] = (line[i] + (a if pa <= pb and pa <= pc else b if pb <= pc else c)) & 255
        rows.append(line)
        prev = line
    return w, h, bpp, rows


def _png_write(w: int, h: int, bpp: int, rows: list[bytes]) -> bytes:
    def chunk(t: bytes, b: bytes) -> bytes:
        return struct.pack(">I", len(b)) + t + b + struct.pack(">I", zlib.crc32(t + b) & 0xFFFFFFFF)
    ihdr = struct.pack(">IIBBBBB", w, h, 8, 2 if bpp == 3 else 6, 0, 0, 0)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", zlib.compress(b"".join(b"\x00" + r for r in rows), 6)) + chunk(b"IEND", b"")


def trim(path: Path, pad: int = 12) -> tuple[int, int]:
    """白（か透明）の余白を切って、周りに pad 画素だけ残す。切ったあとの (幅, 高さ)"""
    w, h, bpp, rows = _png_read(path.read_bytes())
    white = bytes([255] * bpp) if bpp == 3 else None

    def blank_row(r: bytearray) -> bool:
        if white:
            return r == white * w
        return all(r[i + 3] == 0 or r[i:i + 3] == b"\xff\xff\xff" for i in range(0, len(r), 4))
    top = next((y for y in range(h) if not blank_row(rows[y])), 0)
    bot = next((y for y in range(h - 1, -1, -1) if not blank_row(rows[y])), h - 1)
    left, right = w, 0
    for y in range(top, bot + 1):
        r = rows[y]
        for x in range(w):
            px = r[x * bpp:(x + 1) * bpp]
            if (white and px != white) or (not white and px[3] != 0 and px[:3] != b"\xff\xff\xff"):
                left = min(left, x)
                break
        for x in range(w - 1, left - 1, -1):
            px = r[x * bpp:(x + 1) * bpp]
            if (white and px != white) or (not white and px[3] != 0 and px[:3] != b"\xff\xff\xff"):
                right = max(right, x)
                break
    if right < left:
        return w, h
    x0, y0, x1, y1 = max(0, left - pad), max(0, top - pad), min(w - 1, right + pad), min(h - 1, bot + pad)
    out = [bytes(rows[y][x0 * bpp:(x1 + 1) * bpp]) for y in range(y0, y1 + 1)]
    path.write_bytes(_png_write(x1 - x0 + 1, y1 - y0 + 1, bpp, out))
    return x1 - x0 + 1, y1 - y0 + 1


# ---- ブラウザで画像にする ----

def _shot(page: Path, out: Path, w: int, h: int, scale: float, timeout: int = 60) -> None:
    import drawio_png
    exe = drawio_png.browser()
    if not exe:
        raise RuntimeError("Chrome か Edge が見つかりません（画像にするのに使います）")
    with tempfile.TemporaryDirectory(prefix="doc-slides-") as tmp:
        t = Path(tmp)
        args = [exe, "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check",
                f"--user-data-dir={drawio_png.for_browser(exe, t / 'profile')[0]}", f"--window-size={w},{h}", f"--force-device-scale-factor={scale}",
                "--virtual-time-budget=15000", "--allow-file-access-from-files", f"--screenshot={drawio_png.for_browser(exe, t / 'shot.png')[0]}", drawio_png.for_browser(exe, page)[1]]
        r = subprocess.run(args, capture_output=True, text=True, timeout=timeout, env={**os.environ})
        if not (t / "shot.png").exists():
            raise RuntimeError("画像にできませんでした: " + (r.stderr.strip().splitlines() or ["（理由不明）"])[-1][:300])
        out.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(t / "shot.png", out)


def svg_size(text: str) -> tuple[int, int]:
    m = re.search(r"<svg\b[^>]*>", text, re.S)
    tag = m.group(0) if m else ""
    num = lambda k: (re.search(rf'\b{k}="([\d.]+)(?:px)?"', tag) or [None, None])[1]
    w, h = num("width"), num("height")
    if w and h:
        return int(float(w)), int(float(h))
    vb = re.search(r'viewBox="[\d.\-]+[ ,]+[\d.\-]+[ ,]+([\d.]+)[ ,]+([\d.]+)"', tag)
    return (int(float(vb.group(1))), int(float(vb.group(2)))) if vb else (800, 450)


def render_svg(src: Path, out: Path) -> dict:
    w, h = svg_size(src.read_text(encoding="utf-8", errors="replace"))
    _shot(src, out, w, h, 3)
    return {"w": w, "h": h}


def render_drawio(src: Path, out: Path) -> dict:
    import drawio_png
    drawio_png.render(src.read_text(encoding="utf-8"), out, scale=2)
    return {}


def render_mermaid(code: str, out: Path) -> dict:
    if not MERMAID.exists():
        raise RuntimeError(f"表示用ライブラリがありません: {MERMAID}")
    with tempfile.TemporaryDirectory(prefix="doc-slides-mm-") as tmp:
        t = Path(tmp)
        shutil.copyfile(MERMAID, t / "mermaid.js")
        esc = code.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
        (t / "page.html").write_text(
            f"<!doctype html><html><head><meta charset='utf-8'><style>html,body{{margin:0;background:#fff;font-family:{FONT}}}</style></head>"
            f"<body><pre class='mermaid'>{esc}</pre><script src='mermaid.js'></script>"
            f"<script>mermaid.initialize({{startOnLoad:true,theme:'default',fontFamily:{json.dumps(FONT)}}});</script></body></html>",
            encoding="utf-8")
        _shot(t / "page.html", out, 1400, 2000, 2)
    return {}


def render_html(src: Path, out: Path, height: int) -> dict:
    _shot(src, out, 960, max(200, height), 2)
    return {}


# ---- Markdown を見出しごとに分ける ----

IMG_RE = re.compile(r'!\[([^\]]*)\]\(\s*<?([^)\s>]+)>?(?:\s+"([^"]*)")?\s*\)')


def parse(md: str) -> dict:
    """{title, intro: 節, sections: [節]}。節 = {heading, text, bullets, tables, embeds}"""
    title, cur, sections = "", None, []

    def new(heading: str) -> dict:
        return {"heading": heading, "text": [], "bullets": [], "tables": [], "embeds": []}
    intro = new("")
    cur = intro
    lines, i, table = md.splitlines(), 0, None
    while i < len(lines):
        ln = lines[i]
        s = ln.strip()
        if s.startswith("```"):
            lang = s[3:].strip().lower()
            j = i + 1
            while j < len(lines) and not lines[j].strip().startswith("```"):
                j += 1
            body = "\n".join(lines[i + 1:j])
            if lang == "mermaid":
                cur["embeds"].append({"kind": "mermaid", "code": body})
            else:
                cur["text"].append({"code": body, "lang": lang})
            i = j + 1
            continue
        if s.startswith("|"):
            cells = [c.strip() for c in s.strip("|").split("|")]
            if table is None:
                table = []
                cur["tables"].append(table)
            if not all(re.fullmatch(r":?-{2,}:?", c) for c in cells):
                table.append(cells)
            i += 1
            continue
        table = None
        if s.startswith("# ") and not title:
            title = s[2:].strip()
        elif re.match(r"#{2,3} ", s):
            cur = new(re.sub(r"^#+\s*", "", s))
            sections.append(cur)
        elif IMG_RE.search(s):
            for alt, src, extra in IMG_RE.findall(s):
                cur["embeds"].append({"alt": alt, "src": src, "extra": extra})
        elif re.match(r"([-*+]|\d+[.)])\s+", s):
            depth = (len(ln) - len(ln.lstrip())) // 2
            cur["bullets"].append({"text": re.sub(r"^([-*+]|\d+[.)])\s+", "", s), "depth": depth})
        elif s.startswith(">") or not s or re.match(r"</?[a-zA-Z][^>]*>.*$", s):
            pass   # 引用（更新日など）・空行・HTML の行はスライドに使わない
        else:
            cur["text"].append(s)
        i += 1
    return {"title": title, "intro": intro, "sections": sections}


# ---- まとめ ----

HINT = {
    "svg": "SVG のまま貼る（png は SVG を読めないアプリ向けの代わり絵）",
    "drawio": "PNG を貼る。横長なら横幅いっぱいに置き、横に表を並べない（文字が小さくなる）",
    "mermaid": "流れ図は、スライドの図形（角丸の四角と矢印）で作り直すと直せて読みやすい。PNG は見本・代わり",
    "html": "動き（絞り込みなど）は載らない。中のデータを読んで、カード・表に作り直すとよい。PNG は見た目の見本",
    "image": "そのまま貼る",
}


def build(doc: Path, out: Path) -> dict:
    md = doc.read_text(encoding="utf-8")
    outline = parse(md)
    media = out / "media"
    if media.exists():
        shutil.rmtree(media)
    media.mkdir(parents=True)
    n, problems = 0, []
    for sec in [outline["intro"]] + outline["sections"]:
        for e in sec["embeds"]:
            n += 1
            try:
                if e.get("kind") == "mermaid":
                    png = media / f"{n:02d}_mermaid.png"
                    render_mermaid(e["code"], png)
                else:
                    src = (doc.parent / e["src"]).resolve()
                    e["path"] = str(src)
                    if not src.exists():
                        raise RuntimeError(f"ありません: {e['src']}")
                    ext = src.suffix.lower()
                    png = media / f"{n:02d}_{src.stem}.png"
                    if ext == ".svg":
                        e["kind"] = "svg"
                        e.update(render_svg(src, png))
                        shutil.copyfile(src, media / f"{n:02d}_{src.name}")
                        e["svg"] = str(media / f"{n:02d}_{src.name}")
                    elif ext == ".drawio":
                        e["kind"] = "drawio"
                        render_drawio(src, png)
                    elif ext in (".html", ".htm"):
                        e["kind"] = "html"
                        render_html(src, png, int(e["extra"]) if (e.get("extra") or "").isdigit() else 600)
                    elif ext in IMG_EXT:
                        e["kind"] = "image"
                        png = media / f"{n:02d}_{src.name}"
                        shutil.copyfile(src, png)
                    else:
                        raise RuntimeError(f"この形はスライドの素材にしません: {src.name}")
                if png.suffix == ".png" and e["kind"] != "image":
                    e["pw"], e["ph"] = trim(png)
                e["png"] = str(png)
                e["hint"] = HINT.get(e["kind"], "")
            except (RuntimeError, ValueError, OSError, subprocess.TimeoutExpired) as ex:
                e["error"] = str(ex)
                problems.append(f"{e.get('src') or e.get('kind')}: {ex}")
            e.pop("extra", None)
    outline["source"] = str(doc)
    (out / "slides.json").write_text(json.dumps(outline, ensure_ascii=False, indent=1), encoding="utf-8")
    return {"out": str(out), "embeds": n, "sections": len(outline["sections"]), "problems": problems, "outline": outline}


def default_out(doc: Path) -> Path:
    """既定の置き場: 一時フォルダ（資料のフォルダを散らかさない。サンドボックスの中でも書ける）"""
    return Path(os.environ.get("TMPDIR") or tempfile.gettempdir()) / "dayshirube-doc-slides" / doc.stem


def cli(args: list[str]) -> int:
    """tasks.py doc slides <資料.md> [--out フォルダ]"""
    if len(args) < 1:
        print("使い方: tasks.py doc slides <資料.md> [--out フォルダ]")
        return 2
    doc = Path(args[0]).expanduser().resolve()
    if not doc.exists():
        print(f"ありません: {doc}"); return 1
    out = Path(args[args.index("--out") + 1]).expanduser().resolve() if "--out" in args and args.index("--out") + 1 < len(args) else default_out(doc)
    r = build(doc, out)
    o = r["outline"]
    print(f"{o['title'] or doc.stem}: 見出し {r['sections']}・埋め込み {r['embeds']}")
    for sec in [o["intro"]] + o["sections"]:
        for e in sec["embeds"]:
            if e.get("png"):
                size = f"{e['pw']}x{e['ph']}" if e.get("pw") else ""
                print(f"  [{sec['heading'] or '冒頭'}] {e['kind']}: {e['png']} {size}")
    print(f"骨組み: {out / 'slides.json'}（スライドの組み方は pptx スキルと pptx-mac スキル）")
    for p in r["problems"]:
        print("問題: " + p)
    if r["problems"] and any("Chrome" in p or "画像にできません" in p for p in r["problems"]):
        print("（AI のサンドボックスの中ではブラウザが起動できないことがあります。そのときはサンドボックスの外で実行してください）")
    return 1 if r["problems"] else 0
