"""The comment at the end of a document: cover, contents, and numbers compared with the material."""
import io
import sys
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent / "tools")]
import chat_files
import doc_proof
from make_xlsx import make

BODY = """# 試行のお願い

問い合わせは1,240件、2年前の1.6倍になった。目標は3か月で40%減。

## 費用の内訳

| 項目 | 金額 |
|---|---|
| 設定 | 180,000円 |
| 教育 | 90,000円 |
| 合計 | 270,000円 |

```
timeout = 45分
```
"""
FACTS = """
<!-- doc
cover: {subtitle: 3か月の試行, to: 部長会, date: 2026年12月18日}
sources: [memo.md, cost.xlsx]
refs:
  - {text: "1,240件", from: memo.md, quote: "問い合わせは1,240件。2年前は780件"}
  - {text: "1.6倍", calc: "1240 / 780"}
  - {table: 費用の内訳, from: cost.xlsx}
  - {text: "270,000円", calc: "180000 + 90000"}
  - {text: "3か月", note: 試行の期間}
  - {text: "40%", note: 試行の目標}
-->
"""


class DocProofTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.ws = Path(tmp.name)
        self.dir = self.ws / "docs"
        self.dir.mkdir()
        (self.dir / "memo.md").write_text("## 件数\n11月の問い合わせは**1,240件**。2年前は780件。\n", encoding="utf-8")
        make(self.dir / "cost.xlsx", {"見積もり": [["項目", None, "金額"], ["設定", None, 180000], ["教育", None, 90000]]})

    def check(self, body=BODY, facts=FACTS):
        path = self.dir / "proposal.md"
        path.write_text(body + facts, encoding="utf-8")
        return doc_proof.check_file(path, self.ws)

    def states(self, got):
        return [r["state"] for r in got["refs"]]

    def test_everything_has_an_origin(self):
        got = self.check()
        self.assertEqual(self.states(got), ["ok", "calc", "ok", "calc", "assumed", "assumed"])
        self.assertEqual((got["bad"], got["open"], got["values"], got["total"]), (0, [], 0, 6))   # nothing from the code block
        self.assertEqual((got["cover"], got["toc"]), ({"subtitle": "3か月の試行", "to": "部長会", "date": "2026年12月18日"}, True))
        self.assertEqual(got["refs"][0]["path"], str(self.dir / "memo.md"))

    def test_a_changed_number_is_found(self):
        self.assertEqual(self.states(self.check(BODY.replace("1,240件", "1,420件")))[:2], ["gone", "calc"])   # one mistake, one warning
        got = self.check(BODY.replace("90,000円", "95,000円", 1))
        self.assertEqual(got["refs"][2]["state"], "number")
        (self.dir / "memo.md").write_text("問い合わせは1,310件。2年前は780件。", encoding="utf-8")
        self.assertEqual(self.states(self.check())[0], "quote")

    def test_numbers_without_an_origin(self):
        got = self.check(BODY + "\n初回回答は平均4.2時間。\n", FACTS.replace("  - {table: 費用の内訳, from: cost.xlsx}\n", ""))
        self.assertIn({"text": "4.2時間", "line": BODY.count("\n") + 2}, got["open"])
        self.assertGreater(len(got["open"]) + got["values"], 1)

    def test_without_the_comment_nothing_is_asked(self):
        got = self.check(facts="")
        self.assertEqual((got["used"], got["open"], got["cover"], got["toc"]), (False, [], {}, False))
        self.assertFalse(self.check(facts="\n<!-- doc\ntoc: false\ncover: {to: 部長会}\n-->\n")["toc"])

    def test_a_broken_comment_names_its_line(self):
        got = self.check(facts="\n<!-- doc\ntoc: true\nrefs: [{text: \"1\n-->\n")
        self.assertEqual((got["bad"], got["problem"]), (1, "文書の情報を読めません"))
        self.assertGreater(got["line"], BODY.count("\n"))
        self.assertIn(f"L{got['line']}", doc_proof.report(self.dir / "proposal.md", self.ws)[0][0])
        self.assertTrue(self.check(facts="\n<!-- doc\nrefs: none\n-->\n")["problem"])

    def test_material_outside_the_folders_is_denied(self):
        def allowed(path):
            raise PermissionError(path)
        got = doc_proof.check_file(self.dir / "proposal.md", self.ws, allowed) if self.check() else None
        self.assertEqual(self.states(got)[0], "denied")

    def test_commands(self):
        self.check()
        for args, code, words in ((["check", str(self.dir / "proposal.md")], 0, "cover"), (["material", str(self.dir)], 0, "1,240件"),
                                  (["check", str(self.dir / "none.md")], 1, "ありません"), (["material"], 2, "doc check")):
            out = io.StringIO()
            with redirect_stdout(out):
                self.assertEqual(doc_proof.cli(args, self.ws), code, args)
            self.assertIn(words, out.getvalue())

    def test_empty_cells_keep_their_column(self):
        self.assertEqual(chat_files.extract_text(self.dir / "cost.xlsx"), "## シート 見積もり\n項目\t\t金額\n設定\t\t180000\n教育\t\t90000")


if __name__ == "__main__":
    unittest.main()
