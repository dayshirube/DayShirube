"""パックの点検の助言（tasks.py pack check）。止めはせず、直すとよい所を知らせる。

- 版の履歴（CHANGELOG.md）に今の版の項目が無い所: パックの説明の「版の履歴」に出ない。
- 文字の大きさを px のまま書いた所: 設定の「文字の大きさ」（app/look.css の --fs）に従わない。
  calc(13px * var(--fs, 1)) の形にすると従う。枠の中のパックへは DSUI.theme() が --fs を渡す。
  書き出し・印刷用で大きさを固定したい行は、行の中に「fs-fixed」と書くと知らせない。
約束は本体の docs/packs.md（部品（pack-ui））。
"""
from __future__ import annotations

from pathlib import Path
import re

SKIP_DIRS = {"docs", "node_modules", ".git", "_uninstalled", ".base", ".prev"}
FONT_SIZE = re.compile(r"(?<![\w-])font-size\s*:\s*\d*\.?\d+px\b")
FONT_SHORT = re.compile(r"(?<![\w-])font\s*:[^;}\"'`]*?(?<![\w.(*/-])\d*\.?\d+px\s*(?:/|\s)")   # 「/18px」は行の高さ
STYLE_BLOCK = re.compile(r"<style\b[^>]*>(.*?)</style>", re.S | re.I)


def _files(d: Path):
    for f in sorted(d.rglob("*")):
        if f.is_file() and f.suffix.lower() in (".css", ".html") and not SKIP_DIRS.intersection(f.relative_to(d).parts):
            yield f


def _px_lines(text: str, html: bool) -> list[int]:
    """px の文字の大きさがある行の番号（1から）。HTML は <style> の中だけを見る。"""
    spans = [(m.start(1), m.end(1)) for m in STYLE_BLOCK.finditer(text)] if html else [(0, len(text))]
    lines = []
    for a, b in spans:
        for m in [*FONT_SIZE.finditer(text, a, b), *FONT_SHORT.finditer(text, a, b)]:
            start = text.rfind("\n", 0, m.start()) + 1
            end = text.find("\n", m.start())
            if "fs-fixed" in text[start:end if end >= 0 else len(text)]:
                continue
            lines.append(text.count("\n", 0, m.start()) + 1)
    return sorted(set(lines))


def history_warnings(p: dict) -> list[str]:
    """版の履歴（CHANGELOG.md。tools/pack_lineage.py）に今の版が無いときの知らせ。"""
    v = str(p.get("version") or "")
    if not v or any(h.get("version") == v for h in p.get("history") or []):
        return []
    return [f"CHANGELOG.md に今の版（{v}）の項目がありません。「## {v} — 日付」と変わったことを箇条書きで足すと、"
            "パックの説明の「版の履歴」に出ます"]


def px_font_warnings(pack_dir: Path) -> list[str]:
    """文字の大きさを px のまま書いたファイルごとの知らせ。"""
    d = Path(pack_dir)
    out = []
    for f in _files(d):
        try:
            text = f.read_text(encoding="utf-8")
        except (OSError, UnicodeDecodeError):
            continue
        lines = _px_lines(text, f.suffix.lower() == ".html")
        if lines:
            shown = "・".join(map(str, lines[:5])) + ("…" if len(lines) > 5 else "")
            out.append(f"{f.relative_to(d)}: 文字の大きさが px のままの所が {len(lines)} 行あります（{shown} 行目）。"
                       "calc(13px * var(--fs, 1)) の形にすると、設定の「文字の大きさ」に従います")
    return out
