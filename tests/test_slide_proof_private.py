"""Keep private file fixtures in the development suite, outside the shipped skill."""
import runpy
import tempfile
import unittest
from pathlib import Path


class SlideProofPrivacy(unittest.TestCase):
    def test_private_source_is_denied(self):
        path = Path(__file__).resolve().parents[1] / "packs/slide-deck/skills/slide-deck/proof.py"
        proof = runpy.run_path(str(path))
        with tempfile.TemporaryDirectory() as tmp:
            ws = Path(tmp)
            fixture = ws / ".env"
            fixture.write_text("LIMIT=5件", encoding="utf-8")
            ref = {"text": "5件", "from": str(fixture), "quote": "5件"}
            slide = {"id": "s1", "kind": "chart", "message": "5件", "body": {}, "refs": [ref]}
            result = proof["check"]({"slides": [slide]}, proof["Library"](ws))
            self.assertEqual(result["slides"]["s1"]["refs"][0]["state"], "denied")
