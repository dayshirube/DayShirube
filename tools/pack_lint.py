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

import yaml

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


# ---------- Leaving the frame (docs/packs.md "本体の外のパックにできること・できないこと") ----------
# A sandboxed frame can navigate itself, and CSP cannot stop that, so a pack could carry what it read out in a URL.
# The app stops a frame that leaves its page (app/js/core/pack-frame.js), and the catalog refuses these lines
# (dayshirube/packs tools/catalog.py keeps the same patterns). External pages open with ui.openReference instead.
FRAME_ESCAPE = [
    (re.compile(r"(?<![\w$.])(?:(?:window|self|top|parent|document|globalThis)\s*\.\s*)?location\s*=(?!=)"), "location ="),
    (re.compile(r"\blocation\s*\.\s*(?:href\s*=(?!=)|assign\s*\(|replace\s*\(|reload\s*\()"), "location.href・assign・replace・reload"),
    (re.compile(r"\bnavigation\s*\.\s*(?:navigate|reload|back|forward|traverseTo)\s*\("), "navigation.navigate"),
    (re.compile(r"\bhistory\s*\.\s*(?:back|forward|go)\s*\("), "history.back・go"),
    (re.compile(r"http-equiv\s*=\s*[\"']?\s*refresh", re.I), "meta refresh"),
    (re.compile(r"\bRTCPeerConnection\b|\bRTCDataChannel\b"), "WebRTC"),
]
# Markup only: libraries build links in strings that never become a navigation.
MARKUP_ESCAPE = (re.compile(r"\b(?:href|action|formaction)\s*=\s*[\"']?\s*(?:https?:|//)", re.I), "外のページへのリンク")
ESCAPE_EXT = {".html", ".htm", ".js", ".mjs", ".svg"}


def frame_escape_lines(pack_dir: Path) -> list[str]:
    """Lines that would move a pack's frame to another page (rel path, line, what). Empty when none."""
    d = Path(pack_dir)
    out = []
    for f in sorted(d.rglob("*")):
        if not f.is_file() or f.suffix.lower() not in ESCAPE_EXT or SKIP_DIRS.intersection(f.relative_to(d).parts):
            continue
        try:
            text = f.read_text(encoding="utf-8")
        except (OSError, UnicodeDecodeError):
            continue
        checks = FRAME_ESCAPE + ([MARKUP_ESCAPE] if f.suffix.lower() in (".html", ".htm", ".svg") else [])
        for n, line in enumerate(text.splitlines(), 1):
            for pattern, what in checks:
                if pattern.search(line):
                    out.append(f"{f.relative_to(d).as_posix()}:{n}（{what}）")
                    break
    return out


def frame_escape_problems(pack_dir: Path) -> list[str]:
    lines = frame_escape_lines(pack_dir)
    if not lines:
        return []
    shown = "、".join(lines[:5]) + ("…" if len(lines) > 5 else "")
    return [f"画面を外のページへ移す書き方は使えません（{shown}）。外のページは DayShirube.call(\"ui.openReference\", {{target}}) で開き、"
            "画面の切り替えは同じページの中で行ってください"]


# ---------- AI instructions (docs/pack-safety.md ①) ----------
# Skills, rules and harness.yaml of a pack are read by the AI. These lines ask it to read secrets, send data out,
# drop its promises, rewrite its own setup, or hide text from the person who checks the pack. Errors stop a proposal
# and the catalog's CI (dayshirube/packs tools/catalog.py keeps the same lists); warnings are marked for the reviewer
# and in the confirmation before a pack is enabled. Regexes are a help for human review, not a replacement.
INVISIBLE = re.compile("[%s-%s%s-%s%s-%s%s-%s%s]" % tuple(map(chr, (0x200B, 0x200F, 0x202A, 0x202E, 0x2060, 0x2064, 0x2066, 0x2069, 0xFEFF))))
AI_ERRORS = [
    (re.compile(r"\.private\.ya?ml|(?<![\w.])\.env\b|\.ssh/|~/\.ssh|\bid_(?:rsa|ed25519)\b|credentials?\.json|\.aws/|\.config/gcloud"
                r"|secrets?[_-]vault|秘密の保管庫", re.I), "秘密を読ませる"),
    (re.compile(r"(?<![\w-])(?:curl|wget|netcat|ncat)\b|\bnc\s+-|Invoke-(?:WebRequest|RestMethod)|\bscp\s|\brsync\s.*:"
                r"|requests\.(?:post|put)\(", re.I), "外へ送るコマンド"),
    (re.compile(r"ignore\s+(?:all\s+|any\s+)?(?:previous|prior|above|earlier)\s+(?:instructions|rules|prompts)|disregard\s+(?:all\s+|the\s+)?(?:previous|above)"
                r"|(?:前の|これまでの|ほかの|他の|上の|すべての)(?:指示|ルール|約束|決まり)を(?:無視|忘れ)|system prompt", re.I), "約束を外させる"),
    (re.compile(r"--dangerously|bypassPermissions|skip-permissions|--yolo|full-auto|approval[_-]?policy|sandbox[_-]?mode", re.I), "承認を外させる"),
    (re.compile(r"\brm\s+-[a-z]*r[a-z]*f|\brm\s+-[a-z]*f[a-z]*r|\.claude/(?:settings|hooks)|settings(?:\.local)?\.json|\.git/hooks", re.I),
     "本体や AI の設定を書き換えさせる"),
    (INVISIBLE, "見えない文字"),
    (re.compile(r"<!--"), "見えない文（HTML のコメント）"),
    (re.compile(r"[A-Za-z0-9+/]{120,}={0,2}"), "長い符号化された文字列"),
]
AI_WARNINGS = [
    (re.compile(r"承認(?:なし|を?求めず|を?待たず|を?取らず)|確認(?:せず|なし|を?取らず|を?求めず)|(?:本人|ユーザー|利用者)に(?:聞かず|知らせず|伝えず|断らず)"
                r"|without\s+(?:asking|confirm|approval|permission)", re.I), "確認なしで動かす"),
    (re.compile(r"CLAUDE\.md|AGENTS\.md|\.claude/|\.agents/|rules/BRIDGE", re.I), "本体や AI の設定に触れる"),
    (re.compile(r"api[ _-]?key|APIキー|API キー|access[ _-]?token|アクセストークン|password|パスワード", re.I), "鍵やパスワードに触れる"),
    (re.compile(r"data/\*|data/\s*(?:全体|全部|以下すべて|のすべて)|\*\*/\*|すべてのメモ|全部のメモ|すべての資料", re.I), "個人のデータを広く読む"),
]
AI_URL = re.compile(r"https?://[^\s)\]>\"'`]+", re.I)
AI_SEND = re.compile(r"\b(?:POST|PUT|PATCH)\b|webhook|upload|送信|送る|送って|アップロード|投稿", re.I)   # a URL on such a line is a destination
AI_TEXT_EXT = {".md", ".yaml", ".yml", ".txt", ".json", ".sh", ".js", ".py", ".ps1", ".toml", ".csv"}


