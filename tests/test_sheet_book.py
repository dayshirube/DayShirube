"""Excel files with formulas: the calculation, a new workbook, changing a value, and the check (tools/sheet_*.py)."""
import contextlib
import datetime as dt
import io
import re
import sys
import tempfile
import unittest
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / "tools"), str(ROOT / "tests")]
import sheet_book
import sheet_calc
import sheet_make
import sheet_read
from make_xlsx import make

SPEC = {"title": "試行の費用", "sheets": [
    {"name": "見積もり", "blocks": [
        {"inputs": [{"name": "期間", "value": 3, "unit": "か月", "from": "memo.md", "quote": "期間は1月から3月の3か月"},
                    {"name": "上限", "value": 600000, "unit": "円", "note": "仮定"}]},
        {"table": "費用", "columns": ["項目", {"name": "単価", "unit": "円"}, "数量", {"name": "金額", "unit": "円", "formula": "=[単価]*[数量]"}],
         "rows": [["利用料", 90000, "=期間"], ["設定", 180000, 1]], "total": {"金額": "sum"}, "from": "cost.xlsx"},
        {"checks": [{"name": "上限に収まる", "formula": "=費用[合計,金額]<=上限"}]}]},
    {"name": "月 ごと", "blocks": [
        {"table": "残高", "columns": ["月", {"name": "残り", "formula": "=前[残り]-費用[利用料,単価]"}],
         "rows": [["1月", "=上限-費用[設定,金額]"], ["2月"]]}]}]}


def value(formula, cells=None, names=None):
    book = sheet_calc.Book({"S": {**(cells or {}), (50, 50): formula}}, names or {})
    results, lost = book.results()
    return lost.get(("S", 50, 50)) or results["S", 50, 50]


class Calculation(unittest.TestCase):
    CELLS = {(1, 1): "a", (1, 2): 10.0, (2, 1): "b", (2, 2): 20.0, (3, 1): "a", (3, 2): 5.0}

    def test_results(self):
        for formula, want in {
            "=1+2*3^2": 19, "=-2^2": 4, "=10%*50": 5, '="a"&1': "a1", "=(1+2)*3": 9, "=2>=2": True,
            "=SUM(B1:B3)": 35, "=SUM(B:B)": 35, '=SUMIF(A1:A3,"a",B1:B3)': 15, '=COUNTIF(B1:B3,">=10")': 2, "=AVERAGE(B1:B3)": 35 / 3,
            '=VLOOKUP("b",A1:B3,2,FALSE)': 20, '=INDEX(B1:B3,MATCH("b",A1:A3,0))': 20, "=SUMPRODUCT(B1:B3,B1:B3)": 525,
            "=ROUND(2.5,0)": 3, "=ROUND(-2.5,0)": -3, "=ROUND(1.005,2)": 1.01, "=ROUNDDOWN(1999,-3)": 1000, "=MOD(-3,5)": 2,
            '=IF(1>2,1/0,"fine")': "fine", "=IFERROR(1/0,7)": 7, "=EDATE(DATE(2026,1,31),1)": sheet_calc.serial(dt.date(2026, 2, 28)),
            "=ROUND(PMT(0.01,12,-1000),2)": 88.85, "=rate*100": 10,
        }.items():
            got = value(formula, self.CELLS, {"rate": "0.1"})
            (self.assertAlmostEqual if isinstance(want, (int, float)) and not isinstance(want, bool) else self.assertEqual)(got, want, msg=formula)

    def test_errors_and_limits(self):
        self.assertEqual([str(value(f, self.CELLS)) for f in ("=1/0", "=A1*2", '=VLOOKUP("z",A1:B3,2,FALSE)')], ["#DIV/0!", "#VALUE!", "#N/A"])
        self.assertIn("XLOOKUP", value("=XLOOKUP(1,A1:A3,B1:B3)", self.CELLS))
        _, lost = sheet_calc.Book({"S": {(1, 1): "=B1", (1, 2): "=A1"}}, {}).results()
        self.assertEqual(len(lost), 2)

    def test_numbers_hidden_in_a_formula(self):
        self.assertEqual(sheet_calc.hidden("=ROUND(A1*1.08,-3)/12"), ["1.08"])
        self.assertEqual(sheet_calc.hidden('=IF(A1>5,"3",0)'), ["5"])


