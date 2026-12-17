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


pack_register("slide-deck", jpeg={"/api/pack-image/slide-deck": slide_deck_image}, cli={"slides": slide_deck_cli})
