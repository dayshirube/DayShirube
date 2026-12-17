"""Draw the slides of a .pptx to PNG with the viewer the app already ships (app/vendor/pptx-renderer) and the
Chrome or Edge of this computer, without a window. Works on macOS, Windows, Linux and WSL; nothing is sent out.

The page starts with a magenta strip that turns green only after every slide is drawn, so a half-drawn or failed
page is reported instead of being kept as a thumbnail.
"""
from __future__ import annotations

import base64
import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path
from urllib.parse import quote

CORE = Path(__file__).resolve().parents[4]
sys.path.insert(0, str(CORE / "tools"))
from doc_slides import _png_read, _png_write
from drawio_png import browser

RENDERER = CORE / "app" / "vendor" / "pptx-renderer.browser.es.js"
W, H, STRIP = 1280, 720, 8
CHUNK = 4
# Fonts with the same role, for a font this computer does not have. Each entry is (regular, bold) local names.
GOTHIC = [("Meiryo UI", "Meiryo UI Bold"), ("Hiragino Sans W3", "Hiragino Sans W6"), ("HiraginoSans-W3", "HiraginoSans-W6"),
          ("Yu Gothic UI", "Yu Gothic UI Bold"), ("Yu Gothic", "Yu Gothic Bold"), ("Noto Sans CJK JP", "Noto Sans CJK JP Bold"),
          ("Noto Sans JP", "Noto Sans JP Bold"), ("IPAPGothic", "IPAPGothic"), ("Arial", "Arial Bold")]

PAGE = """<!doctype html><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' file:; style-src 'unsafe-inline'; img-src data: blob:; font-src data: blob:">
<style>
%(faces)s
html, body { margin: 0; background: #fff; }
#strip { height: %(strip)dpx; background: #f0f; } #strip.done { background: #0f0; }
.slide { position: relative; width: %(w)dpx; height: %(h)dpx; overflow: hidden; }
</style><div id="strip"></div><div id="out"></div><div id="work" style="width:%(w)dpx"></div>
<script src="deck.js"></script><script type="module">
import { PptxViewer, RECOMMENDED_ZIP_LIMITS } from "./renderer.js";
const bytes = Uint8Array.from(atob(window.DECK), (char) => char.charCodeAt(0));
let failed = 0;
const viewer = await PptxViewer.open(bytes.buffer, document.getElementById("work"), { zipLimits: RECOMMENDED_ZIP_LIMITS,
  externalMedia: "block", pdfjs: false, renderMode: "slide", onNodeError: () => { failed++; } });
document.getElementById("work").remove();
const scale = %(w)d / viewer.slideWidth;
const pending = [];
for (const [offset, index] of %(slides)s.entries()) {
  const box = document.createElement("div");
  box.className = "slide";
  document.getElementById("out").append(box);
  const handle = viewer.renderSlideToContainer(index, box, scale);
  if (!handle) failed++;
  pending.push(handle?.ready);
  if (box.getBoundingClientRect().top !== %(strip)d + offset * %(h)d) failed++;
}
await Promise.all(pending);
await document.fonts.ready;
await Promise.all([...document.images].map((image) => image.decode().catch(() => { failed++; })));
if (!failed) document.getElementById("strip").className = "done";
</script>"""


class Unavailable(RuntimeError):
    """No browser, or it cannot start here (a sandbox)."""


def faces(font: str) -> str:
    """CSS that draws `font` with the closest gothic when it is not installed. The .pptx itself is not touched."""
    name = "".join(char for char in font if char.isprintable() and char not in '\\"<>')
    css = []
    for weight, col in (("400", 0), ("700", 1)):
        own = [name if not col else f"{name} Bold"]
        src = ", ".join(f'local("{family}")' for family in dict.fromkeys(own + [pair[col] for pair in GOTHIC]))
        css.append(f'@font-face {{ font-family: "{name}"; font-weight: {weight}; src: {src}; }}')
    return "\n".join(css)


def _browser() -> str:
    exe = os.environ.get("BRIDGE_BROWSER") or browser()
    if not exe or not Path(exe).is_file():
        raise Unavailable("Chrome or Edge was not found on this computer; the screen shows a drawn preview instead")
    return exe


def _for_browser(exe: str, path: Path) -> tuple[str, str]:
    """(path, URL) as the browser sees them. From WSL the Windows browser needs Windows paths."""
    if sys.platform.startswith("linux") and exe.startswith("/mnt/"):
        win = subprocess.run(["wslpath", "-w", str(path)], capture_output=True, text=True, check=True).stdout.strip()
        location = quote(win.replace("\\", "/"), safe="/:")
        return win, ("file:" if location.startswith("//") else "file:///") + location
    return str(path), path.as_uri()


def split(shot: Path, out: Path, slides: list[int]) -> None:
    width, height, channels, rows = _png_read(shot.read_bytes())
    if (width, height) != (W, STRIP + H * len(slides)) or rows[0][:3] != b"\x00\xff\x00":
        raise Unavailable("the slides were not drawn completely")
    for offset, index in enumerate(slides):
        top = STRIP + offset * H
        (out / f"slide-{index + 1}.png").write_bytes(_png_write(W, H, channels, rows[top:top + H]))


def draw(pptx: Path, slides: list[int], font: str, out: Path, timeout: int = 120) -> None:
    """Draw the slides (0-based) to out/slide-<n>.png (n is 1-based)."""
    exe = _browser()
    deck = "window.DECK = " + json.dumps(base64.b64encode(pptx.read_bytes()).decode()) + ";"
    for at in range(0, len(slides), CHUNK):
        part = slides[at:at + CHUNK]
        with tempfile.TemporaryDirectory(prefix="slide-thumbs-", ignore_cleanup_errors=True) as tmp:
            folder = Path(tmp).resolve()
            shutil.copyfile(RENDERER, folder / "renderer.js")
            (folder / "deck.js").write_text(deck, encoding="utf-8")
            (folder / "page.html").write_text(PAGE % {"faces": faces(font), "strip": STRIP, "w": W, "h": H, "slides": json.dumps(part)}, encoding="utf-8")
            shot = folder / "shot.png"
            args = [exe, "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check",
                    f"--user-data-dir={_for_browser(exe, folder / 'profile')[0]}", f"--window-size={W},{STRIP + H * len(part)}",
                    "--force-device-scale-factor=1", "--virtual-time-budget=30000", "--allow-file-access-from-files",
                    "--run-all-compositor-stages-before-draw", "--disable-background-networking",
                    f"--screenshot={_for_browser(exe, shot)[0]}", _for_browser(exe, folder / "page.html")[1]]
            if sys.platform == "darwin" and Path(exe).name == "chrome-headless-shell":
                args[1:1] = ["--single-process", "--disable-crashpad", "--disable-breakpad"]
            try:
                result = subprocess.run(args, capture_output=True, timeout=timeout)
            except subprocess.TimeoutExpired:
                raise Unavailable("the browser did not finish drawing in time") from None
            if result.returncode or not shot.exists():
                raise Unavailable(f"the browser did not produce a screenshot (exit {result.returncode})")
            split(shot, out, part)