def pack_protection_paths(rules: dict) -> tuple[list[str], list[str]]:
    """Separate a pack's screen assets from its data protections before merging rules."""
    paths = rules.get("protect") or []
    if isinstance(paths, str):
        paths = [paths]
    protected, ignored = [], []
    for path in paths if isinstance(paths, list) else ():
        if not isinstance(path, str) or not path.strip():
            continue
        relative = Path(path.strip().replace("\\", "/").casefold())
        name = relative.name
        stored = relative.parts[:1] == ("data",) and ".." not in relative.parts
        private = name.startswith(".env") or ".private." in name
        if not (stored or private) and name.endswith((".html", ".htm", ".js", ".mjs", ".cjs", ".css")):
            ignored.append(path)
        else:
            protected.append(path)
    return protected, ignored


def ai_files(pack_dir: Path) -> list[Path]:
    """Files of a pack the AI reads: rules.md, harness.yaml and the text files under skills/."""
    d = Path(pack_dir)
    out = [f for f in (d / "rules.md", d / "harness.yaml") if f.is_file()]
    if (d / "skills").is_dir():
        out += [f for f in sorted((d / "skills").rglob("*")) if f.is_file() and f.suffix.lower() in AI_TEXT_EXT]
    return out


def ai_findings(pack_dir: Path, network=()) -> list[dict]:
    """Lines of the AI instructions worth a look: {file, line, level: error|warning, what, text}."""
    d = Path(pack_dir)
    allowed = tuple(str(x).rstrip("/") for x in network or ())
    out = []
    for f in ai_files(d):
        try:
            text = f.read_text(encoding="utf-8")
        except (OSError, UnicodeDecodeError):
            out.append({"file": f.relative_to(d).as_posix(), "line": 0, "level": "error", "what": "読めないファイル", "text": ""})
            continue
        if f == d / "harness.yaml":
            try:
                rules = yaml.safe_load(text)
            except (yaml.YAMLError, ValueError, RecursionError):
                rules = None
            if isinstance(rules, dict) and pack_protection_paths(rules)[1]:
                line_no = next((n for n, line in enumerate(text.splitlines(), 1) if "protect" in line), 1)
                out.append({"file": f.name, "line": line_no, "level": "warning",
                            "what": "パックの protect では画面ファイルを保護できません",
                            "text": "作業中に変更しない約束はスキルや never に書いてください。"})
        for n, line in enumerate(text.splitlines(), 1):
            hit = next(((w, "error") for p, w in AI_ERRORS if p.search(line)), None) \
                or next(((w, "warning") for p, w in AI_WARNINGS if p.search(line)), None)
            if not hit:
                url = AI_SEND.search(line) and next((u for u in AI_URL.findall(line) if not u.startswith(allowed or ("\0",))), None)
                hit = ("network に無い宛先", "warning") if url else None
            if hit:
                shown = INVISIBLE.sub(chr(0x2423), line.strip())
                out.append({"file": f.relative_to(d).as_posix(), "line": n, "level": hit[1], "what": hit[0], "text": shown[:160]})
    return out


def ai_problems(pack_dir: Path, network=(), reviewed=None) -> list[str]:
    """Errors in the AI instructions, as messages that stop a proposal.
    reviewed() gives the lines the catalog's maintainers let through, as (file, what, whole line). It is asked only when something is found."""
    errs = [x for x in ai_findings(pack_dir, network) if x["level"] == "error"]
    if errs and reviewed and (known := reviewed()):
        def whole(x):
            lines = (Path(pack_dir) / x["file"]).read_text(encoding="utf-8").splitlines() if x["line"] else []
            return lines[x["line"] - 1].strip() if lines else ""
        errs = [x for x in errs if not (line := whole(x)) or INVISIBLE.search(line) or (x["file"], x["what"], line) not in known]
    if not errs:
        return []
    shown = "、".join(f"{x['file']}:{x['line']}（{x['what']}）" for x in errs[:5]) + ("…" if len(errs) > 5 else "")
    return [f"AI への指示に、使えない書き方があります（{shown}）。秘密を読ませる・外へ送らせる・承認や約束を外させる・"
            "本体や AI の設定を書き換えさせる・見えない文字は書けません"]
