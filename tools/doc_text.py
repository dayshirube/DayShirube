"""PDF・Word・Excel・PowerPoint から文字を取り出す（DayShirube AI の read が使う）。

  python3 tools/doc_text.py <ファイル>    取り出した文字を表示する（確かめる用）

- PDF: macOS は OS の PDFKit（osascript の JavaScript から呼ぶ。部品を足さない）、ほかは pdftotext があれば使う。
- Word・Excel・PowerPoint: chat_files.extract_text（zip の中の XML を読む）。
- 図・画像の中の文字は取り出せない（スキャンした PDF は「文字が入っていない」と返す）。
"""
from __future__ import annotations

import shutil
import subprocess
import sys
from pathlib import Path

PDF = {".pdf"}
OFFICE = {".docx", ".docm", ".pptx", ".pptm", ".xlsx", ".xlsm"}
SUFFIXES = PDF | OFFICE
MAX_BYTES = 50_000_000
TIMEOUT = 60

# 1ページずつ「--- n ページ ---」を付けて返す。開けないときは空文字
_JXA = """ObjC.import('PDFKit');
function run(argv) {
  const doc = $.PDFDocument.alloc.initWithURL($.NSURL.fileURLWithPath(argv[0]));
  if (!doc || doc.isNil()) return '';
  if (doc.isLocked) return '__LOCKED__';
  const out = [];
  for (let i = 0; i < doc.pageCount; i++) {
    const s = doc.pageAtIndex(i).string;
    out.push('--- ' + (i + 1) + ' ページ ---\\n' + (s && !s.isNil() ? ObjC.unwrap(s) : ''));
  }
  return out.join('\\n');
}"""


def supported(f: Path) -> bool:
    return f.suffix.lower() in SUFFIXES


def _pdf(f: Path) -> str:
    if sys.platform == "darwin" and shutil.which("osascript"):
        r = subprocess.run(["osascript", "-l", "JavaScript", "-", str(f)], input=_JXA, capture_output=True, text=True, timeout=TIMEOUT)
        if r.returncode != 0:
            raise RuntimeError("PDF を開けませんでした（壊れているか、PDF ではない可能性があります）")
        text = r.stdout.rstrip("\n")
    elif (pdftotext := shutil.which("pdftotext")):
        r = subprocess.run([pdftotext, "-layout", "-enc", "UTF-8", str(f.resolve()), "-"], capture_output=True,
                           encoding="utf-8", errors="replace", timeout=TIMEOUT)
        if r.returncode != 0:
            raise RuntimeError("PDF を開けませんでした（壊れているか、パスワードがかかっている可能性があります）")
        pages = r.stdout.split("\f")
        text = "\n".join(f"--- {i} ページ ---\n{p}" for i, p in enumerate(pages, 1) if p.strip() or i < len(pages))
    else:
        if sys.platform == "win32":
            raise RuntimeError("PDF の文字を取り出すには Windows 版 pdftotext.exe を PATH に追加してください")
        raise RuntimeError("PDF の文字を取り出すには pdftotext が必要です。WSL（Ubuntu）では sudo apt install poppler-utils を実行してください")
    if text == "__LOCKED__":
        raise RuntimeError("パスワードがかかった PDF なので読めません")
    if not text:
        raise RuntimeError("PDF を開けませんでした（壊れているか、PDF ではない可能性があります）")
    body = "".join(line for line in text.splitlines() if not line.startswith("--- ")).strip()
    if not body:
        raise RuntimeError("文字が入っていない PDF です（スキャンした画像だけの可能性があります）")
    return text


def extract(f: Path) -> str:
    """文字を取り出す。取り出せないときは理由を RuntimeError で返す。"""
    if f.stat().st_size > MAX_BYTES:
        raise RuntimeError(f"ファイルが大きすぎます（{MAX_BYTES // 1_000_000}MB まで）")
    ext = f.suffix.lower()
    if ext in PDF:
        return _pdf(f)
    if ext in OFFICE:
        from chat_files import extract_text
        try:
            text = extract_text(f)
        except Exception as ex:   # zip が壊れている・XML が読めない
            raise RuntimeError(f"ファイルを開けませんでした（{type(ex).__name__}）") from None
        if not (text or "").strip():
            raise RuntimeError("文字が入っていないファイルです")
        return text
    raise RuntimeError(f"{ext} からは文字を取り出せません")


def main() -> int:
    if len(sys.argv) != 2:
        print(__doc__)
        return 2
    try:
        print(extract(Path(sys.argv[1])))
    except RuntimeError as ex:
        print(f"エラー: {ex}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
