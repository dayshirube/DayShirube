from pathlib import Path
import hashlib
import sys
import tempfile
import time
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import ai_auto_switch as switch
import notification_history as history


class AutoSwitchTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.folder = Path(tmp.name)
        self.now = time.time()
        self.account = hashlib.sha256(b"sample").hexdigest()
        self.windows = ["codex:primary:300", "codex:secondary:10080"]

    def record(self, seconds, left, windows=None, account=None):
        keys = windows or self.windows
        history.record_allowance(self.folder, "codex", "Codex", account or self.account,
                                 {k:(self.now-seconds,left) for k in keys},
                                 resets={k:self.now+7200 for k in keys})

    def test_snapshot(self):
        self.record(1800, 35, self.windows[:1])
        self.assertNotIn("codex", switch.snapshot(self.folder))
        self.record(1800, 35)
        self.record(900, 25)
        self.record(0, 15)
        group = switch.snapshot(self.folder)["codex"]
        self.assertEqual(group["key"], switch.binding("codex",self.account,["7d","5h"]))
        self.assertNotIn(self.account, str(group))
        for row in group["rows"]:
            self.assertTrue(row["falling"])
            self.assertAlmostEqual(row["eta"],self.now+1350)
        self.record(-1, 12, self.windows[:1], "another")
        self.assertNotIn("codex", switch.snapshot(self.folder))

    def test_verify_destination(self):
        guard = dict(key=switch.binding("codex",self.account,["5h","7d"]), mode="safe", floor=20)
        def verify(identity="sample", left=21, windows=None, enabled=True, **extra):
            def read(monitor):
                monitor._save("codex","Codex",identity,{k:(self.now,left) for k in windows or self.windows},
                              {k:self.now+7200 for k in self.windows})
            with patch.object(switch.watch.Watch,"codex",read):
                switch.verify(dict(agent="codex",auto_switch=guard,mode="safe",**extra),
                              self.folder,self.folder,lambda:{"preferences":{"notify_ai_allowance":enabled}},
                              None,[dict(id="codex",ok=True,modes=[["safe","Safe"]])])
        verify()
        for change in [dict(identity="other"),dict(left=20),dict(windows=self.windows[:1]),
                       dict(enabled=False),dict(service_tier="fast"),dict(session="existing")]:
            with self.subTest(change=change), self.assertRaises(ValueError):
                verify(**change)
