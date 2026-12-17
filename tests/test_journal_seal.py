"""Out-of-band edits to posted books must be detected; audited edits must not be."""
from copy import deepcopy
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import journal_seal as seal
import packs


class SealTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.ws = Path(tmp.name)
        enabled = patch.object(packs, "enabled_packs", return_value=[dict(id="bookkeeping", permissions=["records"])])
        enabled.start()
        self.addCleanup(enabled.stop)
        self.month = self.ws / "data/pack-store/bookkeeping/group-journal/2027-02.json"
        self.config = self.ws / "data/pack-store/bookkeeping.json"
        self.log = self.ws / seal.LOG
        self.month.parent.mkdir(parents=True)
        self.write([self.row("a"), self.row("b", amount=200)])

    def row(self, ident, **extra):
        return dict(dict(id=ident, status="pending", date="2027-02-01", dr="通信費", cr="普通預金", tax="out",
                         amount=150, history=[dict(by="ai", at="1")]), **extra)

    def write(self, entries, **extra):
        self.month.write_text(json.dumps(dict(entries=entries, **extra)))

    def book(self):
        return json.loads(self.month.read_text())

    def save(self, data):
        return packs.store(self.ws, "bookkeeping", data, True, group="journal", key="2027-02",
                           screen_expected=self.book(), reviewed=True)

    def approve(self, *ids):
        data = self.book()
        for e in data["entries"]:
            if e["id"] in ids:
                e["status"] = "ok"
                e["history"].append(dict(at="2", by="screen", reason="checked"))
        return self.save(data)

    def status(self):
        return packs.store(self.ws, "bookkeeping", group="seal", key="status")

    def review(self, reason="", token=None, reviewed=True):
        return packs.store(self.ws, "bookkeeping", dict(token=token or self.status()["token"], reason=reason), True,
                           group="seal", key="review", reviewed=reviewed)

    def settings(self, value, reviewed=True):
        return packs.store(self.ws, "bookkeeping", value, True, reviewed=reviewed)

    def opening(self, before, after, reason="final return", year="2027", **base):
        event = dict(year=year, by="screen", at="1", reason=reason, before=before, after=after)
        return dict(base, opening={year: after}, opening_history=[event])

    def test_audited_changes_stay_consistent(self):
        self.assertEqual(self.status()["state"], "empty")
        self.approve("a")
        data = self.book()
        x = data["entries"][0]
        event = dict(at="3", by="screen", reason="cancel", before={k: v for k, v in x.items() if k != "history"})
        x["reversed_by"] = "c"
        x["history"].append(event)
        data["entries"].append(self.row("c", dr="普通預金", cr="通信費", status="ok", reverses="a", history=[event]))
        self.save(data)
        self.approve("b")
        self.save(dict(self.book(), period_history=[dict(action="close", by="screen", reason="ok")]))
        now = self.status()
        self.assertEqual((now["state"], now["items"]), ("ok", 4))
        self.assertEqual([r["seq"] for r in json.loads(self.log.read_text())["records"]], [1, 2, 3, 4])

    def test_direct_edits_are_found_and_block_posting(self):
        self.approve("a")
        good = self.month.read_text()
        for change, kind in ((lambda d: d["entries"][0].update(amount=9900), "changed"),
                             (lambda d: d["entries"][0].update(memo="x"), "changed"),
                             (lambda d: d["entries"].pop(0), "missing"),
                             (lambda d: d["entries"][1].update(status="ok"), "added"),
                             (lambda d: d["entries"][0].update(status="pending"), "missing"),
                             (lambda d: d.update(period_history=[dict(action="close")]), "added")):
            data = json.loads(good)
            change(data)
            self.month.write_text(json.dumps(data))
            found = self.status()
            self.assertEqual((found["state"], [i["kind"] for i in found["issues"]]), ("mismatch", [kind]))
            log = self.log.read_bytes()
            entries = self.book()
            entries["entries"].append(self.row("n", status="pending", amount=5))
            self.month.write_text(json.dumps(entries))
            with self.assertRaises(PermissionError):
                self.approve("n")
            self.assertEqual(self.log.read_bytes(), log)
        self.month.unlink()
        self.assertEqual(self.status()["issues"][0]["kind"], "missing")
        self.month.write_text(good)
        self.assertEqual(self.status()["state"], "ok")

    def test_pending_rows_are_not_sealed(self):
        self.approve("a")
        data = self.book()
        data["entries"][1]["amount"] = 1
        self.month.write_text(json.dumps(data))
        self.assertEqual(self.status()["state"], "ok")

    def test_existing_books_need_an_explicit_start(self):
        self.write([self.row("a", status="ok"), self.row("b", amount=200)])
        self.assertEqual(self.status()["state"], "unstarted")
        with self.assertRaisesRegex(PermissionError, "点検"):
            self.approve("b")
        with self.assertRaises(PermissionError):
            self.review(reviewed=False)
        self.assertEqual(self.review()["state"], "ok")
        self.approve("b")
        # Deleting the log does not silently start a new one.
        self.log.unlink()
        self.assertEqual(self.status()["state"], "unstarted")

    def test_review_needs_a_reason_and_the_screen_seen(self):
        self.approve("a")
        data = self.book()
        data["entries"][0]["amount"] = 9900
        self.month.write_text(json.dumps(data))
        old = self.status()["token"]
        with self.assertRaises(PermissionError):
            self.review(" ")
        data["entries"][0]["amount"] = 9901
        self.month.write_text(json.dumps(data))
        with self.assertRaises(PermissionError):
            self.review("restored", token=old)
        after = self.review("restored")
        self.assertEqual(after["state"], "ok")
        issue = after["events"][-1]["issues"][0]
        self.assertEqual((issue["before"]["amount"], issue["after"]["amount"]), (150, 9901))
        with self.assertRaises(PermissionError):
            self.review("again")

    def test_edited_log_is_broken_and_kept(self):
        self.approve("a")
        self.approve("b")
        records = json.loads(self.log.read_text())
        records["records"][0]["actor"] = "someone"
        for text in (json.dumps(records), "{"):
            self.log.write_text(text)
            self.assertEqual(self.status()["state"], "broken")
            self.assertEqual(self.review("disk error")["state"], "ok")
            kept = [json.loads(p.read_text())["text"] for p in self.log.parent.glob("broken-*.json")]
            self.assertIn(text, kept)

    def test_log_is_not_writable_as_a_record(self):
        for key in ("log", "status", "broken-1"):
            with self.assertRaises(PermissionError):
                packs.store(self.ws, "bookkeeping", {}, True, group="seal", key=key, reviewed=True)

    def test_failed_log_write_restores_the_books(self):
        before = self.month.read_bytes()
        with patch.object(seal, "append", side_effect=OSError), self.assertRaises(OSError):
            self.approve("a")
        self.assertEqual(self.month.read_bytes(), before)

    def test_opening_balance_history(self):
        first = {"普通預金": 300, "元入金": 300}
        for bad in (dict(opening={"2027": first}), self.opening({}, first, reason=" "),
                    self.opening({"現金": 1}, first), self.opening({}, {"不明": 1}), self.opening({}, {"現金": 1.5})):
            with self.assertRaises(PermissionError):
                self.settings(bad)
        with self.assertRaises(PermissionError):
            self.settings(self.opening({}, first), reviewed=False)
        saved = self.settings(self.opening({}, first, business={"name": "x"}))
        self.assertTrue(saved["opening_history"][0]["actor"])
        self.assertEqual(self.status()["state"], "ok")
        # Unrelated settings stay editable and do not disturb the log.
        self.settings(dict(saved, business={"name": "y"}), reviewed=False)
        self.assertEqual(self.status()["state"], "ok")
        for edit in (lambda d: d["opening"]["2027"].update(普通預金=999), lambda d: d["opening_history"].clear()):
            data = deepcopy(saved)
            edit(data)
            with self.assertRaises(PermissionError):
                self.settings(data)
            self.config.write_text(json.dumps(data))
            self.assertEqual(self.status()["issues"][0]["item"], "opening:2027")

    def test_opening_balance_of_closed_books(self):
        self.write([], period_history=[dict(action="close")])
        self.review()
        for year in ("2026", "2027"):
            with self.assertRaisesRegex(PermissionError, "締め済み"):
                self.settings(self.opening({}, {"現金": 1, "元入金": 1}, year=year))
        self.settings(self.opening({}, {"現金": 1, "元入金": 1}, year="2028"))


if __name__ == "__main__":
    unittest.main()
