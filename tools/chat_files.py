"""チャット・AI bot に添付したファイル（Word・PDF・Excel など）の置き場。

画面から届いたファイルを data/chat_logs/files/<日付-ハッシュ>/<名前> に置き、AI にはその場所を渡す（AI が自分で読む）。
Word・PowerPoint・Excel（docx・pptx・xlsx）は、AI が読みやすいように文字だけを取り出した <名前>.txt も横に置く。
PDF は Claude がそのまま読める。"""
from __future__ import annotations

import datetime as dt
import hashlib
import re
import zipfile
from pathlib import Path
from xml.etree import ElementTree as ET

MAX_BYTES = 30 * 1024 * 1024   # 1つ 30MB まで
TEXT_MAX = 2_000_000            # 取り出す文字の上限
BLOCKED = {".exe", ".bat", ".cmd", ".com", ".scr", ".msi", ".app", ".dmg", ".pkg", ".command"}


def safe_name(name: str) -> str:
    """フォルダの部分・制御文字・先頭のドットを外した、置いてよいファイル名"""
    n = re.sub(r"[\x00-\x1f/\\:*?\"<>|]", "_", Path(str(name or "")).name).strip().lstrip(".")
    if not n:
        n = "file"
    if len(n) > 120:
        stem, suf = Path(n).stem, Path(n).suffix[:12]
        n = stem[:120 - len(suf)] + suf
    return n


def save(base: Path, name: str, body: bytes) -> dict:
    """ファイルを置き、{name, path, size, text(取り出した文字のパス。無ければ無し)} を返す"""
    name = safe_name(name)
    if Path(name).suffix.lower() in BLOCKED:
        raise ValueError(f"{name}: この形式は添付できません")
    if not body:
        raise ValueError(f"{name}: 空のファイルです")
    if len(body) > MAX_BYTES:
        raise ValueError(f"{name}: 大きすぎます（{MAX_BYTES // 1024 // 1024}MB まで）")
    d = base / f"{dt.date.today():%Y%m%d}-{hashlib.sha256(body).hexdigest()[:10]}"
    d.mkdir(parents=True, exist_ok=True)
    f = d / name
    if not f.exists():
        f.write_bytes(body)
    out = {"name": name, "path": str(f.resolve()), "size": len(body)}
    try:
        text = extract_text(f)
    except Exception:
        text = None
    if text and text.strip():
        t = d / (name + ".txt")
        t.write_text(text[:TEXT_MAX], encoding="utf-8")
        out["text"] = str(t.resolve())
    return out


# ---------- Office（OOXML）から文字だけ取り出す ----------
def _local(tag: str) -> str:
    return tag.rsplit("}", 1)[-1]


def _docx(z: zipfile.ZipFile) -> str:
    root = ET.fromstring(z.read("word/document.xml"))
    lines = []
    for p in root.iter():
        if _local(p.tag) != "p":
            continue
        buf = []
        for el in p.iter():
            k = _local(el.tag)
            if k == "t" and el.text:
                buf.append(el.text)
            elif k == "tab":
                buf.append("\t")
            elif k in ("br", "cr"):
                buf.append("\n")
        lines.append("".join(buf))
    return "\n".join(lines)


def _pptx(z: zipfile.ZipFile) -> str:
    def num(n):
        m = re.search(r"(\d+)\.xml$", n)
        return int(m.group(1)) if m else 0
    out = []
    for n in sorted((n for n in z.namelist() if re.match(r"ppt/slides/slide\d+\.xml$", n)), key=num):
        root = ET.fromstring(z.read(n))
        paras = []
        for p in root.iter():
            if _local(p.tag) == "p":
                t = "".join(el.text or "" for el in p.iter() if _local(el.tag) == "t")
                if t.strip():
                    paras.append(t)
        out.append(f"## スライド {num(n)}\n" + "\n".join(paras))
    return "\n\n".join(out)


def _xlsx(z: zipfile.ZipFile) -> str:
    import sheet_read
    return "\n\n".join(f"## シート {s['name']}\n" + "\n".join("\t".join(r) for r in s["rows"]) for s in sheet_read.as_rows(sheet_read.read(z)))


def extract_text(f: Path) -> str | None:
    ext = f.suffix.lower()
    fn = {".docx": _docx, ".docm": _docx, ".pptx": _pptx, ".pptm": _pptx, ".xlsx": _xlsx, ".xlsm": _xlsx}.get(ext)
    if not fn:
        return None
    with zipfile.ZipFile(f) as z:
        return fn(z)
