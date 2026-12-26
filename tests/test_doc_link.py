"""Numbers of a document that follow an Excel file (tools/doc_link.py)."""
import contextlib
import io
import sys
import tempfile
import unittest
from decimal import Decimal
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / "tools"), str(ROOT / "tests")]
import doc_link
import doc_proof
import sheet_book
import sheet_make
from number_proof import Library, amounts

SPEC = {"sheets": [{"name": "見積もり", "blocks": [
    {"inputs": [{"name": "期間", "value": 3, "unit": "か月"}, {"name": "上限", "value": 600000, "unit": "円"}]},
    {"table": "費用", "columns": ["項目", {"name": "単価", "unit": "円"}, "数量", {"name": "金額", "unit": "円", "formula": "=[単価]*[数量]"},
                                {"name": "割合", "unit": "%", "formula": "=[金額]/SUM(費用[金額])"}, "備考"],
     "rows": [["利用料", 140000, "=期間", None, None, "月ごと"], ["設定", 180000, 1]], "total": {"金額": "sum"}, "from": "見積書"},
    {"checks": [{"name": "上限に収まる", "formula": "=費用[合計,金額]<=上限"}]}]}]}
TEXT = """# お願い

**3か月**で、費用の合計は**60万円**です。上限は60万円です。利用料が70%を占めます。

## 内訳

| 項目 | 金額（円） | 割合 | 備考 |
|---|---|---|---|
| 利用料(3か月) | 420,000円 | 70% | 月14万円 |
| 設定 | 180,000円 | 30% | |
| 合計 | 600,000円 | | |

[3か月の計画](3か月.md) `3か月`

```mermaid
flowchart LR
  A["3か月"]
```
"""
REFS = """
<!-- doc
cover: {subtitle: 3か月の試行}
refs:
  - {text: "3か月", from: 費用.xlsx, cell: 期間}
  - {text: "費用の合計は60万円", from: 費用.xlsx, cell: "費用[合計,金額]"}
  - {text: "60万円", note: 部長会の上限}
  - {text: "月14万円", from: 費用.xlsx, cell: "費用[利用料,単価]"}
  - text: "利用料が70%"
    from: 費用.xlsx
    cell: 見積もり!E7
  - {table: 内訳, from: 費用.xlsx, cells: 費用}
-->
"""


def value(raw, text):
    seen = amounts(text)
    return doc_link.Value(("S", 1, 1), Decimal(str(raw)), seen[0], text)


class Style(unittest.TestCase):
    def test_a_number_keeps_the_way_it_was_written(self):
        for old, raw, text, want in (
                ("60万円", 705000, "705,000円", "70.5万円"), ("60万円", 712345, "712,345円", "712,345円"), ("60万円", 9000, "9,000円", "9,000円"),
                ("6,000万円", 125000000, "125,000,000円", "1億2,500万円"), ("1億2,000万円", 95000000, "95,000,000円", "9,500万円"), ("1.2億円", 150000000, "150,000,000円", "1.5億円"),
                ("1,240件", 1300, "1,300件", "1,300件"), ("1240件", 1300, "1,300", "1300件"), ("300 件", 1300, "1,300", "1,300 件"), ("57%", 0.6149, "61.5%", "61%"),
                ("45.0%", 0.5, "50.0%", "50.0%"), ("0%", 0.004, "0.4%", "0.4%"), ("1.6倍", 2.04, "2.04", "2.0倍"), ("4割", 0.45, "45%", "4.5割"), ("3か月", 4, "4か月", "4か月"), ("9.5時間", 8.25, "8.25", "8.25時間")):
            self.assertEqual(doc_link.restyle(old, value(raw, text)), want, (old, text))
        self.assertEqual(doc_link.restyle("70万円", value(712345, "712,345円"), rough=True), "71万円")

    def test_only_percentages_and_rough_numbers_may_be_rounded(self):
        fits = lambda text, raw, shown, rough=False: doc_link.fits(amounts(text)[0], value(raw, shown), rough)   # noqa: E731
        self.assertTrue(fits("57%", 0.5702, "57.0%"))
        self.assertTrue(fits("60万円", 600000, "600,000円"))
        self.assertFalse(fits("60万円", 604000, "604,000円"))
        self.assertTrue(fits("60万円", 604000, "604,000円", True))
        self.assertFalse(fits("3人", 3, "3か月"))


