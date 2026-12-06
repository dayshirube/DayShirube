"""学習ノートの章を「レッスン」として読む読み取りと点検（packs/learning/lesson.py）。"""
import importlib.util
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("learning_lesson", ROOT / "packs" / "learning" / "lesson.py")
lesson = importlib.util.module_from_spec(spec)
spec.loader.exec_module(lesson)

SVG = '''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 760 200" data-steps="注文する|届く">
  <style>.a-ink{fill:#000}</style>
  <g data-from="0"><rect width="10" height="10" class="a-ink"/></g><g data-from="1"><rect x="20" width="10" height="10"/></g></svg>'''

LESSON = '''# 固定費と変動費

> 科目: 見本 ／ 分野: お金の基本 ／ 最終更新: 2026-12-01 ／ 理解度: 未 ／ 型: レッスン
> 問い: 売上が増えても、利益が同じ割合で増えないのはなぜか。

## ひとことで
固定費は売上に関係なくかかり、**変動費**は売上に応じて増えます。

## 数字で
- 家賃: 月10万円（固定費）
- 仕入れ: 売上の40%
- 損益分岐点: 月17万円

## 地図の中の位置
- 見本 → お金の基本 → 固定費と変動費

## 仕組み
![注文から届くまで](figures/flow.svg)

```mermaid
flowchart LR
  A[売上] --> B[変動費]
```

```calc
title: 売上を動かすと、利益はどうなる？
inputs:
  - {id: sales, label: 売上, min: 0, max: 100, value: 30, unit: 万円}
outputs:
  - {label: 利益, expr: sales * 0.6 - 10, unit: 万円}
```

| 種類 | 例 |
|---|---|
| 固定費 | 家賃 |

## 現場では
- 見積もりの相談（PROJ-123）で出てきました。

## よくある誤解・落とし穴
- **固定費は下げられない**: 契約を見直せば下がります。
- 変動費は売上がゼロなら、かかりません。

## 確認問題
1. 売上がゼロの月に、かかる費用はどれですか。
   - [x] 固定費
   - [ ] 変動費
2. 損益分岐点を超えると、何が起きますか。

<details>
<summary>解答の例</summary>

1. 固定費です。売上に関係なくかかります。
2. 売上が固定費と変動費の合計を上回り、利益が出はじめます。

</details>

## ことば
- **損益分岐点**: 利益がちょうどゼロになる売上。
- 固定費: 売上に関係なくかかる費用。

## 次に学ぶなら
- 限界利益
- [値付けの考え方](02_pricing.md)

## 学んだ日
- 2026-12-01 初めて（/learn）
'''


class LessonTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        ch = self.root / "sample" / "chapters"
        (ch / "figures").mkdir(parents=True)
        (ch / "figures" / "flow.svg").write_text(SVG, encoding="utf-8")
        self.file = ch / "01_fixed-cost.md"
        self.file.write_text(LESSON, encoding="utf-8")
        (self.root / "secret.svg").write_text(SVG, encoding="utf-8")

    def tearDown(self):
        self.tmp.cleanup()

    def test_parse_reads_roles_from_headings(self):
        d = lesson.parse(LESSON, self.file, self.root)
        self.assertEqual(d["title"], "固定費と変動費")
        self.assertEqual(d["format"], "lesson")
        self.assertEqual(d["meta"]["分野"], "お金の基本")
        self.assertTrue(d["question"].startswith("売上が増えても"))
        self.assertIn("**変動費**", d["lead"])
        self.assertEqual(d["kpis"], [{"label": "家賃", "value": "月10万円", "note": "固定費"}, {"label": "仕入れ", "value": "売上の40%"}, {"label": "損益分岐点", "value": "月17万円"}])
        self.assertEqual([s["title"] for s in d["sections"]], ["仕組み"])   # 役割のある見出しは、本文の節にしない
        kinds = [b["type"] for b in d["sections"][0]["blocks"]]
        self.assertEqual(kinds, ["steps", "md", "calc", "md"])
        steps = d["sections"][0]["blocks"][0]
        self.assertEqual((steps["title"], steps["steps"]), ("注文から届くまで", ["注文する", "届く"]))
        self.assertIn("```mermaid", d["sections"][0]["blocks"][1]["text"], "Mermaid はそのまま Markdown に渡す")
        self.assertEqual(d["sections"][0]["blocks"][2]["outputs"][0]["expr"], "sales * 0.6 - 10")
        self.assertIn("PROJ-123", d["field"])
        self.assertEqual(d["traps"][0], {"title": "固定費は下げられない", "text": "契約を見直せば下がります。"})
        self.assertEqual(d["traps"][1]["title"], "")
        self.assertEqual(d["terms"], [{"term": "損益分岐点", "text": "利益がちょうどゼロになる売上。"}, {"term": "固定費", "text": "売上に関係なくかかる費用。"}])
        self.assertEqual(len(d["next"]), 2)
        self.assertEqual(len(d["history"]), 1)

    def test_quiz_choices_and_answers(self):
        q = lesson.parse(LESSON, self.file, self.root)["quiz"]
        self.assertEqual(len(q), 2)
        self.assertEqual((q[0]["choices"], q[0]["answer"]), (["固定費", "変動費"], 0))
        self.assertTrue(q[0]["explain"].startswith("固定費です"))
        self.assertEqual(q[1]["choices"], [])
        self.assertIn("利益が出はじめます", q[1]["explain"])

    def test_lesson_passes_check(self):
        errors, warns = lesson.check(LESSON, self.file, self.root)
        self.assertEqual(errors, [])
        self.assertEqual(warns, [])

    def test_check_finds_what_is_missing(self):
        bad = (LESSON.replace("> 問い: 売上が増えても、利益が同じ割合で増えないのはなぜか。\n", "")
               .replace("expr: sales * 0.6 - 10", "expr: __import__('os').system('x')")
               .replace("2. 売上が固定費と変動費の合計を上回り、利益が出はじめます。\n", "")
               .replace("   - [x] 固定費", "   - [ ] 固定費"))
        errors, _ = lesson.check(bad, self.file, self.root)
        text = "\n".join(errors)
        for word in ("問い", "式", "確認問題 2 の解答", "正解に [x]"):
            self.assertIn(word, text)
        no_fig = LESSON.replace("![注文から届くまで](figures/flow.svg)\n", "").replace("```mermaid\nflowchart LR\n  A[売上] --> B[変動費]\n```\n", "")
        no_fig = no_fig[:no_fig.index("```calc")] + no_fig[no_fig.index("| 種類 | 例 |"):]
        self.assertIn("図が1つもありません", "\n".join(lesson.check(no_fig, self.file, self.root)[0]))

    def test_old_style_chapters_only_get_warnings(self):
        old = LESSON.replace(" ／ 型: レッスン", "").replace("> 問い: 売上が増えても、利益が同じ割合で増えないのはなぜか。\n", "")
        d = lesson.parse(old, self.file, self.root)
        self.assertEqual(d["format"], "note")
        errors, warns = lesson.check(old, self.file, self.root)
        self.assertEqual(errors, [], "今までの書き方の章は、直す所にしない")
        self.assertTrue(any("問い" in w for w in warns))

    def test_lesson_requires_both_quiz_types_and_one_correct_choice(self):
        written_only = LESSON.replace("   - [x] 固定費\n   - [ ] 変動費\n", "")
        choices_only = LESSON.replace("\n\n<details>", "\n   - [x] 利益が出る\n   - [ ] 赤字が続く\n\n<details>", 1)
        multiple_correct = LESSON.replace("   - [ ] 変動費", "   - [x] 変動費")
        for chapter, message in ((written_only, "選ぶ問題"), (choices_only, "書く問題"), (multiple_correct, "正解は1つ")):
            with self.subTest(message=message):
                errors, _ = lesson.check(chapter, self.file, self.root)
                self.assertIn(message, "\n".join(errors))

    def test_old_style_chapter_keeps_introduction_and_its_figure(self):
        old = "# 題\n\n> 科目: 見本\n\n前置きです。\n\n> ここも本文です。\n\n![図](figures/flow.svg)\n\n## 仕組み\n本文です。"
        d = lesson.parse(old, self.file, self.root)
        self.assertIn("前置きです。\n\n> ここも本文です。", d["intro"][0]["text"])
        self.assertEqual(d["intro"][1]["type"], "steps")
        self.assertFalse(any("図が1つも" in w for w in lesson.check(old, self.file, self.root)[1]))

    def test_figures_outside_the_notebook_are_not_read(self):
        text = LESSON.replace("figures/flow.svg", "../../secret.svg")
        d = lesson.parse(text, self.file, self.root / "sample")   # 置き場を sample にすると、その外の図は読まない
        self.assertEqual([b["type"] for b in d["sections"][0]["blocks"]][0], "md")

    def test_steps_figure_needs_names_and_safe_svg(self):
        (self.file.parent / "figures" / "flow.svg").write_text(SVG.replace(' data-steps="注文する|届く"', "").replace("<g data-from=\"0\">", "<g data-from=\"0\" onclick=\"x()\">"), encoding="utf-8")
        text = "\n".join(lesson.check(LESSON, self.file, self.root)[0])
        self.assertIn("data-steps", text)
        self.assertIn("スクリプト", text)

    def test_expression_whitelist(self):
        ok = lesson._expr_ok
        self.assertTrue(ok("round(max(n, 3) / 2) + -(m - 1)", {"n", "m"}))
        for bad in ("n ** 2", "x + 1", "n.real", "open('f')", "n if n else 1", ""):
            self.assertFalse(ok(bad, {"n"}), bad)


if __name__ == "__main__":
    unittest.main()
