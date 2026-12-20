"""Exercise opt-in, retry identity and calendar boundaries without external I/O."""
import datetime as dt
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import usage_metrics as m


class UsageMetricsTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        env = patch.dict(os.environ,DAYSHIRUBE_METRICS_TEST_DIR=folder.name,DAYSHIRUBE_METRICS_TEST_PORT="0")
        env.start()
        self.addCleanup(env.stop)

    def downgrade(self):
        with m.database(m.config()[0]) as db:
            db.execute("UPDATE state SET value='1' WHERE key='version'")
            db.execute("UPDATE pending SET due=0")

    def test_previous_consent_cannot_send(self):
        m.handle(m.ACCEPT)
        m.handle("work")
        self.downgrade()
        with patch.object(m.http.client, "HTTPConnection") as http:
            m.deliver(m.config())
            http.assert_not_called()
        with self.assertRaises(ValueError):
            m.handle("accept")
        state = m.handle("state")
        self.assertIsNone(state["choice"])
        self.assertFalse(state["pending"])
        self.assertEqual(m.handle("accept-v2")["choice"], "on")

    def test_migration_preserves_refusal_and_local_history(self):
        m.handle("decline")
        self.downgrade()
        self.assertEqual(m.handle("state")["choice"], "off")
        m.handle("self")
        m.handle("work")
        self.downgrade()
        self.assertEqual(m.handle("summary")["local"]["work"], [1, 1, 1])

    def test_consent(self):
        m.handle("work")
        self.assertFalse(m.handle("state")["pending"])
        m.handle(m.ACCEPT)
        for action in ("work","view","work"):
            m.handle(action)
        events = m.handle("state")["pending"]
        self.assertEqual([e["stage"] for e in events],["view","work"])
        self.assertEqual(len({e["receipt"] for e in events}),2)
        m.handle("decline")
        m.handle("work")
        self.assertEqual(m.handle("state"),dict(enabled=True,audience="general",choice="off",pending=[],test=True))

    def test_self_is_local_and_switching_resets_consent(self):
        m.handle(m.ACCEPT)
        m.handle("work")
        m.handle("self")
        with self.assertRaises(ValueError):
            m.handle("work", expected="general")
        for action in ("work", "work", "view"):
            m.handle(action)
        self.assertFalse(m.handle("state")["pending"])
        today = m.handle("summary")["local"]
        self.assertEqual(today["view"], [1, 1, 1])
        self.assertEqual(today["work"], today["view"])
        self.assertIsNone(m.handle("general")["choice"])
        self.assertIsNone(m.handle("summary")["local"])
        m.handle("view")
        self.assertFalse(m.handle("state")["pending"])
        m.handle("self")
        self.assertEqual(m.handle("summary")["local"]["view"], [0, 0, 0])

    def test_dev_does_not_touch_everyday_data(self):
        m.handle(m.ACCEPT)
        m.handle("work")
        saved = m.handle("state")
        home = m.config()[0] / "dev"
        home.mkdir()
        (home / ".dayshirube-dev").touch()
        for action in ("state", m.ACCEPT, "general", "work", "summary", "self", "decline"):
            self.assertEqual(m.handle(action, home / "workspace"),
                             dict(audience="test", locked=True, enabled=False))
        self.assertEqual(m.handle("state"), saved)
        m.handle("test")
        m.handle("work")
        self.assertFalse(m.handle("state")["pending"])
        self.assertIsNone(m.handle("summary")["local"])
        with self.assertRaises(ValueError):
            m.handle(m.ACCEPT)

    def test_private_mode_before_rollout(self):
        folder = m.config()[0]
        with patch.object(m, "config", return_value=(folder, "", 0)):
            self.assertFalse(m.handle("state")["enabled"])
            self.assertFalse((folder / "usage.db").exists())
            m.handle("self")
            m.handle("view")
            self.assertEqual(m.handle("summary")["local"]["work"], [0, 0, 0])
            self.assertEqual(m.handle("summary")["local"]["view"], [1, 1, 1])
            m.handle("general")
            self.assertFalse(m.handle(m.ACCEPT)["enabled"])
            self.assertFalse(m.handle("state")["pending"])

    def test_period_totals_and_delivery_guard(self):
        m.handle("self")
        cfg = m.config()
        with m.database(cfg[0]) as db:
            db.executemany("INSERT INTO days VALUES (?,?)",
                           [("2026-11-29",1), ("2026-11-30",1), ("2026-12-01",0), ("2026-12-02",1)])
            local = m.local_summary(db, dt.date(2026,12,1))
            self.assertEqual(local["view"], [1, 2, 1])
            self.assertEqual(local["work"], [0, 1, 0])
            db.execute("INSERT INTO pending VALUES ('{}',?,0)", (m.time.time(),))
        with patch.object(m.http.client,"HTTPConnection") as http:
            m.deliver(cfg)
            http.assert_not_called()

    def test_local_expiry(self):
        m.handle("self")
        today = dt.date.today()
        first = today.replace(day=1, year=today.year-1)
        with m.database(m.config()[0]) as db:
            db.executemany("INSERT INTO days VALUES (?,0)", [(str(first-dt.timedelta(days=1)),), (str(first),)])
        m.handle("state")
        with m.database(m.config()[0]) as db:
            self.assertEqual(db.execute("SELECT day FROM days").fetchall(), [(str(first),)])

    def test_periods(self):
        state = {}
        with m.database(m.config()[0]) as db:
            for offset in [0,0,1,2,8,22]:
                m.record(db,state,"view",dt.date(2026,12,27)+dt.timedelta(days=offset),0)
            rows = [json.loads(x[0]) for x in db.execute("SELECT payload FROM pending ORDER BY rowid")]
        self.assertEqual([r["milestone"] for r in rows],["W0","W1","","","W4"])
        self.assertEqual([r["monthFirst"] for r in rows],[True,False,False,True,False])

    def test_retry_and_cancel(self):
        m.handle(m.ACCEPT)
        m.handle("view")
        cfg = m.config()
        with patch.object(m.http.client,"HTTPConnection") as http:
            http.return_value.getresponse.return_value.status = 503
            for _ in range(2):
                with m.database(cfg[0]) as db:
                    db.execute("UPDATE pending SET due=0")
                m.deliver(cfg)
            calls = http.return_value.request.call_args_list
            self.assertEqual(calls[0],calls[1])
            m.handle("decline")
            m.deliver(cfg)
            self.assertEqual(len(calls),2)
