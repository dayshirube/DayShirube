"""A receipt mail that is another copy of a registered payment is not counted as a candidate."""
import base64
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

APP = Path(__file__).resolve().parents[1]
PACK = APP / "packs/bookkeeping"
SKILL = PACK / "skills/bookkeeping"
sys.path.insert(0, str(APP / "tools"))
import prepush  # noqa: E402

RAW = b"From: bill@example.org\nSubject: Receipt\nContent-Type: text/plain\n\nService total JPY 1200"
RUN = """
import sys, json, argparse, base64
sys.path.insert(0, sys.argv[1])
import intake_mail as m
raw = base64.urlsafe_b64encode(base64.b64decode(sys.argv[2])).decode()
def gmail(route, **kw):
    if route == "profile": return {"emailAddress": "me@example.org"}
    if route == "messages": return {"messages": [{"id": "one"}]}
    return dict(labelIds=["Label_1"], internalDate="1796083200000", raw=raw)
m.gmail = gmail
a = argparse.Namespace(month="2026-12", queries=False, rule=None, mailbox="me@example.org", label="Label_1", sender=["bill@example.org"], mode="body", commit=True)
print(json.dumps(m.run(a)[0]))
"""


class InboxTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve()
        self.book = self.root / "data/pack-store/bookkeeping"
        import hashlib
        self.key = hashlib.sha256(RAW).hexdigest()
        self.evidence("ok")

    def write(self, path, data):
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(data), encoding="utf-8")

    def evidence(self, status, amount=1200):
        self.write(self.book / "group-evidence/2026-12.json", {"v": 1, "items": [
            {"id": "ev-1", "date": "2026-12-01", "amount": amount, "partner": "Service", "sha256": "0" * 64, "status": status, "file": "data/receipts/a.pdf"}]})

    def pending(self):
        done = subprocess.run([sys.executable, "-B", "-c", RUN, str(SKILL), base64.b64encode(RAW).decode()], cwd=self.root,
                              env={**os.environ, "BRIDGE_HOME": str(self.root)}, capture_output=True, text=True)
        self.assertEqual(done.returncode, 0, done.stderr)
        return json.loads(done.stdout)["pending"]

    def hint(self, **item):
        self.write(self.book / "group-intake/review-2026-12.json", {"v": 1, "items": {self.key: item}})

    def test_only_a_confirmed_live_match_leaves_the_count(self):
        self.assertEqual(self.pending(), 1)
        self.hint(duplicate="ev-1")   # a suspicion still needs a look
        self.assertEqual(self.pending(), 1)
        self.hint(same="ev-1", yen=1200)
        self.assertEqual(self.pending(), 0)
        self.hint(same="ev-9", yen=1200)
        self.assertEqual(self.pending(), 1)
        self.hint(same="ev-1", yen=1200)
        self.evidence("void")
        self.assertEqual(self.pending(), 1, "voiding the evidence brings the mail back")

    def test_review_refuses_a_different_amount(self):
        ext = self.root / "extensions/gmail-intake/api.py"   # stands in for the add-on that lists the inbox
        ext.parent.mkdir(parents=True)
        ext.write_text(f"def inbox(root, body): return dict(items=[dict(id={self.key!r}, kind='eml', source='mail', date='2026-12-02')])\n")
        obj = self.root / "data/bookkeeping-intake/objects" / (self.key + ".eml")
        obj.parent.mkdir(parents=True)
        obj.write_bytes(RAW)

        def review(**item):
            self.write(self.root / "r.json", {self.key: item})
            return subprocess.run([sys.executable, "-B", str(SKILL / "inbox-review.py"), "2026-12", self.key, "--review", str(self.root / "r.json")],
                                  cwd=self.root, env={**os.environ, "BRIDGE_HOME": str(self.root)}, capture_output=True, text=True)
        for bad in (dict(same="ev-1"), dict(same="ev-1", yen=1300), dict(same="ev-2", yen=1200), dict(same="ev-1", yen=1200, reason="?"),
                    dict(same="ev-1", fx={"original": "1200", "currency": "USD"})):
            self.assertNotEqual(review(**bad).returncode, 0, bad)
        done = review(same="ev-1", yen=1200)
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertEqual(json.loads((self.book / "group-intake/review-2026-12.json").read_text())["items"][self.key]["same"], "ev-1")

    def test_inbox_shows_it_as_registered(self):
        node = prepush.find_node()
        if not node:
            self.skipTest("needs Node.js")
        code = """
global.window = global; global.DSUI = { esc: String, yen: String, date: { today: () => "2026-12-31" } };
global.BKSubscriptions = { report: () => ({ rows: [], notes: [] }) };
require(process.argv[1]);
const items = [{ id: "ev-1", sha256: "x", date: "2026-12-01", amount: 1200, partner: "Service", status: "ok", entries: [] }];
const show = (hint, list = items) => BKInbox({}).model({ ym: "2026-12", items: list, all: [], pre: [] },
  { items: [{ id: "m", ev: "", kind: "eml", source: "mail", date: "2026-12-02", name: "Service", count: 1 }] }, { m: hint }).rows[0].status;
console.log(JSON.stringify([show({ same: "ev-1", yen: 1200 }), show({ duplicate: "ev-1", yen: 1200 }), show({ same: "ev-1", yen: 1200 }, [{ ...items[0], status: "void" }])]));
"""
        done = subprocess.run([node, "-e", code, str(PACK / "inbox.js")], capture_output=True, text=True)
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertEqual(json.loads(done.stdout), ["done", "review", "todo"])


if __name__ == "__main__":
    unittest.main()