class Links(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.ws = Path(temp.name)
        self.dir = self.ws / "data/docs/faq"
        self.dir.mkdir(parents=True)
        self.book, self.doc = self.dir / "費用.xlsx", self.dir / "お願い.md"
        self.book.write_bytes(sheet_make.Maker(SPEC).build())
        self.doc.write_text(TEXT + REFS, encoding="utf-8")

    def set(self, **changes):
        data, _ = sheet_book.change(self.book, changes)
        self.book.write_bytes(data)

    def plan(self, text=None):
        return doc_link.plan(text or self.doc.read_text(encoding="utf-8"), Library(self.ws, None, self.dir))

    def states(self, text=None):
        got = doc_proof.check(text or self.doc.read_text(encoding="utf-8"), Library(self.ws, None, self.dir))
        return [r["state"] for r in got["refs"]], got

    def cli(self, *args):
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            code = doc_proof.cli(list(args), self.ws)
        return code, out.getvalue()

    def test_nothing_to_do_while_they_agree(self):
        states, got = self.states()
        self.assertEqual((states, got["open"], got["values"], got["checks"]), (["ok", "ok", "assumed", "ok", "ok", "ok"], [], 0, []))
        self.assertEqual(got["refs"][1]["spot"], ["見積もり", 9, 4])
        self.assertEqual((self.plan()["changes"], self.plan()["open"]), ([], []))

    def test_changed_numbers_are_found_and_written_again(self):
        self.set(期間="4")
        states, got = self.states()
        self.assertEqual(states, ["moved", "moved", "assumed", "ok", "moved", "moved"])
        self.assertEqual(got["refs"][1]["detail"], "60万円 → 74万円")
        self.assertEqual([x["text"] for x in got["checks"]], ["上限に収まる"])
        plan = self.plan()
        for words in ("**4か月**で、費用の合計は**74万円**です。上限は60万円です。利用料が76%を占めます。", "| 利用料(4か月) | 560,000円 | 76% | 月14万円 |",
                      "| 設定 | 180,000円 | 24% | |", "| 合計 | 740,000円 | | |", "[4か月の計画](3か月.md) `3か月`", 'A["3か月"]',
                      "cover: {subtitle: 4か月の試行}", '{text: "4か月", from', '{text: "費用の合計は74万円", from', '- text: "利用料が76%"', '{text: "60万円", note'):
            self.assertIn(words, plan["text"])
        self.assertEqual(len(plan["open"]), 1)
        self.assertIn("diagram", plan["open"][0])
        self.assertEqual(self.states(plan["text"])[0], ["ok", "ok", "assumed", "ok", "ok", "ok"])
        self.assertEqual(self.plan(plan["text"])["changes"], [])

    def test_a_piece_of_a_date_is_not_the_number(self):
        text = """12月3か月分。12月3日に始め、2026年12月3日に見直す。月3日使う。

<!-- doc
refs:
  - {text: "月3日", from: 費用.xlsx, cell: 期間}
-->
"""
        self.set(期間="4")
        plan = self.plan(text)
        self.assertIn("12月3か月分。12月3日に始め、2026年12月3日に見直す。月4日使う。", plan["text"])
        self.assertIn('{text: "月4日", from', plan["text"])

    def test_one_text_with_two_origins_is_left_to_a_person(self):
        self.set(期間="4")
        text = (TEXT + REFS).replace('"費用の合計は60万円", from', '"60万円", from')
        plan = self.plan(text)
        self.assertIn("費用の合計は**60万円**です。上限は60万円です", plan["text"])
        self.assertTrue(any("two different origins" in x for x in plan["open"]))

    def test_places_that_are_not_there(self):
        for cell, words in (("費用[保守,金額]", "保守"), ("費用[合計,税]", "税"), ("経費[合計,金額]", "no table 経費"), ("人数", "no cell 人数"), ("見積もり!A8", "not a number")):
            states, got = self.states((TEXT + REFS).replace("費用[合計,金額]", cell))
            self.assertEqual(states[1], "cell", cell)
            self.assertIn(words, got["refs"][1]["hint"])
        self.book.unlink()
        self.assertEqual(self.states()[0][:2], ["missing", "missing"])

    def test_rows_that_differ(self):
        spec = {"sheets": [{"name": "見積もり", "blocks": [SPEC["sheets"][0]["blocks"][0], {**SPEC["sheets"][0]["blocks"][1],
                "rows": [["利用料", 140000, "=期間"], ["設定", 180000, 1], ["保守", 10000, 0]]}]}]}
        self.book.write_bytes(sheet_make.Maker(spec).build())
        states, got = self.states()
        self.assertEqual(states[-1], "rows")
        self.assertIn("another row: 保守", got["refs"][-1]["hint"])
        states, got = self.states((TEXT + REFS).replace("| 設定 |", "| 研修 |"))
        self.assertIn("the row 研修 is not", got["refs"][-1]["hint"])

    def test_a_loss_gets_its_sign_in_a_table_and_a_new_sentence_in_the_text(self):
        spec = {"sheets": [{"name": "S", "blocks": [{"table": "収支", "columns": ["月", {"name": "利益", "unit": "円"}], "rows": [["1月", -5000], ["2月", 8000]]}]}]}
        self.book.write_bytes(sheet_make.Maker(spec).build())
        text = """## 収支

| 月 | 利益 |
|---|---|
| 1月 | 3,000円 |
| 2月 | ▲1,000円 |

1月は3,000円の黒字。2月は5千円。

<!-- doc
refs:
  - {table: 収支, from: 費用.xlsx, cells: 収支}
  - {text: "1月は3,000円", from: 費用.xlsx, cell: "収支[1月,利益]"}
  - {text: "2月は5千円", from: 費用.xlsx, cell: "収支[2月,利益]"}
-->
"""
        plan = self.plan(text)
        self.assertIn("| 1月 | ▲5,000円 |\n| 2月 | 8,000円 |", plan["text"])
        self.assertIn("1月は3,000円の黒字。2月は8千円。", plan["text"])
        self.assertTrue(any("-5,000円" in x for x in plan["open"]), plan["open"])

    def test_commands(self):
        before = self.doc.read_bytes()
        self.assertEqual(self.cli("sync", str(self.doc))[0], 0)
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            sheet_book.cli(["set", str(self.book), "期間=4"], self.ws)
        self.assertIn("お願い.md: 4 to change", out.getvalue())
        self.assertIn("would change", self.cli("sync", str(self.book), "--dry")[1])
        self.assertEqual(self.doc.read_bytes(), before)
        self.doc.with_suffix(".docx").touch()
        code, said = self.cli("sync", str(self.book))   # every document that follows the workbook
        self.assertEqual(code, 1)   # over the limit, and the diagram
        for words in ("60万円 → 74万円", "Excel says 要確認: 上限に収まる", "doc word"):
            self.assertIn(words, said)
        self.assertIn("74万円", self.doc.read_text(encoding="utf-8"))
        self.assertEqual([p.read_bytes() for p in (self.ws / ".bridge/doc-backup").iterdir()], [before])

    def test_windows_line_ends_stay(self):
        self.doc.write_bytes((TEXT + REFS).replace("\n", "\r\n").encode("utf-8"))
        self.set(期間="4")
        self.cli("sync", str(self.doc))
        data = self.doc.read_bytes()
        self.assertEqual(data.count(b"\n"), data.count(b"\r\n"))
        self.assertIn("4か月".encode(), data)

    def test_the_screen_lists_the_documents_it_may_open(self):
        self.set(期間="4")
        self.assertEqual([(x["name"], x["moved"]) for x in sheet_book.screen(self.book, self.ws, None)["documents"]], [("お願い.md", 4)])

        def denied(path):
            raise PermissionError(path)
        self.assertEqual(sheet_book.screen(self.book, self.ws, denied)["documents"], [])


if __name__ == "__main__":
    unittest.main()
