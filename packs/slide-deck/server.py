"""Slides pack: serves the pictures of a deck to the screen and runs the AI's helper (`tasks.py slides ...`).

Decks themselves are records in data/pack-store/slide-deck/ and go through the shared /api/pack-store.
"""
from __future__ import annotations

# Photos and logos belong to the person and are backed up with data/. Thumbnails are redrawn from the .pptx at any
# time, so they stay out of the backup.
_SD_ROOTS = {"media": ("data", "slide-deck", "media"), "brands": ("data", "slide-deck", "brands"),
             "thumbs": (".bridge", "slide-deck", "thumbs")}
_SD_TYPES = {".png", ".jpg", ".jpeg", ".webp"}


def slide_deck_image(query) -> bytes:
    """One picture by the path written in the record (media/<deck>/x.jpg, thumbs/<deck>/<revision>/slide-1.png)."""
    parts = ((query or {}).get("path") or [""])[0].split("/")
    if len(parts) < 2 or parts[0] not in _SD_ROOTS or any(p in ("", ".", "..") or "\\" in p or ":" in p for p in parts):
        raise ValueError("bad picture path")
    root = ROOT.joinpath(*_SD_ROOTS[parts[0]]).resolve()
    target = root.joinpath(*parts[1:]).resolve()
    if not target.is_relative_to(root) or target.suffix.lower() not in _SD_TYPES:
        raise ValueError("bad picture path")
    return target.read_bytes()


def slide_deck_cli(argv) -> int:
    """argv is the whole command line: tasks.py slides <command> ..."""
    script = APP / "packs" / "slide-deck" / "skills" / "slide-deck" / "deck.py"
    return subprocess.run([sys.executable, str(script), *argv[2:]], env={**os.environ, "BRIDGE_HOME": str(ROOT), "PYTHONUTF8": "1"}).returncode


def slide_deck_clipboard(req):
    """Save a browser-normalized PNG under its digest, never under a client path."""
    import base64
    import hashlib
    import struct
    import zlib
    import tempfile

    payload = req.get("png") if isinstance(req, dict) else None
    if not isinstance(payload, str) or not 0 < len(payload) <= 12 * 1024 * 1024:
        raise ValueError("Invalid clipboard image size")
    raw = base64.b64decode(payload, validate=True)
    if not raw.startswith(b"\x89PNG\r\n\x1a\n") or len(raw) < 45:
        raise ValueError("Expected a PNG")
    width, height = struct.unpack_from(">II", raw, 16)
    if not (0 < width <= 2560 and 0 < height <= 2560):
        raise ValueError("Invalid PNG dimensions")
    offset, pixels = 8, False
    while offset + 12 <= len(raw):
        size, tag = struct.unpack_from(">I4s", raw, offset)
        end = offset + size + 8
        if end + 4 > len(raw) or zlib.crc32(raw[offset + 4:end]) != struct.unpack_from(">I", raw, end)[0]:
            raise ValueError("Invalid PNG chunk")
        if offset == 8 and (tag != b"IHDR" or size != 13):
            raise ValueError("Missing PNG header")
        offset = end + 4
        if tag == b"IDAT":
            pixels = True
        if tag == b"IEND":
            if not pixels or size or offset != len(raw):
                raise ValueError("Invalid PNG end")
            break
    else:
        raise ValueError("Truncated PNG")

    folder = ROOT
    for part in (*_SD_ROOTS["media"], "clipboard"):
        folder = folder / part
        if folder.is_symlink():
            raise ValueError("Invalid media folder")
        folder.mkdir(exist_ok=True)
    name = hashlib.sha256(raw).hexdigest() + ".png"
    target = folder / name
    if target.is_symlink():
        raise ValueError("Invalid image path")
    if not target.exists():
        with tempfile.NamedTemporaryFile(dir=folder, delete=False) as tmp:
            tmp.write(raw)
        os.replace(tmp.name, target)
    return {"image": "media/clipboard/" + name}


def slide_deck_proof(req):
    """Compare the numbers of a deck with the material they came from. Only files the screen may open are read."""
    key = req.get("key") if isinstance(req, dict) else None
    if not isinstance(key, str) or not re.fullmatch(r"[a-z0-9_-]{1,40}", key):
        raise ValueError("bad deck id")
    folder = str(APP / "packs" / "slide-deck" / "skills" / "slide-deck")
    if folder not in sys.path:
        sys.path.append(folder)
    import proof

    record = ROOT / "data" / "pack-store" / "slide-deck" / "group-decks" / f"{key}.json"
    deck = json.loads(record.read_text(encoding="utf-8")).get("deck") or {}
    return proof.check(deck, proof.Library(ROOT, doc_safe_any))


pack_register("slide-deck", post={"/api/slide-deck/clipboard": slide_deck_clipboard, "/api/slide-deck/proof": slide_deck_proof},
              jpeg={"/api/pack-image/slide-deck": slide_deck_image}, cli={"slides": slide_deck_cli})
