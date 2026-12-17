"""`tasks.py slides page`: the AI reads or changes one page while the person keeps the deck open."""
import io
import json
import sys
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest import mock

APP = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(APP / "packs/slide-deck/skills/slide-deck"))

import deck  # noqa: E402


class SlidePageTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        patch = mock.patch.object(deck, "STORE", Path(folder.name) / "group-decks")
        patch.start()
        self.addCleanup(patch.stop)
        self.rec = {"v": 1, "index": {}, "deck": {"id": "d1", "title": "Plan", "design": "clean", "thumbs": "thumbs/d1/r1", "updated": "old", "slides": [
            {"id": "s1", "kind": "title", "title": "Plan", "message": "", "body": {"subtitle": "Draft"}, "comments": []},
            {"id": "s2", "kind": "bullets", "title": "Why", "message": "Costs fall", "notes": "Say this", "source": "Survey",
             "body": {"items": [{"text": "One"}, {"text": "Two"}]}, "comments": []}]}}
        deck.save("d1", self.rec)

    def run_page(self, *args, stdin=""):
        out = io.StringIO()
        with redirect_stdout(out), mock.patch("sys.stdin", io.StringIO(stdin)):
            code = deck.cmd_page(["d1", *args])
        return code, out.getvalue()

    def page(self, i=1):
        return deck.load("d1")["deck"]["slides"][i]

    def test_reads_a_page_by_id_or_number(self):
        for name in ("s2", "2"):
            code, out = self.run_page(name)
            self.assertEqual((code, json.loads(out)["title"]), (0, "Why"))
        with self.assertRaises(SystemExit):
            self.run_page("s9")

    def test_changes_only_the_named_fields(self):
        code, out = self.run_page("s2", "--set", json.dumps({"message": "Costs halve", "body.items.1.text": "Second", "source": None}))
        self.assertEqual(code, 0, out)
        expected = {**self.rec["deck"]["slides"][1], "message": "Costs halve", "body": {"items": [{"text": "One"}, {"text": "Second"}]}}
        del expected["source"]
        self.assertEqual(self.page(), expected)
        saved = deck.load("d1")
        self.assertEqual(saved["deck"]["slides"][0], self.rec["deck"]["slides"][0])
        self.assertEqual(saved["deck"]["previewEdits"], {"revision": "thumbs/d1/r1", "ids": ["s2"]})
        self.assertNotEqual(saved["deck"]["updated"], "old")
        self.assertEqual(saved["index"]["count"], 2)

    def history(self):
        path = deck.STORE.with_name("group-history") / "d1.json"
        return json.loads(path.read_text(encoding="utf-8"))["pages"] if path.exists() else {}

    def test_keeps_what_the_page_was(self):
        before = {k: v for k, v in self.page().items() if k not in ("id", "comments")}
        self.run_page("s2")
        self.run_page("s2", "--set", '{"message": "Costs fall"}')
        self.assertEqual(self.history(), {}, "nothing was changed")
        self.run_page("s2", "--set", '{"message": "Costs halve"}')
        self.run_page("s2", "--set", '{"body.items.0.text": "First"}')
        versions = self.history()["s2"]
        self.assertEqual([v["page"]["message"] for v in versions], ["Costs fall", "Costs halve"])
        self.assertEqual((versions[0]["by"], versions[0]["page"]), ("ai", before))
        self.assertEqual(versions[1]["page"]["body"], before["body"], "the change did not reach into the kept version")

    def test_knows_which_version_the_picture_shows(self):
        self.rec["deck"]["thumb_ids"] = ["s1", "s2"]
        deck.save("d1", self.rec)
        for text in ("A", "B"):
            self.run_page("s2", "--set", json.dumps({"message": text}))
        self.assertEqual([v.get("picture") for v in self.history()["s2"]], ["thumbs/d1/r1", None])

    def test_drops_the_oldest_versions(self):
        for i in range(25):
            self.run_page("s2", "--set", json.dumps({"message": f"Try {i}"}))
        self.assertEqual([v["page"]["message"] for v in self.history()["s2"]][::19], ["Try 4", "Try 23"])
        for i in range(6):
            self.run_page("s1", "--set", json.dumps({"notes": str(i) * 50_000}))
        kept = self.history()
        self.assertNotIn("s2", kept)
        self.assertEqual([v["page"]["notes"][0] for v in kept["s1"]], ["1", "2", "3", "4"])

    def test_script_alone_keeps_the_picture(self):
        self.assertEqual(self.run_page("s2", "--set", "-", stdin='{"notes": "Slowly"}')[0], 0)
        self.assertEqual(self.page()["notes"], "Slowly")
        self.assertNotIn("previewEdits", deck.load("d1")["deck"])

    def test_places_and_styles_an_element(self):
        self.assertEqual(self.run_page("s2", "--set", '{"canvas.edits.text-1.fontSize": 30}')[0], 0)
        self.assertEqual(self.page()["canvas"], {"kind": "bullets", "edits": {"text-1": {"fontSize": 30}}, "added": []})
        self.assertEqual(self.run_page("s2", "--set", '{"canvas.edits.text-1.x": 1}')[0], 0)
        self.assertEqual(self.page()["canvas"]["edits"]["text-1"], {"fontSize": 30, "x": 1})

    def test_refuses_what_would_break_the_deck(self):
        before = deck.load("d1")
        self.assertEqual(self.run_page("s2", "--set", '{"kind": "poster"}')[0], 1)
        for bad in ('{"id": "s7"}', '{"body.items.5.text": "x"}', '{"body.items.0": null}', '{"message.text": "x"}', "{}", "[1]", "{"):
            with self.assertRaises(SystemExit, msg=bad):
                self.run_page("s2", "--set", bad)
        self.assertEqual(deck.load("d1"), before)


if __name__ == "__main__":
    unittest.main()
