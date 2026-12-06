import unittest
from datetime import date

from expense import Expense
from report import monthly_markdown, monthly_text

ROWS = [Expense(date(2026, 11, 1), "交通", 1200), Expense(date(2026, 11, 3), "食事", 800)]


class TestReport(unittest.TestCase):
    def test_text(self):
        self.assertEqual(monthly_text(ROWS, 2026, 11), "2026年11月の経費\n合計: 2,000円\n件数: 2件\n最大: 1,200円")

    def test_markdown(self):
        self.assertEqual(monthly_markdown(ROWS, 2026, 11), "# 2026年11月の経費\n- 合計: 2,000円\n- 件数: 2件\n- 最大: 1,200円")

    def test_empty(self):
        self.assertEqual(monthly_text([], 2026, 1), "2026年1月の経費\n合計: 0円\n件数: 0件")


if __name__ == "__main__":
    unittest.main()
