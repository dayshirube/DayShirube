import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import store  # noqa: E402

HERE = Path(__file__).resolve().parent.parent


class StoreTest(unittest.TestCase):
    def test_load(self):
        items = store.load(HERE / "items.csv")
        self.assertEqual([i.sku for i in items], ["A-01", "A-02", "B-01", "B-02"])

    def test_save_and_load(self):
        items = store.load(HERE / "items.csv")
        f = Path(tempfile.mkdtemp()) / "x.csv"
        store.save(f, items)
        self.assertEqual(store.load(f), items)

    def test_take(self):
        items = store.load(HERE / "items.csv")
        self.assertEqual(store.take(items, "A-01", 5).stock, 35)


if __name__ == "__main__":
    unittest.main()
