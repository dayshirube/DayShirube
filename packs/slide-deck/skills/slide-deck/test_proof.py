"""python3 -B test_proof.py: the origin of numbers is checked against the material, not against what the AI says."""
import os
import sys
import tempfile
import unittest
from decimal import Decimal
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parents[3] / "tools")]
import proof

MEMO = """# 問い合わせの記録

## 11月のまとめ
11月の問い合わせは **1,240件** で、2年前の780件から増えた。
よくある20の質問が全体の62%を占める。

## 予算
3か月の試行に600,000円を見込む。初回回答は平均4.2時間。
"""


class ProofTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.ws = Path(self.tmp.name)
        self.memo = self.ws / "memo.md"
        self.memo.write_text(MEMO, encoding="utf-8")
        self.addCleanup(self.tmp.cleanup)

    def one(self, ref, message="", body=None, allowed=None, extra=()):
        slide = {"id": "s1", "kind": "chart", "message": message, "body": body or {}, "refs": [ref, *extra]}
        return proof.check({"slides": [slide]}, proof.Library(self.ws, allowed))["slides"]["s1"]

    def state(self, ref, *args, **kw):
        return self.one({"from": str(self.memo), **ref}, *args, **kw)["refs"][0]["state"]

    def test_amounts(self):
        got = [(a["value"], a["unit"]) for a in proof.amounts("１，２４０件・60万円・1億2,000万円・4割・1.6倍・2026年11月")]
        self.assertEqual(got[:5], [(1240, "件"), (600000, "円"), (120000000, "円"), (40, "%"), (Decimal("1.6"), "倍")])
        self.assertEqual([a["text"] for a in proof.claims("1件あたり30分、3つの案、2026年11月")], ["30分"])

    def test_quote_and_number(self):
        row = self.one({"text": "1,240件", "from": str(self.memo), "quote": "11月の問い合わせは1,240件"}, "問い合わせは1,240件に増えた")["refs"][0]
        self.assertEqual((row["state"], row["line"], row["place"]), ("ok", 4, "11月のまとめ"))
        # The same amount in another notation
        self.assertEqual(self.state({"text": "60万円", "quote": "600,000円を見込む"}, "予算は60万円"), "ok")
        # A made-up quote, a real quote with another number, a number hidden inside a longer one
        self.assertEqual(self.state({"text": "1,240件", "quote": "問い合わせは合計1,240件"}, "1,240件"), "quote")
        self.assertEqual(self.state({"text": "1,300件", "quote": "11月の問い合わせは1,240件"}, "1,300件"), "number")
        self.assertEqual(self.state({"text": "240件", "quote": "240件"}, "240件"), "quote")
        # Another unit is another fact
        self.assertEqual(self.state({"text": "62件", "quote": "全体の62%"}, "62件"), "number")
        # Rounding only when the slide says so
        self.assertEqual(self.state({"text": "4時間", "quote": "平均4.2時間"}, "4時間かかる"), "number")
        self.assertEqual(self.state({"text": "約4時間", "quote": "平均4.2時間"}, "約4時間かかる"), "ok")
        # The slide was edited afterwards
        self.assertEqual(self.state({"text": "1,240件", "quote": "1,240件"}, "問い合わせが増えた"), "gone")
        self.assertEqual(self.state({"text": "1,240件"}, "1,240件"), "empty")

    def test_exhibit(self):
        chart = {"type": "column", "categories": ["2年前", "11月"], "values": [780, 1240], "highlight": 1}
        self.assertEqual(self.state({"at": "body"}, body=chart), "ok")
        entry = self.one({"at": "body", "from": str(self.memo)}, body={**chart, "values": [780, 1250]})
        self.assertEqual((entry["refs"][0]["state"], entry["refs"][0]["detail"]), ("number", "1250"))
        table = {"head": ["", "費用"], "rows": [["B案", "60万円"], ["品質", "H3"]]}
        self.assertEqual(self.state({"at": "body"}, body=table), "ok")

    def test_exhibit_with_other_entries(self):
        # A computed label in the chart has an entry of its own; the next cell of a spreadsheet is not a unit
        (self.ws / "cost.csv").write_text("設定\t180000\t委託\n整備\t100000\t社内\n", encoding="utf-8")
        chart = {"values": [780, 1240], "delta": {"from": 0, "to": 1, "label": "1.6倍"}}
        entry = self.one({"at": "body", "from": str(self.memo)}, body=chart, extra=[{"text": "1.6倍", "calc": "1240 / 780"}])
        self.assertEqual([r["state"] for r in entry["refs"]], ["ok", "calc"])
        self.assertEqual(self.state({"at": "body", "from": str(self.ws / "cost.csv")}, body={"rows": [["設定", "18万円"], ["整備", "10万円"]]}), "ok")
        # The other number of a confirmed quote needs no second entry
        entry = self.one({"text": "1,240件", "from": str(self.memo), "quote": "11月の問い合わせは1,240件で、2年前の780件から増えた"}, "780件から1,240件へ、費用は60万円")
        self.assertEqual(entry["open"], ["60万円"])

    def test_formula(self):
        base = [{"text": "1,240件", "from": str(self.memo), "quote": "1,240件"}, {"text": "780件", "from": str(self.memo), "quote": "780件"}]
        slide = "780件から1,240件へ、1.6倍"
        self.assertEqual(self.one({"text": "1.6倍", "calc": "1240 / 780"}, slide, extra=base)["refs"][0]["state"], "calc")
        self.assertEqual(self.one({"text": "1.6倍", "calc": "1240 ÷ 700"}, slide, extra=base)["refs"][0]["state"], "formula")
        wrong_input = self.one({"text": "1.6倍", "calc": "1248 / 780"}, slide, extra=base)["refs"][0]
        self.assertEqual((wrong_input["state"], wrong_input["detail"]), ("input", "1248"))
        for bad in ("__import__('os')", "1/0", "2**9999", "f(1)", ""):
            with self.assertRaises(ValueError):
                proof.calculate(bad)

    def test_open_numbers(self):
        entry = self.one({"text": "30分", "note": "試行の目標"}, "初回回答を30分に、費用は60万円", {"values": [3, 4]})
        self.assertEqual(entry["refs"][0]["state"], "assumed")
        self.assertEqual((entry["open"], entry["values"]), (["60万円"], 2))
        self.assertFalse(proof.check({"slides": [{"id": "s1", "message": "60万円"}]}, proof.Library(self.ws))["used"])

    def test_sources(self):
        self.assertEqual(self.state({"text": "1件目", "from": str(self.ws / "none.md"), "quote": "x"}, "1件目"), "missing")
        self.assertEqual(self.state({"text": "5件", "from": "https://example.com/", "quote": "5件"}, "5件"), "web")
        env = self.ws / ".env"
        env.write_text("LIMIT=5件", encoding="utf-8")
        self.assertEqual(self.state({"text": "5件", "from": str(env), "quote": "5件"}, "5件"), "denied")

        def allowed(_path):
            raise PermissionError
        self.assertEqual(self.state({"text": "780件", "quote": "780件"}, "780件", allowed=allowed), "denied")
        projects = self.ws / "data" / "projects"
        projects.mkdir(parents=True)
        (projects / "web.yaml").write_text('tasks:\n  - id: WEB-1\n    title: "公開"\n    log:\n      - {date: 2026-12-01, note: "試験は32件すべて合格"}\n', encoding="utf-8")
        row = self.one({"text": "32件", "from": "WEB-1", "quote": "試験は32件すべて合格"}, "32件が合格")["refs"][0]
        self.assertEqual((row["state"], row["place"]), ("ok", "公開"))

    def test_material_changed_later(self):
        ref = {"text": "1,240件", "quote": "1,240件"}
        self.assertEqual(self.state(ref, "1,240件"), "ok")
        self.memo.write_text(MEMO.replace("1,240件", "1,310件 (訂正)"), encoding="utf-8")
        os.utime(self.memo, (1, 1))
        self.assertEqual(self.state(ref, "1,240件"), "quote")

    def test_material_report(self):
        (self.ws / "key.pem").write_text("5件", encoding="utf-8")
        text = proof.material_report({"sources": [str(self.ws), "口頭で聞いた話", "https://example.com/"]}, self.ws, [])
        self.assertIn("L4: 11月の問い合わせは", text)
        self.assertNotIn("key.pem", text)
        self.assertIn("(a note from the person, not a file)", text)
        self.assertNotIn("L4:", proof.material_report({"sources": [str(self.memo)]}, self.ws, ["予算"]))
        lines = proof.report({"sources": [str(self.memo)], "slides": [{"id": "s1", "kind": "bullets", "message": "60万円で試す"}]}, self.ws)
        self.assertIn("no origin yet: 60万円", lines[0])


if __name__ == "__main__":
    unittest.main()
