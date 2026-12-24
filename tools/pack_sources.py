"""Where the third-party data, images, libraries and services of a pack come from (pack.yaml `sources`).

A pack is installed by people who may use it at work, and DayShirube itself is a commercial product. So whoever publishes a
pack, or a changed copy of one, says for every bundled file and every destination who made it, under which terms, and that
commercial use is allowed. The check cannot read the terms: the AI review and the catalog owner compare them with the page.
The official catalog runs a copy of these rules on every pull request (tools/catalog.py there): change both.

  sources:
    - {name: Natural Earth, license: Public domain, terms: https://…, commercial: true, files: [map.js]}
    - {name: Frankfurter, license: Free API, terms: https://…, commercial: true, network: [https://api.frankfurter.dev]}
    - {name: Made for this pack, own: true, files: [assets/]}
"""
from __future__ import annotations

import re
from pathlib import Path
from urllib.parse import urlsplit

from notices import SOURCE_NOTE

BUNDLED = {".jpg", ".jpeg", ".png", ".webp", ".gif", ".svg", ".bin", ".glb", ".woff", ".woff2", ".ttf", ".otf", ".mp3", ".wav",
           ".ogg", ".mp4", ".webm", ".csv", ".tsv", ".geojson"}
LARGE = 60_000   # a data file of this size is rarely typed by hand
NONCOMMERCIAL = re.compile(r"\bNC\b|-NC\b|non-?commercial|非商用|非営利|商用(?:利用)?(?:不可|禁止)", re.I)
HELP = "（docs/packs/publishing.md の「出典と利用条件」）"


def _https(value) -> bool:
    try:
        url = urlsplit(str(value or ""))
        return url.scheme == "https" and bool(url.hostname)
    except ValueError:
        return False


def _list(value) -> list[str]:
    return [str(x) for x in value] if isinstance(value, list) else [value] if isinstance(value, str) else []


def entries(manifest: dict) -> list[dict]:
    found = manifest.get("sources")
    return [x for x in found if isinstance(x, dict)] if isinstance(found, list) else []


def hosts(entry: dict) -> set[str]:
    return {h for u in _list(entry.get("network")) if (h := urlsplit(u).hostname)}


def needs_source(root: Path) -> list[str]:
    """Bundled files that somebody made: media, libraries and data. Screenshots of the pack (docs/) are left out."""
    out = []
    for f in sorted(root.rglob("*")):
        rel = f.relative_to(root)
        if not f.is_file() or rel.parts[0] == "docs" or any(p.startswith(".") or p in ("node_modules", "__pycache__") for p in rel.parts):
            continue
        suffix = f.suffix.lower()
        wanted = suffix in BUNDLED or "vendor" in rel.parts[:-1] or suffix == ".json" and f.stat().st_size > LARGE
        if not wanted and suffix == ".js":
            with f.open(encoding="utf-8", errors="replace") as src:
                wanted = any(line.lstrip().startswith(("//", "/*", "*")) and SOURCE_NOTE.search(line)
                             for line in (src.readline(400) for _ in range(3)))
        if wanted:
            out.append(rel.as_posix())
    return out


def _covers(patterns: list[str], rel: str) -> bool:
    return any(rel == p or p.endswith("/") and rel.startswith(p) for p in patterns)


def problems(root: Path, manifest: dict) -> list[str]:
    """What has to be written or removed before this pack may be published."""
    out = []
    raw = manifest.get("sources")
    if raw is not None and (not isinstance(raw, list) or len(entries(manifest)) != len(raw)):
        return [f"pack.yaml の sources は、出典ごとの項目を並べてください{HELP}"]
    for number, x in enumerate(entries(manifest), 1):
        name = str(x.get("name") or "").strip()
        label = f"sources の「{name}」" if name else f"sources の{number}件目"
        if not name:
            out.append(f"{label}に、提供元か作者の name を書いてください")
        if x.get("own") is True:
            if hosts(x):
                out.append(f"{label}: 通信先は自作（own）にできません。サービスの利用条件を書いてください")
            continue
        if not str(x.get("license") or "").strip():
            out.append(f"{label}に、ライセンスか利用条件の名前（license）を書いてください")
        elif NONCOMMERCIAL.search(str(x["license"])):
            out.append(f"{label}: 商用で使えない条件（{x['license']}）のものは公開できません。外すか、別の提供元に替えてください")
        if not _https(x.get("terms")):
            out.append(f"{label}に、利用条件のページ（terms: https://…）を書いてください")
        if x.get("commercial") is not True:
            out.append(f"{label}: 商用でも使えることを利用条件で確かめ、commercial: true と書いてください。確かめられないものは外してください")
    listed = [p for x in entries(manifest) for p in _list(x.get("files"))]
    missing = [f for f in needs_source(root) if not _covers(listed, f)]
    if missing:
        more = f" ほか{len(missing) - 5}件" if len(missing) > 5 else ""
        out.append(f"出典のないファイルがあります: {'、'.join(missing[:5])}{more}。pack.yaml の sources に書いてください。自作なら own: true です{HELP}")
    known = set().union(*(hosts(x) for x in entries(manifest)))
    for url in _list(manifest.get("network")):
        if (host := urlsplit(url).hostname) and host not in known:
            out.append(f"通信先 {host} の利用条件がありません。pack.yaml の sources に書いてください{HELP}")
    return out


def terms(manifest: dict, wanted: set[str]) -> list[str]:
    """The pages with the terms of these hosts, for Settings > Network."""
    return list(dict.fromkeys(str(x["terms"]) for x in entries(manifest) if hosts(x) & wanted and _https(x.get("terms"))))


def table(manifest: dict) -> list[str]:
    """Markdown for the pull request, so the reviewer can open each page."""
    cell = lambda v: " ".join(str(v or "").split()).replace("|", "\\|").replace("<", "&lt;")
    rows = []
    for x in entries(manifest):
        what = "、".join([*_list(x.get("files")), *sorted(hosts(x))])
        page = f"[{cell(x.get('license'))}]({x['terms']})" if _https(x.get("terms")) and not re.search(r"[\s()|<>]", str(x["terms"])) else cell(x.get("license"))
        rows.append(f"| {cell(x.get('name'))} | {cell(what)} | {'自作' if x.get('own') is True else page} |")
    return ["### 出典と利用条件（作者の申告）", "", "| 提供元・作者 | 使う所 | 条件 |", "|---|---|---|", *rows, ""] if rows else []
