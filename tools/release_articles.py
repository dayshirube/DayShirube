"""Release note articles that ship with the app (app/releases/), and the GitHub release text made from them.

app/releases/index.json lists the versions, newest first, with a title and a summary per language.
app/releases/<ja|en>/<version>.md holds the article. The app shows them in Settings → About (release-notes.js),
and reads the GitHub text of a version it has not installed yet: English first, then "## 日本語".
"""
from __future__ import annotations

import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1] / "app" / "releases"
LANGUAGES = ("ja", "en")
DOWNLOAD = {
    "en": "Download `DayShirube-{v}.dmg` for Apple silicon or Intel Macs. The DMG is signed and notarized. Its checksum is in "
          "`SHA256SUMS`. You can also update from inside DayShirube; your workspace stays in place.",
    "ja": "Apple シリコンと Intel に対応した署名・公証済みの `DayShirube-{v}.dmg` を配布します。照合用の SHA-256 は `SHA256SUMS` に"
          "あります。DayShirube の中からも更新でき、ワークスペースはそのまま残ります。",
}


def index(root: Path = ROOT) -> list[dict]:
    return json.loads((root / "index.json").read_text(encoding="utf-8"))


def problems(version: str, root: Path = ROOT) -> list[str]:
    """What is missing before this version can be released."""
    rows = index(root)
    out = [] if rows and rows[0].get("version") == version else [f"app/releases/index.json does not start with {version}"]
    order = [tuple(map(int, row["version"].split("."))) for row in rows]
    if order != sorted(set(order), reverse=True):
        out.append("app/releases/index.json is not in order, newest first")
    for row in rows:
        if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", row.get("date", "")):
            out.append(f"{row['version']}: no date")
        for lang in LANGUAGES:
            words = row.get(lang) or {}
            if not words.get("title") or not words.get("summary"):
                out.append(f"{row['version']}: no {lang} title or summary")
            article = root / lang / f"{row['version']}.md"
            if not article.is_file() or not article.read_text(encoding="utf-8").strip():
                out.append(f"app/releases/{lang}/{row['version']}.md is missing")
            elif picture := next((p for p in re.findall(r"!\[[^\]]*\]\(([^)]+)\)", article.read_text(encoding="utf-8"))
                                  if not (article.parent / p).is_file()), None):
                out.append(f"app/releases/{lang}/{row['version']}.md: no picture {picture}")
    return out


def github_text(version: str, root: Path = ROOT) -> str:
    row = next((r for r in index(root) if r["version"] == version), None)
    if row is None:
        raise ValueError(f"app/releases/index.json has no {version}")

    def part(lang: str) -> str:
        body = (root / lang / f"{version}.md").read_text(encoding="utf-8")
        body = re.sub(r"^!\[[^\]]*\]\([^)]*\)\n*", "", body, flags=re.M)   # the pictures live inside the app
        body = re.sub(r"^## ", "### ", body, flags=re.M).strip()           # "## 日本語" separates the languages
        return f"**{row[lang]['title']}**\n\n{row[lang]['summary']}\n\n{body}\n\n{DOWNLOAD[lang].format(v=version)}"

    return f"{part('en')}\n\n## 日本語\n\n{part('ja')}\n"
