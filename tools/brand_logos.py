"""Add company logos from Simple Icons to a diagram asset folder (`tasks.py drawio logo`).

The package is downloaded from npm once, checked against the digest below, and kept in
~/.cache/dayshirube/simple-icons. Only the logos that are asked for are copied. Each logo has
its own license and brand rules, so those are printed and written next to the file.
"""
from __future__ import annotations

import base64
import hashlib
import json
import os
import re
import tarfile
import urllib.request
from pathlib import Path

VERSION = "16.40.0"
URL = f"https://registry.npmjs.org/simple-icons/-/simple-icons-{VERSION}.tgz"
SHA512 = "mR75mzXiX1woDbERaCYfDOn9/AuneWb0c4N+fLjqi5foLEz7HT4nYJfXZD1p8qwbFRVYvMAGHkc7ME4TnDCQyA=="
CACHE = Path.home() / ".cache" / "dayshirube" / "simple-icons" / f"{VERSION}.tgz"
GROUP = "brand"
SIZE_MAX = 20_000_000


def _package() -> Path:
    if not CACHE.is_file():
        with urllib.request.urlopen(urllib.request.Request(URL, headers={"User-Agent": "DayShirube"}), timeout=60) as r:
            data = r.read(SIZE_MAX + 1)
        if base64.b64encode(hashlib.sha512(data).digest()).decode() != SHA512:
            raise ValueError("ロゴ集のファイルが公開されているものと一致しません")
        CACHE.parent.mkdir(parents=True, exist_ok=True)
        part = CACHE.with_suffix(f".{os.getpid()}.part")
        part.write_bytes(data)
        os.replace(part, CACHE)
    return CACHE


def _read(tf: tarfile.TarFile, name: str) -> bytes:
    f = tf.extractfile(f"package/{name}")
    if f is None:
        raise ValueError(f"ロゴ集に {name} がありません")
    return f.read()


def _slug(title: str) -> str:
    """File name of an icon without an explicit slug (the same rule as the package)."""
    import unicodedata
    s = title.lower()
    for a, b in (("+", "plus"), (".", "dot"), ("&", "and"), ("đ", "d"), ("ħ", "h"), ("ı", "i"), ("ĸ", "k"), ("ŀ", "l"), ("ł", "l"), ("ß", "ss"), ("ŧ", "t"), ("ø", "o")):
        s = s.replace(a, b)
    return re.sub(r"[^a-z0-9]", "", unicodedata.normalize("NFD", s))


def _icons(tf: tarfile.TarFile) -> list[dict]:
    return [{**x, "slug": x.get("slug") or _slug(x["title"])} for x in json.loads(_read(tf, "data/simple-icons.json"))]


def _names(x: dict) -> set[str]:
    aka = x.get("aliases") or {}
    return {x["slug"], x["title"].lower(), *(a.lower() for a in aka.get("aka") or [])}


def search(word: str) -> list[dict]:
    w = word.strip().lower()
    with tarfile.open(_package(), "r:gz") as tf:
        hit = [x for x in _icons(tf) if any(w in n for n in _names(x))]
    return sorted(hit, key=lambda x: (w not in _names(x), not x["slug"].startswith(w), x["slug"]))[:30]


def terms(x: dict) -> dict:
    lic = x.get("license") or {}
    return {"license": lic.get("type") or "", "license_url": lic.get("url") or "", "guidelines": x.get("guidelines") or "", "source": x.get("source") or ""}


def add(words: list[str], folder: Path) -> tuple[list[dict], list[str]]:
    """Copy logos into <folder>/brand/ in the brand color. Returns (added, not found). Files already there are kept."""
    added, missing = [], []
    dest = folder / GROUP
    with tarfile.open(_package(), "r:gz") as tf:
        icons = _icons(tf)
        for word in dict.fromkeys(words):
            w = word.strip().lower()
            x = next((x for x in icons if x["slug"] == w), None) or next((x for x in icons if w in _names(x)), None)
            if not x or not re.fullmatch(r"[a-z0-9_]+", x["slug"]) or not re.fullmatch(r"[0-9A-Fa-f]{6}", x["hex"]):
                missing.append(word)
                continue
            file = dest / f"{x['slug']}.svg"
            if not file.exists():
                svg = _read(tf, f"icons/{x['slug']}.svg").decode("utf-8")
                dest.mkdir(parents=True, exist_ok=True)
                file.write_text(svg.replace("<svg ", f'<svg fill="#{x["hex"]}" ', 1), encoding="utf-8")
            added.append({"name": f"{GROUP}/{x['slug']}", "title": x["title"], "path": str(file), **terms(x)})
    if added:
        _note(dest / "SOURCES.json", added)
    return added, missing


def _note(file: Path, added: list[dict]) -> None:
    try:
        rows = json.loads(file.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        rows = {}
    rows.update({a["name"].split("/")[1]: {"title": a["title"], "from": f"Simple Icons {VERSION}", **{k: a[k] for k in ("license", "license_url", "guidelines", "source") if a[k]}} for a in added})
    file.write_text(json.dumps(dict(sorted(rows.items())), ensure_ascii=False, indent=1) + "\n", encoding="utf-8")


def cli(args: list[str], folder: Path) -> int:
    """drawio logo search <word> | drawio logo add <name>..."""
    if len(args) < 2 or args[0] not in ("search", "add"):
        print("使い方: tasks.py drawio logo search <語> | add <名前…> [--for 図.drawio]")
        return 1
    try:
        if args[0] == "search":
            hit = search(" ".join(args[1:]))
            for x in hit:
                print(f"  {x['slug']}  {x['title']}" + (f"（{x['license']['type']}）" if x.get("license") else ""))
            if not hit:
                print("見つかりません。公式のブランドページのロゴを素材庫に置いてください")
            return 0 if hit else 1
        added, missing = add(args[1:], folder)
    except (OSError, ValueError, KeyError, tarfile.TarError) as ex:
        print(f"ロゴを取り込めませんでした: {ex}")
        return 1
    for a in added:
        print(f"足した素材: {a['name']}（{a['title']}） {a['path']}")
        print(f"  ライセンス: {a['license'] or '記載なし（出どころの決まりを確かめる）'} {a['license_url']}".rstrip())
        print(f"  ブランドの決まり: {a['guidelines'] or a['source']}")
    for m in missing:
        print(f"見つからないロゴ: {m}（drawio logo search で探す。無ければ公式のブランドページから）")
    if added:
        print("ロゴは各社の商標です。公開する図では、上の決まりを確かめてください。")
    return 1 if missing else 0