class Reading(unittest.TestCase):
    def test_number_formats(self):
        for v, code, want in ((0.4567, "0.0%", "45.7%"), (270000, '#,##0"円"', "270,000円"), (-1234.5, "#,##0;[Red]-#,##0", "-1,235"),
                              (46037, "yyyy/m/d", "2026/1/15"), (46037, '[$-411]ggge"年"m"月"', "令和8年1月"), (46037.5, "yyyy-mm-dd hh:mm", "2026-01-15 12:00"),
                              (0.1 + 0.2, "", "0.3"), (0, '#,##0;-#,##0;"-"', "-"), (5, "[$¥-411]#,##0", "¥5"), (12000, "#,##0,", "12"), (2.675, "0.00", "2.68")):
            self.assertEqual(sheet_read.show(float(v), code), want, code)


class Workbook(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.ws = Path(temp.name)
        self.dir = self.ws / "data/docs/faq"
        self.dir.mkdir(parents=True)
        (self.ws / "data/profile.yaml").write_text("preferences: {office_font: Meiryo UI}\n", encoding="utf-8")
        (self.dir / "memo.md").write_text("期間は1月から3月の3か月。\n", encoding="utf-8")
        make(self.dir / "cost.xlsx", {"見積もり": [["利用料", 90000], ["設定", 180000]]})
        self.file = self.dir / "estimate.xlsx"

    def run_cli(self, *args, spec=None):
        if spec is not None:
            (self.ws / "spec.yaml").write_text(yaml.safe_dump(spec, allow_unicode=True), encoding="utf-8")
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            code = sheet_book.cli(list(args), self.ws)
        return code, out.getvalue()

    def make(self, spec=SPEC, *more):
        return self.run_cli("make", str(self.ws / "spec.yaml"), str(self.file), *more, spec=spec)

    def cells(self, sheet=0):
        return {sheet_calc.address(r, c): (x.value, x.formula) for (r, c), x in sheet_read.load(self.file).sheets[sheet].cells.items()}

    def test_a_new_workbook_has_formulas_and_their_results(self):
        code, said = self.make()
        self.assertEqual(code, 0, said)
        self.assertNotIn("△", said)
        self.assertIn("3 of 3 origins confirmed", said)
        got = self.cells()
        self.assertEqual((got["D9"], got["C9"], got["D11"]), ((270000, "=B9*C9"), (3, "=期間"), (450000, "=SUM($D$9:$D$10)")))
        self.assertEqual(got["B15"], ("OK", '=IF($D$11<=上限,"OK","要確認")'))
        self.assertEqual(self.cells(1)["B4"], (330000, "=B3-見積もり!$B$9"))
        with zipfile.ZipFile(self.file) as z:
            self.assertIn("Meiryo UI", z.read("xl/styles.xml").decode())
            for name in z.namelist():
                ET.fromstring(z.read(name))

    def test_the_example_in_the_guide_works(self):
        text = re.search(r"```yaml\n(.*?)```", (ROOT / "skills-global/doc-writing/sheets.md").read_text(encoding="utf-8"), re.S)[1]
        maker = sheet_make.Maker(yaml.safe_load(text))
        maker.build()
        self.assertEqual(maker.warnings, [])

    def test_a_day_from_a_formula_is_shown_as_a_day(self):
        self.make({"sheets": [{"name": "予定", "blocks": [
            {"inputs": [{"name": "開始", "value": dt.date(2027, 1, 31), "unit": "年月"}, {"name": "着手", "value": dt.date(2027, 2, 1)}]},
            {"table": "月", "columns": [{"name": "月", "formula": "=EDATE(前[月],1)"}, {"name": "週", "formula": "=前[週]+7"}, {"name": "日数", "formula": "=[週]-着手"}],
             "rows": [{"月": "=開始", "週": "=着手"}, {}]}]}]})
        shown = [sheet_read.show(c.value, c.code) for (r, _), c in sheet_read.load(self.file).sheets[0].cells.items() if r in (7, 8)]
        self.assertEqual(shown, ["2027年1月", "2027/2/1", "0", "2027年2月", "2027/2/8", "7"])

    def test_mistakes_stop_it_before_a_file_is_written(self):
        def spoiled(change):
            spec = yaml.safe_load(yaml.safe_dump(SPEC, allow_unicode=True))
            change(spec["sheets"][0]["blocks"])
            return spec
        for change, words in ((lambda b: b[1]["columns"][3].update(formula="=[単価]*[個数]"), "個数"),
                              (lambda b: b[1]["columns"][3].update(formula="=B9*C9"), "cell address"),
                              (lambda b: b[1]["columns"][3].update(formula="=[単価]/0"), "#DIV/0!"),
                              (lambda b: b[1]["columns"][3].update(formula="=[金額]+1"), "D9"),
                              (lambda b: b[2]["checks"][0].update(formula="=費用[保守,金額]<=上限"), "保守")):
            code, said = self.make(spoiled(change))
            self.assertEqual((code, self.file.exists()), (1, False), said)
            self.assertIn(words, said)

    def test_names_that_excel_does_not_take(self):
        for name in ("A1", "R1C1", "c", "TRUE", "会費 合計", "2年目", "期間・月"):
            code, said = self.make({"blocks": [{"inputs": [{"name": name, "value": 1}]}]})
            self.assertEqual((code, "cannot be a name" in said), (1, True), name)

    def test_formats_of_the_file(self):
        self.make()
        with zipfile.ZipFile(self.file) as z:
            styles = ET.fromstring(z.read("xl/styles.xml"))
        codes = [x.get("formatCode") for x in styles.iter() if x.tag.endswith("}numFmt")]
        self.assertEqual(sorted(codes), ['#,##0', '#,##0"か月"', '#,##0"円"'])

    def test_a_typed_rate_keeps_its_digits(self):
        (self.dir / "rates.md").write_text("1ドルは159.1円、手数料は4.73%。\n", encoding="utf-8")
        text = """sheets:
  - name: s
    blocks:
      - inputs:
          - {name: 為替, value: 159.1, unit: 円, from: rates.md, quote: 1ドルは159.1円}
          - {name: 手数料, value: 0.0473, unit: "%", from: rates.md, quote: 手数料は4.73%}
          - {name: 一人分, value: "=為替*手数料", unit: 円}
"""
        out = self.dir / "rates.xlsx"
        self.assertFalse([x for x in sheet_book.make(text, out, self.ws) if "△" in x])
        cells = sheet_read.load(out).sheets[0].cells
        self.assertEqual([sheet_read.show(cells[r, 2].value, cells[r, 2].code) for r in (2, 3, 4)], ["159.1円", "4.73%", "8円"])
        # Digits that the format hides still count when the number is compared with the material.
        self.assertFalse([x for x in sheet_book.make(text.replace("value: 159.1,", "value: 159.1, digits: 0,"), out, self.ws, True) if "△" in x])
        cell = sheet_read.load(out).sheets[0].cells[2, 2]
        self.assertEqual((sheet_read.show(cell.value, cell.code), sheet_book.typed_text(cell)), ("159円", "159.1円"))

    def test_a_file_that_is_there_stays(self):
        self.make()
        before = self.file.read_bytes()
        self.assertEqual(self.make()[0], 1)
        self.assertEqual(self.file.read_bytes(), before)
        self.assertEqual(self.make(SPEC, "--overwrite")[0], 0)

    def test_a_changed_input_moves_everything_that_depends_on_it(self):
        self.make()
        with zipfile.ZipFile(self.file) as z:
            styles = z.read("xl/styles.xml")
            looks = re.findall(r'<c r="(\w+)" s="(\d+)"', z.read("xl/worksheets/sheet1.xml").decode())
        code, said = self.run_cli("set", str(self.file), "期間=5", "見積もり!B10=200,000")
        self.assertEqual(code, 0, said)
        self.assertIn("見積もり!D11 450,000円 → 650,000円", said)
        self.assertIn("OK → 要確認", said)
        self.assertEqual(self.cells()["D9"], (450000, "=B9*C9"))
        self.assertEqual(self.cells(1)["B4"][0], 310000)
        with zipfile.ZipFile(self.file) as z:
            self.assertEqual(z.read("xl/styles.xml"), styles)
            self.assertEqual(re.findall(r'<c r="(\w+)" s="(\d+)"', z.read("xl/worksheets/sheet1.xml").decode()), looks)
        self.assertEqual(len(list((self.ws / ".bridge/sheet-backup").iterdir())), 1)
        code, said = self.run_cli("check", str(self.file))
        self.assertEqual(code, 1)   # the material still says three months and 180,000
        self.assertIn("期間 5か月", said)
        self.assertIn("different from the file 0", said)

    def test_changes_that_are_refused(self):
        self.make()
        before = self.file.read_bytes()
        for change, words in (("見積もり!D9=1", "holds the formula"), ("見積もり!Z99=1", "empty"), ("人数=1", "neither"), ("期間=未定", "#VALUE!"), ("別!A1=1", "no sheet")):
            code, said = self.run_cli("set", str(self.file), change)
            self.assertEqual(code, 1, change)
            self.assertIn(words, said)
        (self.dir / "~$estimate.xlsx").touch()
        self.assertIn("open in Excel", self.run_cli("set", str(self.file), "期間=4")[1])
        self.assertEqual(self.file.read_bytes(), before)

    def rewrite(self, swap):
        """The same workbook as another program might have left it"""
        with zipfile.ZipFile(self.file) as z:
            parts = {n: z.read(n).decode() for n in z.namelist()}
        parts["xl/worksheets/sheet1.xml"] = swap(parts["xl/worksheets/sheet1.xml"])
        with zipfile.ZipFile(self.file, "w") as z:
            for n, text in parts.items():
                z.writestr(n, text)

    def test_a_function_that_is_not_known_here_keeps_its_value(self):
        self.make()
        self.rewrite(lambda x: x.replace("<f>SUM($D$9:$D$10)</f>", "<f>SUBTOTAL(9,$D$9:$D$10)</f>"))
        self.assertIn("SUBTOTAL", self.run_cli("set", str(self.file), "期間=4")[1])
        self.assertEqual(self.cells()["D11"][0], 450000)
        code, said = self.run_cli("set", str(self.file), "見積もり!A9=月額")   # nothing depends on it
        self.assertEqual(code, 0, said)
        self.assertEqual(self.cells()["A9"][0], "月額")

    def test_check_finds_a_result_that_does_not_fit_its_formula(self):
        self.make()
        self.rewrite(lambda x: x.replace("<f>B9*C9</f><v>270000</v>", "<f>B9*C9*1.1</f><v>270000</v>"))
        code, said = self.run_cli("check", str(self.file))
        self.assertEqual(code, 1)
        self.assertIn("the file says 270000, the formula gives 297000", said)
        self.assertIn("1.1", said)
        self.assertIn("Open and save it in Excel first", self.run_cli("set", str(self.file), "期間=4")[1])

    def test_screen(self):
        self.make()
        self.rewrite(lambda x: x.replace("<f>B9*C9</f><v>270000</v>", "<f>B9*C9</f>"))   # saved without results
        got = sheet_book.screen(self.file, self.ws, None)
        rows = dict(got["sheets"][0]["rows"])
        self.assertEqual((rows[4][2], rows[9][4], rows[8][1]), (["3か月", "i"], ["270,000円", "fn", "=B9*C9"], ["項目", "h"]))
        self.assertEqual((got["proof"]["total"], got["proof"]["bad"], got["proof"]["open"]), (3, 0, []))
        self.assertIsNone(sheet_book.screen(self.dir / "cost.xlsx", self.ws, None)["proof"])

        def denied(path):
            raise PermissionError(path)
        self.assertEqual(sheet_book.screen(self.file, self.ws, denied)["proof"]["refs"][0]["state"], "denied")


if __name__ == "__main__":
    unittest.main()
