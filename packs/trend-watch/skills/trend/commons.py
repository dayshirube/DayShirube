#!/usr/bin/env python3
"""Search Wikimedia Commons and download licensed media. Usage: trends commons search QUERY [--video] | get DIR File:TITLE=NAME"""
import json
import os
from pathlib import Path
import re
import sys
import time
import urllib.parse
import urllib.request

sys.path.insert(0, str(Path(__file__).resolve().parents[4] / "tools"))
from contained_paths import child

API = "https://commons.wikimedia.org/w/api.php"
UA = {"User-Agent": "trend-reader/0.2 (local reader)"}
OK_LICENSE = re.compile(r"^(public domain|pd\b|cc0|cc by(-sa)? \d)", re.I)


def fetch(url: str, tries: int = 4) -> bytes:
    for i in range(tries):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=120) as r:
                return r.read()
        except Exception:
            if i == tries - 1:
                raise
            time.sleep(1 + i)
    return b""


def strip(s: str) -> str:
    return re.sub(r"\s+", " ", re.sub(r"<[^>]+>", "", s or "")).strip()


def info(params: dict) -> list:
    q = {"action": "query", "prop": "imageinfo", "iiprop": "url|size|mime|extmetadata", "format": "json", **params}
    for i in range(4):
        data = json.loads(fetch(API + "?" + urllib.parse.urlencode(q)))
        if not data.get("error"):
            break
        if i == 3:   # a busy search must not look like "no results"
            raise SystemExit(f"Wikimedia の検索が失敗しました（{data['error'].get('code')}）。候補が無いのではなく混雑などが原因です。1分ほど待って試してください")
        time.sleep(5 * (i + 1))
    pages = (data.get("query", {}).get("pages", {}) or {}).values()
    out = []
    for p in sorted(pages, key=lambda x: x.get("index", 0)):
        if not p.get("imageinfo"):
            continue
        ii, m = p["imageinfo"][0], p["imageinfo"][0].get("extmetadata", {})
        out.append({"title": p["title"], "w": ii.get("width"), "h": ii.get("height"), "mb": round(ii.get("size", 0) / 1e6, 1), "sec": ii.get("duration"),
                    "url": ii.get("url"), "thumb": ii.get("thumburl"), "page": ii.get("descriptionurl"), "mime": ii.get("mime", ""),
                    "license": strip(m.get("LicenseShortName", {}).get("value")), "author": strip(m.get("Artist", {}).get("value"))[:80],
                    "desc": strip(m.get("ImageDescription", {}).get("value"))[:240]})
    return out


def main(argv: list) -> int:
    if len(argv) >= 2 and argv[0] == "search":
        video = "--video" in argv
        for r in info({"generator": "search", "gsrsearch": f"{argv[1]} filetype:{'video' if video else 'bitmap'}", "gsrnamespace": 6, "gsrlimit": 12}):
            ok = "○" if OK_LICENSE.match(r["license"]) else "×"
            size = f"{r['mb']}MB {round(r['sec'] or 0)}秒" if video else f"{r['w']}x{r['h']}"
            print(f"{ok} {r['title']} | {size} | {r['license']} | {r['author']}\n    {r['desc']}")
        return 0
    if len(argv) >= 3 and argv[0] == "get":
        root = child(Path(os.environ["BRIDGE_HOME"]), "data/trend-watch/editions")
        directory = Path(argv[1]).absolute()
        if not re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", directory.name) or directory != child(root, directory.name):
            raise SystemExit("保存先は data/trend-watch/editions/YYYY-MM-DD を指定してください")
        width = argv[argv.index("--width") + 1] if "--width" in argv else "1280"
        items = dict(a.rsplit("=", 1) for a in argv[2:] if a.startswith("File:") and "=" in a)
        if not items or not all(re.fullmatch(r"[a-z0-9_-]+\.(?:png|jpe?g|webp|gif|webm|mp4)", name, re.I) for name in items.values()):
            raise SystemExit("保存名は英数字・ハイフン・下線と画像または動画の拡張子を使ってください")
        directory.mkdir(parents=True, exist_ok=True)
        for r in info({"titles": "|".join(items), "iiurlwidth": width}):
            name = items[r["title"]]
            if not OK_LICENSE.match(r["license"]):
                print(f"× {r['title']}: {r['license'] or 'ライセンス不明'} は載せられません", file=sys.stderr)
                continue
            video = r["mime"].startswith("video/")
            data = fetch(r["url"] if video else r["thumb"])
            with child(directory, name).open("xb") as f:
                f.write(data)
            credit = {"author": r["author"], "license": r["license"], "via": "Wikimedia Commons", "source": r["page"]}
            if video:
                credit = {"kind": "動画", **credit}
            print(f"○ {name}（{len(data) // 1024}KB）\n    説明: {r['desc']}\n    credit: {json.dumps(credit, ensure_ascii=False)}")
        return 0
    print(__doc__)
    return 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
