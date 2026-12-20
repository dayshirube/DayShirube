"""Password ledger storage (packs/passwords/server.py): it accepts only sealed boxes and never overwrites a newer or damaged one."""
import base64
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

TOOLS = Path(__file__).resolve().parents[1] / "tools"
sys.path.insert(0, str(TOOLS))
import remote  # noqa: E402
import tasks  # noqa: E402


def b64(n):
    return base64.b64encode(b"x" * n).decode()


def box(rev=1, **over):
    return {"format": "dayshirube-passwords", "v": 1, "id": b64(16), "rev": rev, "kdf": {"name": "PBKDF2-SHA256", "iterations": 650000, "salt": b64(16)},
            "key": {"iv": b64(12), "ct": b64(48)}, "data": {"iv": b64(12), "ct": b64(40)}, **over}


class Passwords(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.file = Path(tmp.name) / "data" / "passwords.private.yaml"
        p = patch.object(tasks, "ROOT", Path(tmp.name))
        p.start()
        self.addCleanup(p.stop)

    def test_save_read_and_conflict(self):
        self.assertEqual(tasks.passwords_get(), {"box": None})
        tasks.passwords_save({"box": {**box(), "entries": "plain"}, "expected": 0})
        self.assertNotIn("plain", self.file.read_text())   # unknown fields are dropped
        if os.name != "nt":
            self.assertEqual(self.file.stat().st_mode & 0o777, 0o600)
        tasks.passwords_save({"box": box(2), "expected": 1})
        for bad in ({"box": box(2), "expected": 1}, {"box": box(1), "expected": 0}, {"box": box(9), "expected": 2},
                    {"box": box(3, id=base64.b64encode(b"y" * 16).decode()), "expected": 2}):
            with self.assertRaises(ValueError):
                tasks.passwords_save(bad)
        self.assertEqual(tasks.passwords_get()["box"], box(2))

    def test_refuses_unsealed_or_weak_boxes(self):
        weak = {"name": "PBKDF2-SHA256", "iterations": 1000, "salt": b64(16)}
        for bad in (None, {}, box(data=[{"value": "plain"}]), box(kdf=weak), box(key={"iv": b64(12), "ct": b64(5)}), box(rev="1"), box(v=2)):
            with self.assertRaises(ValueError):
                tasks.passwords_save({"box": bad, "expected": 0})
        self.assertFalse(self.file.exists())

    def test_damaged_file_is_not_taken_for_an_empty_vault(self):
        self.file.parent.mkdir(parents=True)
        for text in ("{", json.dumps({"format": "other"}), ""):
            self.file.write_text(text)
            with self.assertRaises(ValueError):
                tasks.passwords_get()
            with self.assertRaises(ValueError):
                tasks.passwords_save({"box": box(), "expected": 0})
            self.assertEqual(self.file.read_text(), text)

    def test_stays_on_this_machine(self):
        self.assertFalse(remote.full_ok("GET", "/api/passwords"))
        self.assertFalse(remote.full_ok("POST", "/api/passwords"))


if __name__ == "__main__":
    unittest.main()
