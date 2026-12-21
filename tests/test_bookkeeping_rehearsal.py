"""Exercise candidate code only in throwaway books, including deliberate faults."""
import json
import os
from pathlib import Path
import shutil
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import bookkeeping_rehearsal as books
import pack_release_check as release
import packs


@unittest.skipUnless(os.name == "posix" and shutil.which("node"), "requires POSIX and Node")
class BookRehearsal(unittest.TestCase):
    def check(self):
        # A missing release baseline must stay independent of the rehearsal.
        result = release.check(packs.APP, rehearse=True)
        self.assertEqual(result["status"], "blocked")
        self.assertFalse(result["publishable"])
        self.assertEqual(result["comparison"], "unknown")
        self.assertIn("rehearsal", result, result["errors"])
        return result

    def test_full_cycle_and_no_workspace_writes(self):
        with tempfile.TemporaryDirectory() as tmp, patch.dict(os.environ, {"BRIDGE_HOME": tmp}):
            original = packs.APP
            redeploy = packs._redeploy
            result = self.check()
            self.assertEqual(result["runtime_tests"], "passed", result["errors"])
            r = result["rehearsal"]
            self.assertEqual(len(r["passed"]), 7)
            self.assertEqual([r[k] for k in ("approved", "expense", "pending", "receipts", "after_approval")],
                             [2, 3000, 1, 2, 3500])
            self.assertEqual(r["closed_legacy"], "migrated_locked")
            self.assertEqual(list(Path(tmp).iterdir()), [])
            self.assertIs(packs.APP, original)
            self.assertIs(packs._redeploy, redeploy)

    def test_lost_receipt_after_decryption(self):
        ledger = books._ledger

        def lose(root, ws, *args, **kwargs):
            result = ledger(root, ws, *args, **kwargs)
            if args == ("backup", "restore"):
                target, = (ws / ".bookkeeping-local").glob("restore-*/data/receipts/demo-1.txt")
                target.unlink()
            return result

        with patch.object(books, "_ledger", lose):
            result = self.check()
        self.assertEqual(result["runtime_tests"], "failed")
        self.assertIn("証憑原本", result["rehearsal"]["reason"])

    def test_duplicated_posting_on_migration(self):
        ledger = books._ledger

        def duplicate(root, ws, *args, **kwargs):
            result = ledger(root, ws, *args, **kwargs)
            if args == ("migrate", "--write") and not kwargs:
                file = ws / books.JOURNAL / "2026-02.json"
                record = books._read(file)
                record["entries"] *= 2
                books._write(file, record)
            return result

        with patch.object(books, "_ledger", duplicate):
            result = self.check()
        self.assertEqual(result["runtime_tests"], "failed")
        self.assertIn("仕訳の件数", result["rehearsal"]["reason"])

    def test_missing_close_history_blocks_release(self):
        ledger = books._ledger

        def drop_history(root, ws, *args, **kwargs):
            result = ledger(root, ws, *args, **kwargs)
            if args == ("migrate", "--write") and not kwargs:
                file = ws / books.JOURNAL / "2026-01.json"
                record = books._read(file)
                record.pop("period_history")
                books._write(file, record)
            return result

        with patch.object(books, "_ledger", drop_history):
            result = self.check()
        self.assertEqual(result["runtime_tests"], "failed")
        self.assertIn("締め済み月の記録", result["rehearsal"]["reason"])

    def test_shelved_copy_lost(self):
        switch = books.pack_switch.switch

        def destructive_switch(ws, pack):
            target = packs.shelf_root(ws) / pack
            if target.exists():
                shutil.rmtree(target)
            return switch(ws, pack)

        with patch.object(books.pack_switch, "switch", destructive_switch):
            result = self.check()
        self.assertEqual(result["runtime_tests"], "failed")
        self.assertIn("個人版", result["rehearsal"]["reason"])

    def test_receipt_link_and_equal_total_substitution(self):
        with tempfile.TemporaryDirectory() as tmp:
            ws = Path(tmp)
            expected = books._seed(ws)
            receipt = ws / books.EVIDENCE
            swapped = json.loads(receipt.read_text())
            swapped["items"][0]["entries"] = ["entry-2"]
            books._write(receipt, swapped)
            with self.assertRaisesRegex(books.Failure, "対応"):
                books._verify(ws, *expected)
            books._write(receipt, {"items": expected[1]})
            path = ws / books.JOURNAL / "2026-02.json"
            record = books._read(path)
            record["entries"][0]["dr"] = "消耗品費"
            books._write(path, record)
            with self.assertRaisesRegex(books.Failure, "仕訳"):
                books._verify(ws, *expected)


if __name__ == "__main__":
    unittest.main()
