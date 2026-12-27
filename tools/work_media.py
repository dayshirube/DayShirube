"""Read PDF and image snapshots locally. Never pass paths or image data to the model."""
from __future__ import annotations

import json
import shutil
import subprocess
import sys
import threading
import time

FORMATS = {".pdf": "PDF", ".png": "PNG", ".jpg": "JPEG", ".jpeg": "JPEG"}
MAX_BYTES = 10 * 1024 * 1024
MAX_PAGES = 20
TIMEOUT = 25
ERROR = "PDF・画像の文字を読み取れません。保護や破損、文字の有無を確認してください。"
LIMIT_ERROR = "PDF・画像は1件10MB、PDFは20ページ、読み取った文字は8,000文字までです。"
MISSING = "このPCでは文字を読み取れません。PDFにはPoppler、画像にはTesseractが必要です。"

# Use the same in-memory bytes that were hashed. Vision receives no file URL.
_MAC = r"""
ObjC.import('Vision')
ObjC.import('PDFKit')
ObjC.import('AppKit')
function ocr(data) {
    const req = $.VNRecognizeTextRequest.alloc.init
    req.recognitionLanguages = ['ja-JP', 'en-US']
    const handler = $.VNImageRequestHandler.alloc.initWithDataOptions(data, {})
    if (!handler.performRequestsError($.NSArray.arrayWithObject(req), null)) throw Error()
    return ObjC.unwrap(req.results).map(row =>
        ObjC.unwrap(row.topCandidates(1).firstObject.string)).join('\n')
}
function run(args) {
    const data = $.NSFileHandle.fileHandleWithStandardInput.readDataToEndOfFile
    if (args[0] !== 'PDF') {
        const rep = $.NSBitmapImageRep.imageRepWithData(data)
        if (!rep || rep.isNil() || rep.pixelsWide * rep.pixelsHigh > 40000000) throw Error()
        return JSON.stringify([ocr(data)])
    }
    const doc = $.PDFDocument.alloc.initWithData(data)
    if (!doc || doc.isNil() || doc.isEncrypted || !doc.allowsCopying || !doc.pageCount) throw Error()
    if (doc.pageCount > Number(args[1])) return 'null'
    const pages = []
    let total = 0
    for (let i = 0; i < doc.pageCount; i++) {
        const page = doc.pageAtIndex(i)
        let text = ObjC.unwrap(page.string) || ''
        if (!text.trim()) {
            const size = page.boundsForBox(0).size
            const scale = 2000 / Math.max(size.width, size.height)
            const image = page.thumbnailOfSizeForBox($.NSMakeSize(size.width*scale, size.height*scale), 0)
            text = ocr(image.TIFFRepresentation)
        }
        total += text.length
        if (total > Number(args[2])*2) return 'null'
        pages.push(text)
    }
    return JSON.stringify(pages)
}
"""


def _portable(run, pdf):
    def ocr(image):
        # Use installed Japanese and/or English data without downloading anything.
        langs = run(["tesseract", "--list-langs"], b"").decode().splitlines()
        language = "+".join(x for x in ("jpn", "eng") if x in langs)
        if not language:
            raise ValueError(MISSING)
        return run(["tesseract", "stdin", "stdout", "-l", language], image).decode()

    if not pdf:
        return [ocr(None)]
    pages = run(["pdftotext", "-enc", "UTF-8", "-l", str(MAX_PAGES + 1), "-", "-"]).decode().split("\f")
    if not pages[-1].strip():
        pages.pop()
    if len(pages) > MAX_PAGES:
        raise ValueError(LIMIT_ERROR)
    for i, page in enumerate(pages):
        if not page.strip():
            image = run(["pdftoppm", "-f", str(i+1), "-l", str(i+1), "-singlefile",
                         "-scale-to", "2000", "-png", "-"])
            pages[i] = ocr(image)
    return pages


def extract(raw, ext, limit, deadline):
    if len(raw) > MAX_BYTES:
        raise ValueError(LIMIT_ERROR)
    fmt = FORMATS[ext]
    signature = {"PNG": b"\x89PNG\r\n\x1a\n", "JPEG": b"\xff\xd8\xff", "PDF": b"%PDF-"}[fmt]
    if not raw.startswith(signature):
        raise ValueError(ERROR)

    def run(args, data=None):
        binary = shutil.which(args[0])
        if not binary:
            raise ValueError(MISSING)
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            raise ValueError(ERROR)
        return subprocess.run([binary, *args[1:]], input=raw if data is None else data, check=True,
                              stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=remaining).stdout

    try:
        if sys.platform == "darwin":
            pages = json.loads(run(["/usr/bin/osascript", "-l", "JavaScript", "-e", _MAC,
                                    fmt, str(MAX_PAGES), str(limit)]))
        else:
            pages = _portable(run, fmt == "PDF")
    except (subprocess.SubprocessError, OSError, UnicodeError, json.JSONDecodeError):
        raise ValueError(ERROR) from None
    if pages is None:
        raise ValueError(LIMIT_ERROR)
    if not pages or any(not page.strip() for page in pages):
        raise ValueError(ERROR)
    text = "\n\n".join(page.strip() for page in pages)
    if len(text) > limit:
        raise ValueError(LIMIT_ERROR)
    return text


# A preview is normally read again at enqueue and dispatch. Keep only validated
# text briefly in memory, never the bytes, and always rehash the file on access.
_cache = {}
_lock = threading.Lock()


def _expire():
    with _lock:
        _cache.clear()


def read(raw, ext, version, limit, deadline, validate):
    key = (version, FORMATS[ext])
    with _lock:
        text = _cache.get(key)
    if text is None:
        text = extract(raw, ext, limit, deadline)
    validate(text)
    with _lock:
        if not _cache:
            timer = threading.Timer(120, _expire)
            timer.daemon = True
            timer.start()
        if len(_cache) >= 5 and key not in _cache:
            _cache.pop(next(iter(_cache)))
        _cache[key] = text
    return text
