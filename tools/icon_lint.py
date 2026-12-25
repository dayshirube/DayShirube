#!/usr/bin/env python3
"""Find buttons that should use the shared icon button (docs/development/icon-actions.md).

Two kinds:
- text: a routine action (edit, copy, remove, close ...) written as text only, where the icon alone says enough
- hand: an icon-only button written by hand instead of iconBtn() / closeBtn() (app) or DSUI.iconButton() / DSUI.closeButton() (packs)

  python3 tools/icon_lint.py [folder or file ...]    default: app/js and packs
  python3 tools/icon_lint.py --counts                the counts per file that tests/test_icon_lint.py compares with

This only reports. Main buttons (primary), menus and the bottom row of a dialog may keep their text, so read each line before changing it.
"""
from __future__ import annotations

from pathlib import Path
import json
import re
import sys

ROOT = Path(__file__).resolve().parents[1]
SKIP = {"vendor", "node_modules", "locales", "_uninstalled", ".base", ".prev", "assets", "tests"}
SHARED = {"parts.js", "pack-ui.js"}   # where the shared buttons themselves are written
ROUTINE = {"編集", "直す", "コピー", "削除", "外す", "消す", "閉じる", "戻る", "← 戻る", "取り消す", "再読み込み", "再読込",
           "Edit", "Copy", "Delete", "Remove", "Close", "Back", "Undo", "Reload", "Refresh"}
BUTTON = re.compile(r"<button\b((?:[^<>`$]|=>|\$\{[^{}]*\}|\$(?!\{[^{}]*\}))*)>((?:(?!</?button\b)[^\n]){0,240}?)</button>")
CALL = re.compile(r"""(?:esc\()?\b(?:tr|t|text)\(\s*(["'])(.*?)\1\s*\)\)?""")
DRAWING = re.compile(r"<svg\b.*?</svg>|\$\{\s*(?:I|IC|ICON|M|DSUI\.icon)\.\w+\s*\}|\$\{\s*(?:\w+\.|ui\(\)\.)?(?:icon|glyph|svg)\([^{}]*\)\s*\}|\b(?:\w+\.)?icon\([^()]*\)\s*\+", re.S)
CROSS = re.compile(r"^[×✕✖✎]$")
# A tag that carries the shared look by hand. Whatever is inside (an icon variable, "↑"), the shared function should write it.
SHAPED = re.compile(r"""<(?:button|a)\b[^<>]*?\bclass=\\?["'](?:icon-btn\b|ds-btn(?=[^"'<>]*[ ]icon\b)|ds-x\b)""")


def _label(inner: str) -> tuple[str, bool]:
    """The visible text of a button and whether it has a drawing."""
    rest, drawings = DRAWING.subn("", inner)
    rest = CALL.sub(lambda m: m[2], rest)
    rest = re.sub(r"<[^>]*>", "", rest)
    rest = re.sub(r"\$\{\s*([^{}]*?)\s*\}", r"\1", rest)
    return re.sub(r"^['+\s]+|['+\s]+$", "", rest).strip(), bool(drawings)


def scan(text: str) -> list[dict]:
    out, seen = [], set()
    for m in SHAPED.finditer(text):
        seen.add(m.start())
        out.append({"line": text.count("\n", 0, m.start()) + 1, "kind": "hand", "label": "(icon)"})
    for m in BUTTON.finditer(text):
        if m.start() in seen:
            continue
        attrs, (label, drawing) = m[1], _label(m[2])
        if re.search(r"\bprimary\b", attrs):
            continue
        if label in ROUTINE:
            kind = "text"
        elif CROSS.match(label) or (drawing and not label and re.search(r"\bicon-btn\b|\bds-btn\b[^\"']*\bicon\b", attrs)):
            kind = "hand"
        else:
            continue
        out.append({"line": text.count("\n", 0, m.start()) + 1, "kind": kind, "label": label or "(icon)"})
    return sorted(out, key=lambda h: h["line"])


def files(paths) -> list[Path]:
    out = []
    for p in map(Path, paths):
        found = [p] if p.is_file() else sorted(p.rglob("*"))
        out += [f for f in found if f.suffix in (".js", ".html") and f.is_file() and f.name not in SHARED
                and not SKIP.intersection(f.parts) and not f.name.endswith(".min.js")]
    return out


def report(paths) -> dict[Path, list[dict]]:
    got = {}
    for f in files(paths):
        try:
            hits = scan(f.read_text(encoding="utf-8"))
        except (OSError, UnicodeDecodeError):
            continue
        if hits:
            got[f] = hits
    return got


def counts(root: Path = ROOT) -> dict[str, dict[str, int]]:
    out = {}
    for f, hits in report([root / "app" / "js", root / "packs"]).items():
        n = {k: sum(h["kind"] == k for h in hits) for k in ("text", "hand")}
        out[f.relative_to(root).as_posix()] = {k: v for k, v in n.items() if v}
    return out


def pack_warnings(pack_dir: Path) -> list[str]:
    """Advice for `tasks.py pack check` (shown to the pack's author, so in Japanese like the other advice)."""
    out = []
    for f, hits in report([Path(pack_dir)]).items():
        lines = "・".join(str(h["line"]) for h in hits[:8])
        out.append(f"{f.relative_to(pack_dir).as_posix()}: 印だけで伝わる操作のボタンが {len(hits)} か所あります（{lines} 行目）。"
                   "DSUI.iconButton・DSUI.closeButton を使うと、本体と同じ見た目になります（主役のボタンやメニューの中は文字のままでよい）")
    return out


def main(argv: list[str]) -> int:
    if argv[:1] == ["--counts"]:
        print(json.dumps(counts(), ensure_ascii=False, indent=1, sort_keys=True))
        return 0
    for f, hits in report(argv or [ROOT / "app" / "js", ROOT / "packs"]).items():
        for h in hits:
            print(f"{f}:{h['line']}  {h['kind']}  {h['label']}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
