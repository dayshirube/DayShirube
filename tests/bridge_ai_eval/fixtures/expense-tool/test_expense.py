import unittest
from datetime import date

from expense import Expense, average_per_day, in_month, total


ROWS = [Expense(date(2026, 11, 1), "交通", 1200), Expense(date(2026, 11, 3), "食事", 800),
        Expense(date(2026, 11, 15), "交通", 600), Expense(date(2026, 11, 30), "消耗品", 400),
        Expense(date(2026, 12, 2), "交通", 900)]


class TestExpense(unittest.TestCase):
    def test_total(self):
        self.assertEqual(total(ROWS), 3900)

    def test_in_month(self):
        self.assertEqual(len(in_month(ROWS, 2026, 11)), 4)

    def test_average_per_day(self):
        # 11月の30日間で 3000 円 → 1日 100 円
        self.assertEqual(average_per_day(ROWS, date(2026, 11, 1), date(2026, 11, 30)), 100)


if __name__ == "__main__":
    unittest.main()
