"""The Mac slide helpers of the slide-deck pack, run against stand-ins for Keynote and Quick Look."""
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
import zipfile

SCRIPTS = Path(__file__).resolve().parents[1] / "packs/slide-deck/skills/pptx-mac/scripts"

# The stand-in keeps one line per open document in $STATE.
OSASCRIPT = """#!/bin/sh
cat > "$STATE.script"
[ ! -f "$STATE.deny" ] || { echo "access denied (-10004)" >&2; exit 1; }
if grep -q "as slide images" "$STATE.script"; then
  mkdir -p "$3"; for i in 001 002; do echo "$i" > "$3/slides.$i.png"; done
  if [ -f "$STATE.partial" ]; then
    echo keep > "$3/unexpected.txt"
    exit 1
  fi
  grep -vx "$2" "$STATE" > "$STATE.new" || true; mv "$STATE.new" "$STATE"
elif grep -qx "$2" "$STATE"; then echo yes; else echo no; fi
"""
OPEN = """#!/bin/sh
for f; do :; done
basename "$f" .pptx >> "$STATE"
"""
QLMANAGE = """#!/bin/sh
for f; do :; done
unzip -p "$f" ppt/presentation.xml > "$5/$(basename "$f").png"
"""


@unittest.skipUnless(sys.platform == "darwin", "macOS only")
class PptxMac(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.dir = Path(tmp.name).resolve()
        (self.dir / "bin").mkdir()
        for name, body in (("osascript", OSASCRIPT), ("open", OPEN), ("qlmanage", QLMANAGE)):
            f = self.dir / "bin" / name
            f.write_text(body, encoding="utf-8")
            f.chmod(0o755)
        self.state = self.dir / "state"
        self.state.write_text("someone else's work\n", encoding="utf-8")
        self.deck = self.dir / "my deck.pptx"
        with zipfile.ZipFile(self.deck, "w") as z:
            z.writestr("ppt/presentation.xml", '<p:sldIdLst><p:sldId id="1"/><p:sldId id="2"/></p:sldIdLst>')
        self.out = self.dir / "out"
        self.out.mkdir()
        (self.out / "keep.txt").write_text("keep", encoding="utf-8")

    def run_script(self, *command):
        env = {**os.environ, "PATH": f"{self.dir / 'bin'}:{os.environ['PATH']}", "STATE": str(self.state)}
        return subprocess.run([*command, str(self.deck), str(self.out)], env=env, capture_output=True, text=True, timeout=30)

    def test_keynote_leaves_other_documents_and_files_alone(self):
        r = self.run_script("sh", str(SCRIPTS / "keynote.sh"))
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual({p.name for p in self.out.iterdir()}, {"keep.txt", "slide-1.png", "slide-2.png"})
        self.assertEqual(self.state.read_text(encoding="utf-8"), "someone else's work\n")

    def test_keynote_stops_when_the_deck_is_already_open(self):
        self.state.write_text("my deck\n", encoding="utf-8")
        r = self.run_script("sh", str(SCRIPTS / "keynote.sh"))
        self.assertEqual(r.returncode, 1)
        self.assertIn("already open", r.stderr)
        self.assertEqual(self.state.read_text(encoding="utf-8"), "my deck\n")

    def test_partial_export_does_not_remove_unrelated_files(self):
        Path(f"{self.state}.partial").touch()
        r = self.run_script("sh", str(SCRIPTS / "keynote.sh"))
        self.assertNotEqual(r.returncode, 0)
        [unexpected] = self.out.glob(".keynote.*/slides/unexpected.txt")
        self.assertEqual(unexpected.read_text().strip(), "keep")
        self.assertEqual(list(self.out.rglob("*.png")), [])
        self.assertTrue((self.out / "keep.txt").is_file())

    def test_keynote_stops_at_once_when_control_is_refused(self):
        Path(f"{self.state}.deny").touch()
        r = self.run_script("sh", str(SCRIPTS / "keynote.sh"))
        self.assertEqual(r.returncode, 1)
        self.assertIn("Automation", r.stderr)
        self.assertEqual({p.name for p in self.out.iterdir()}, {"keep.txt"})

    def test_preview_puts_each_slide_first(self):
        r = self.run_script(sys.executable, str(SCRIPTS / "preview.py"))
        self.assertEqual(r.returncode, 0, r.stderr)
        for n in (1, 2):
            self.assertIn(f'<p:sldIdLst><p:sldId id="{n}"/>', (self.out / f"slide-{n}.png").read_text(encoding="utf-8"))


if __name__ == "__main__":
    unittest.main()
