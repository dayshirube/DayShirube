#!/usr/bin/env python3
"""Draw each slide of a .pptx to PNG with Quick Look on a Mac (no LibreOffice needed).

Usage: python3 preview.py deck.pptx [output folder] [slide numbers ...]
  - Quick Look (qlmanage) draws only the first slide, so a copy with that slide moved to the front is made for each one.
  - qlmanage fails inside an AI sandbox ("sandbox initialization failed"). Run this outside it.
  - Native charts are not drawn by Quick Look. Check them in PowerPoint or Keynote.
  - Output: <output folder>/slide-N.png (default folder: <deck name>-preview/ next to the deck)
"""
import re
import shutil
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path


def main() -> int:
    if len(sys.argv) < 2:
        print(__doc__)
        return 1
    deck = Path(sys.argv[1]).resolve()
    out = Path(sys.argv[2]).resolve() if len(sys.argv) > 2 else deck.with_name(deck.stem + "-preview")
    want = {int(x) for x in sys.argv[3:]}
    if sys.platform != "darwin":
        print("Quick Look is only on macOS", file=sys.stderr)
        return 1
    out.mkdir(parents=True, exist_ok=True)
    failed = False
    src = zipfile.ZipFile(deck)
    pres = src.read("ppt/presentation.xml").decode()
    ids = re.findall(r"<p:sldId [^>]*/>", pres)
    with tempfile.TemporaryDirectory() as tmp:
        for i in range(len(ids)):
            n = i + 1
            if want and n not in want:
                continue
            order = [ids[i]] + [x for j, x in enumerate(ids) if j != i]
            xml = re.sub(r"<p:sldIdLst>.*?</p:sldIdLst>",
                         "<p:sldIdLst>" + "".join(order) + "</p:sldIdLst>", pres, flags=re.S)
            one = Path(tmp) / f"slide-{n}.pptx"
            with zipfile.ZipFile(one, "w", zipfile.ZIP_DEFLATED) as z:
                for name in src.namelist():
                    z.writestr(name, xml if name == "ppt/presentation.xml" else src.read(name))
            subprocess.run(["qlmanage", "-t", "-s", "1600", "-o", tmp, str(one)],
                           stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            png = Path(tmp) / f"slide-{n}.pptx.png"
            if not png.exists():
                print(f"slide {n}: could not be drawn (is this running inside a sandbox?)", file=sys.stderr)
                failed = True
                continue
            shutil.move(png, out / f"slide-{n}.png")
            print(out / f"slide-{n}.png")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
