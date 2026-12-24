import re
import unittest
from pathlib import Path

SOURCE = Path(__file__).resolve().parents[1] / "tools" / "parts" / "18_serve.py"


class GetRoutesTest(unittest.TestCase):
    def test_every_handled_route_passes_the_entry_list(self):
        """_doc_api answers 404 for a path outside its list, even when a branch below handles it."""
        text = SOURCE.read_text(encoding="utf-8")
        body = text[text.index("def _doc_api("):text.index("def _calendar_links(")]
        entry = next(line for line in body.splitlines() if 'if u.path not in ("/api/settings"' in line)
        allowed = set(re.findall(r'"(/api/[^"]+)"', entry))
        below = body[body.index(entry) + len(entry):]
        handled = set(re.findall(r'u\.path == "(/api/[^"]+)"', below))
        self.assertIn("/api/routines", handled)
        self.assertEqual(handled - allowed, set())


if __name__ == "__main__":
    unittest.main()
