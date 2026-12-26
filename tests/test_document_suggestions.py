"""Test local body search with a synthetic catalog."""
from pathlib import Path
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import document_suggestions


class BodySearch(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve()
        self.docs = []

    def add(self, name, text, project="p"):
        path = self.root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text)
        self.docs.append(dict(path=str(path), title=name, project=project, rel=name, size=path.stat().st_size))
        return path

    def test_filters_before_read(self):
        valid = self.add("note.md", "z" * 100 + "ＡＢＣ" + "z" * 100)
        self.add("other.md", "abc", "q")
        for name in ("archive/foo.md", "a.private.md", ".hidden/a.md", "foo.pdf", "secrets/a.txt", "TASKS.md"):
            self.add(name, "abc")
        self.add("big.txt", "a" * 1000001)
        alias = self.add("alias.md", "")
        alias.unlink()
        alias.symlink_to(valid)
        seen = []

        def read(doc):
            seen.append(doc["path"])
            raw = Path(doc["path"]).read_text()
            return 0, 0, raw.lower(), raw

        hits = document_suggestions.search(self.docs, "p", ["abc"], read)
        self.assertEqual(seen, [str(valid)])
        self.assertIn("ABC", hits[0]["snippet"])
        self.assertLess(len(hits[0]["snippet"]), 100)

    def test_common_and_nested_terms_do_not_fill_slots(self):
        for i in range(12):
            self.add(f"{i}.md", "販売管理 販売 管理")
        target = self.add("target.md", "販売管理 返品手順")

        def read(doc):
            raw = Path(doc["path"]).read_text()
            return 0, 0, raw.lower(), raw

        words = ["販売", "管理", "販売管理"]
        self.assertEqual(document_suggestions.search(self.docs, "p", words, read), [])
        hits = document_suggestions.search(self.docs, "p", words + ["返品手順"], read)
        self.assertEqual([hit["path"] for hit in hits], [str(target)])

    def test_weak_runner_up_is_omitted(self):
        best = self.add("a.md", "出荷 伝票")
        self.add("b.md", "棚卸")
        for i in range(8):
            self.add(f"{i}.md", "other")

        def read(doc):
            raw = Path(doc["path"]).read_text()
            return 0, 0, raw.lower(), raw

        hits = document_suggestions.search(self.docs, "p", ["棚卸", "出荷", "伝票"], read)
        self.assertEqual([hit["path"] for hit in hits], [str(best)])

    def test_distinctive_term(self):
        self.add("a.md", "棚卸")
        b = self.add("b.md", "棚卸 倉庫")
        hits = document_suggestions.search(self.docs, "p", ["棚卸", "倉庫"],
                                           lambda d: (0, 0, *(Path(d["path"]).read_text(),) * 2))
        self.assertEqual(hits[0]["path"], str(b))


if __name__ == "__main__":
    unittest.main()
