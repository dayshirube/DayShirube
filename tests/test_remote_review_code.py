"""The reusable review code (tools/remote.py review_code): many phones may register, wrong guesses wear it out."""
from pathlib import Path
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import remote  # noqa: E402


class ReviewCode(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.ws = Path(self.tmp.name)
        (self.ws / "data").mkdir()

    def tearDown(self):
        self.tmp.cleanup()

    def devices(self):
        return remote._load(remote._dir(self.ws) / "devices.json", [])

    def test_reusable_until_off(self):
        code = remote.review_code(self.ws)
        a = remote.pair(self.ws, code, "reviewer 1")
        b = remote.pair(self.ws, f"{code[:4]}-{code[4:]}", "reviewer 2")
        self.assertNotEqual(a, b)
        self.assertEqual(len(self.devices()), 2)
        remote.review_code(self.ws, on=False)
        with self.assertRaisesRegex(ValueError, "期限"):
            remote.pair(self.ws, code, "reviewer 3")

    def test_one_time_code_still_works_and_is_consumed(self):
        remote.review_code(self.ws)
        once = remote.new_code(self.ws)
        remote.pair(self.ws, once, "phone")
        with self.assertRaisesRegex(ValueError, "違います"):
            remote.pair(self.ws, once, "phone")

    def test_wrong_guesses_drop_it(self):
        code = remote.review_code(self.ws)
        wrong = "00000000" if code != "00000000" else "11111111"
        for _ in range(remote.REVIEW_TRIES):
            with self.assertRaises(ValueError):
                remote.pair(self.ws, wrong, "x")
        with self.assertRaises(ValueError):
            remote.pair(self.ws, code, "reviewer")
        self.assertEqual(self.devices(), [])


if __name__ == "__main__":
    unittest.main()
