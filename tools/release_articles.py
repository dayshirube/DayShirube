"""Release note articles that ship with the app (app/releases/), and the GitHub release text made from them.

app/releases/index.json lists the versions, newest first, with a title and a summary per language.
"security": true on a version makes the app announce it as a security update.
app/releases/<ja|en>/<version>.md holds the article. The app shows them in Settings → About (release-notes.js),
and reads the GitHub text of a version it has not installed yet: English first, then "## 日本語".
"""
from __future__ import annotations

import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1] / "app" / "releases"
LANGUAGES = ("ja", "en")
# The sections for small changes. Everything else under "## " is a highlight; every change stays in CHANGELOG.md.
SMALL = {"ja": ("そのほか", "直したこと"), "en": ("Also new", "Fixed")}
MAX_HIGHLIGHTS = 5
MAX_TEXT = {"ja": 1500, "en": 3000}   # characters, without the small changes: their lists fold in the app
MAX_SMALL = 20                        # lines in one of those lists
MAX_GITHUB = 20_000                   # the app reads this much of the release text (mac_update.MAX_NOTES)
DOWNLOAD = {
    "en": "Download `DayShirube-{v}.dmg` for Apple silicon or Intel Macs. The DMG is signed and notarized. Its checksum is in "
          "`SHA256SUMS`. You can also update from inside DayShirube; your workspace stays in place. "
          "Every change is in the [changelog]({changes}) (in Japanese).",
    "ja": "Apple シリコンと Intel に対応した署名・公証済みの `DayShirube-{v}.dmg` を配布します。照合用の SHA-256 は `SHA256SUMS` に"
          "あります。DayShirube の中からも更新でき、ワークスペースはそのまま残ります。すべての変更は[変更履歴]({changes})にあります。",
}
CHANGES = "https://github.com/dayshirube/DayShirube/blob/v{v}/CHANGELOG.md"


def index(root: Path = ROOT) -> list[dict]:
    return json.loads((root / "index.json").read_text(encoding="utf-8"))


def too_long(text: str, lang: str) -> list[str]:
    """Where an article says more than a reader wants to know."""
    parts = re.split(r"^## +(.+?) *$", re.sub(r"^!\[[^\]]*\]\([^)]*\)\n*", "", text, flags=re.M), flags=re.M)
    sections = list(zip(parts[1::2], parts[2::2]))
    main = [(head, body) for head, body in sections if head not in SMALL[lang]]
    out = []
    if len(main) > MAX_HIGHLIGHTS:
        out.append(f"{len(main)} highlights (at most {MAX_HIGHLIGHTS}); group them or move some to \"{SMALL[lang][0]}\"")
    size = len(parts[0].strip()) + sum(len(head) + len(body.strip()) for head, body in main)
    if size > MAX_TEXT[lang]:
        out.append(f"{size} characters before the small changes (at most {MAX_TEXT[lang]})")
    for head, body in sections:
        lines = len(re.findall(r"^[-*] ", body, flags=re.M))
        if head in SMALL[lang] and lines > MAX_SMALL:
            out.append(f"{lines} lines in \"{head}\" (at most {MAX_SMALL}); group similar changes")
    return out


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
        if row.get("security", True) is not True:
            out.append(f"{row['version']}: \"security\" is true or left out")
        for lang in LANGUAGES:
            words = row.get(lang) or {}
            if not words.get("title") or not words.get("summary"):
                out.append(f"{row['version']}: no {lang} title or summary")
            article = root / lang / f"{row['version']}.md"
            if not article.is_file() or not article.read_text(encoding="utf-8").strip():
                out.append(f"app/releases/{lang}/{row['version']}.md is missing")
                continue
            text = article.read_text(encoding="utf-8")
            out += [f"app/releases/{lang}/{row['version']}.md: {what}" for what in too_long(text, lang)]
            if picture := next((p for p in re.findall(r"!\[[^\]]*\]\(([^)]+)\)", text)
                                  if not (article.parent / p).is_file()), None):
                out.append(f"app/releases/{lang}/{row['version']}.md: no picture {picture}")
    if not out and (size := len(github_text(version, root))) > MAX_GITHUB:
        out.append(f"the GitHub release text has {size} characters; the app reads {MAX_GITHUB}")
    return out


def github_text(version: str, root: Path = ROOT) -> str:
    row = next((r for r in index(root) if r["version"] == version), None)
    if row is None:
        raise ValueError(f"app/releases/index.json has no {version}")

    def part(lang: str) -> str:
        body = (root / lang / f"{version}.md").read_text(encoding="utf-8")
        body = re.sub(r"^!\[[^\]]*\]\([^)]*\)\n*", "", body, flags=re.M)   # the pictures live inside the app
        body = re.sub(r"^## ", "### ", body, flags=re.M).strip()           # "## 日本語" separates the languages
        return f"**{row[lang]['title']}**\n\n{row[lang]['summary']}\n\n{body}\n\n{DOWNLOAD[lang].format(v=version, changes=CHANGES.format(v=version))}"

    # Invisible on GitHub. The app compares it with the running version (mac_update.fixes_security).
    released = [r for r in index(root) if tuple(map(int, r["version"].split("."))) <= tuple(map(int, version.split(".")))]
    fixed = next((r["version"] for r in released if r.get("security")), None)
    mark = f"\n<!-- dayshirube-security: {fixed} -->\n" if fixed else ""
    return f"{part('en')}\n\n## 日本語\n\n{part('ja')}\n{mark}"
