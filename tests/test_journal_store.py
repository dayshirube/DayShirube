"""Exercise the host boundary independently of pack JavaScript."""
from copy import deepcopy
from pathlib import Path
import json
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import packs


class JournalTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.ws = Path(tmp.name)
        enabled = patch.object(packs, "enabled_packs", return_value=[dict(id="bookkeeping", permissions=["records"])])
        enabled.start()
        self.addCleanup(enabled.stop)
        self.ref = dict(group="journal", key="2027-02")
        self.row = dict(id="a", status="pending", date="2027-02-01", dr="通信費", cr="普通預金", tax="out",
                        amount=150, history=[dict(by="ai",at="1")])
        self.path = self.ws / "data/pack-store/bookkeeping/group-journal/2027-02.json"
        self.path.parent.mkdir(parents=True)
        self.path.write_text(json.dumps(dict(entries=[self.row])))

    def read(self):
        return packs.store(self.ws,"bookkeeping",**self.ref)

    def save(self,data,reviewed=True):
        return packs.store(self.ws,"bookkeeping",data,True,screen_expected=self.read(),reviewed=reviewed,**self.ref)

    def posted(self):
        data=self.read()
        for e in data["entries"]:
            e.update(status="ok")
            e["history"].append(dict(at="2",by="screen"))
        return data

    def test_tax_dates_and_supplier(self):
        import journal_store
        for day, code, partner, valid in [
            ("2019-09-30", "sale10", "", False), ("2019-10-01", "sale8", "", True),
            ("2023-09-30", "buy8_partial", "A", False), ("2023-10-01", "buy8_partial", "A", True),
            ("2031-09-30", "buy10_partial", "A", True), ("2031-10-01", "buy10_partial", "A", False),
            ("2031-10-01", "buy10_none", "A", True), ("2027-01-01", "unknown", "", False),
            ("2027-01-01", "non_taxable", "", True), ("2027-01-01", "zero", "", True)]:
            self.assertEqual(journal_store.valid_tax(dict(date=day,tax=code,partner=partner)),valid)
        proposal = self.posted()
        proposal["entries"][0].update(tax="buy10_partial", partner=" ")
        with self.assertRaises(PermissionError):
            self.save(proposal)
        proposal["entries"][0]["partner"] = "A"
        self.assertEqual(self.save(proposal)["entries"][0]["status"], "ok")

    def test_interruption(self):
        (self.path.parent.parent / ".journal-undo").write_text("{}")
        with self.assertRaises(PermissionError):
            self.read()
        with self.assertRaises(PermissionError):
            packs.store_records(self.ws,"bookkeeping","journal")
        with self.assertRaises(PermissionError):
            packs.store(self.ws,"bookkeeping",{},True,**self.ref)

    def test_approval(self):
        with self.assertRaises(PermissionError):
            self.save(self.posted(),False)
        with self.assertRaises(PermissionError):
            packs.store(self.ws,"bookkeeping",self.posted(),True,**self.ref)
        data=self.save(self.posted())
        self.assertTrue(data["entries"][0]["history"][-1]["actor"])
        with self.assertRaises(PermissionError):
            self.save(dict(entries=[]))
        data["entries"][0]["amount"]=1
        with self.assertRaises(PermissionError):
            self.save(data)

    def test_reversal(self):
        data=self.save(self.posted())
        x=data["entries"][0]
        event=dict(at="3",by="screen",reason="cancel",before={k:v for k,v in x.items() if k!="history"})
        x.update(reversed_by="b")
        x["history"].append(event)
        data["entries"].append(dict(self.row,id="b",status="ok",reverses="a",history=[event]))
        with self.assertRaises(PermissionError):
            self.save(deepcopy(data))
        data["entries"][1].update(dr="普通預金",cr="通信費")
        self.save(data)
        self.assertEqual(len(self.read()["entries"]),2)

    def test_partial_approval(self):
        rows=[dict(self.row,id=str(i),part=i,parts=2,voucher="v") for i in (1,2)]
        self.path.write_text(json.dumps(dict(entries=rows)))
        data=self.posted()
        data["entries"][1]=rows[1]
        with self.assertRaises(PermissionError):
            self.save(data)
        self.save(self.posted())

    def test_t48_valid_at_approval_not_just_import(self):
        for count in (1, 2):
            entries = [dict(self.row, id=str(i), amount=100+i) for i in range(count)]
            entries[-1]["dr"] = "業務用機材"
            self.path.write_text(json.dumps(dict(entries=entries)))
            with self.assertRaises(PermissionError):
                self.save(self.posted())
            self.assertEqual(self.read()["entries"], entries)
        account = dict(name="業務用機材", type="asset", from_year=2028)
        config = self.ws / "data/pack-store/bookkeeping.json"
        config.write_text(json.dumps(dict(accounts=[account])))
        with self.assertRaises(PermissionError):
            self.save(dict(self.posted(), account_profile=[account]))
        account["from_year"] = 2027
        config.write_text(json.dumps(dict(accounts=[account])))
        self.save(dict(self.posted(), account_profile=[account]))
        self.assertEqual(self.read()["entries"][-1]["status"], "ok")

    def test_t40_close_and_reopen(self):
        close = dict(by="screen", action="close", reason="reviewed")
        with self.assertRaises(PermissionError):
            self.save(dict(self.read(), period_history=[close]))
        self.save(self.posted())
        with self.assertRaises(PermissionError):
            self.save(dict(self.read(), period_history=[close]), reviewed=False)
        self.save(dict(self.read(), period_history=[close]))
        locked = self.read()
        self.assertTrue(locked["period_history"][0]["actor"])
        for changed in (dict(locked, entries=locked["entries"]+[dict(self.row,id="new")]),
                        dict(locked, period_history=[]), dict(locked, index={})):
            with self.assertRaises(PermissionError):
                self.save(changed)
        for reason in ("  ", "new receipt"):
            data = deepcopy(locked)
            data["period_history"].append(dict(action="reopen", by="screen", reason=reason))
            if reason.strip():
                self.save(data)
            else:
                with self.assertRaises(PermissionError):
                    self.save(data)
        self.assertEqual(len(self.read()["period_history"]), 2)
        self.save(dict(self.read(), entries=locked["entries"]+[dict(self.row,id="new")]))

    def test_t11_startup_limit_at_approval(self):
        other = self.path.with_name("2026-12.json")
        capital = dict(self.row, date="2026-12-01", dr="開業費", cr="事業主借", amount=24000, status="ok")
        other.write_text(json.dumps(dict(entries=[capital])))
        token = packs.store(self.ws, "bookkeeping", group="seal", key="status")["token"]
        packs.store(self.ws, "bookkeeping", {"token": token}, True, group="seal", key="review", reviewed=True)
        amort = dict(self.row, dr="開業費償却", cr="開業費")
        self.path.write_text(json.dumps(dict(entries=[dict(amort, amount=24001)])))
        with self.assertRaisesRegex(PermissionError, "開業費"):
            self.save(self.posted())
        self.path.write_text(json.dumps(dict(entries=[dict(amort, amount=24000)])))
        self.save(self.posted())
