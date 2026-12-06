import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from models import Item  # noqa: E402
import pricing  # noqa: E402

PEN = Item("A-01", "ボールペン", 120, 40, 20)


class PricingTest(unittest.TestCase):
    def test_small_order(self):
        self.assertEqual(pricing.subtotal(PEN, 3), 360)

    def test_bulk_order(self):
        self.assertEqual(pricing.subtotal(PEN, 20), 2160)

    def test_order_total_with_tax(self):
        self.assertEqual(pricing.order_total([(PEN, 3)]), 396)


if __name__ == "__main__":
    unittest.main()
