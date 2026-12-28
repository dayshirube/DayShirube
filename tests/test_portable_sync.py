"""Two temporary PCs. No account, network or model needed."""
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path[:0] = [str(Path(__file__).resolve().parents[1]/"tools"),str(Path(__file__).parent)]
import portable_sync as sync
from task_sync_gate import Shared, Gate
from task_sync_stand_in import StandIn

class Portable(unittest.TestCase):
    def setUp(self):
        cloud = StandIn()
        cloud.active.add("alice")
        cloud.kinds = dict(cloud.kinds, portable=1)
        def pc():
            root = Path(self.enterContext(tempfile.TemporaryDirectory()))
            return Shared(root, Gate(lambda req:cloud.answer("alice",req)))
        self.a,self.b = pc(),pc()

    def send(self, key, text):
        path=self.a.workspace/key
        path.parent.mkdir(parents=True,exist_ok=True)
        path.write_text(text)
        if key.endswith("/SKILL.md"):
            key=key.rsplit("/",1)[0]
        self.press(self.a, key, "send")
        return key

    def press(self, pc, key, what):
        preview=sync.act(pc,dict(action="portable-preview",key=key))
        return sync.act(pc,dict(action="portable-"+what,key=key,code=preview["code"]))

    def test_review_and_stop_leave_copies(self):
        key=self.send("skills/example/SKILL.md","hello")
        f=self.b.workspace/key/"SKILL.md"
        before=sync.act(self.b,dict(action="portable-preview",key=key))
        self.assertFalse(f.exists())
        self.send("skills/example/SKILL.md","changed")
        with self.assertRaises(sync.Refused):
            sync.act(self.b,dict(action="portable-receive",key=key,code=before["code"]))
        self.press(self.b,key,"receive")
        self.press(self.a,key,"stop")
        self.assertEqual(f.read_text(),"changed")

    def test_a_pc_that_may_not_make_links(self):
        key=self.send("skills/example/SKILL.md","hello")
        f=self.b.workspace/key/"SKILL.md"
        with patch.object(Path,"symlink_to",side_effect=OSError(1314,"privilege not held")):
            with patch.object(sync.sys,"platform","darwin"), self.assertRaises(OSError):
                self.press(self.b,key,"receive")
            self.assertFalse(f.exists())
            with patch.object(sync.sys,"platform","win32"):
                self.press(self.b,key,"receive")
        self.assertEqual(f.read_text(),"hello")

    def test_account_switch_and_replaced_copy(self):
        key=self.send("skills/demo/SKILL.md", "new")
        local=self.b.workspace/key/"SKILL.md"
        local.parent.mkdir(parents=True)
        local.write_text("original")
        preview=sync.act(self.b,dict(action="portable-preview",key=key))
        self.b.gate.identity="different"
        with self.assertRaises(sync.Refused):
            sync.act(self.b,dict(action="portable-receive",key=key,code=preview["code"]))
        self.assertEqual(local.read_text(),"original")
        self.press(self.b,key,"receive")
        self.assertEqual(local.read_text(),"new")
        self.assertEqual(next((self.b.workspace/".bridge/portable-history").glob("*/SKILL.md")).read_text(),"original")

    def test_excludes_generated_rules_and_hooks(self):
        import harness
        key=self.send("CLAUDE.md","Rule\n"+harness.BEGIN+"\nlocal\n"+harness.END)
        self.press(self.b,key,"receive")
        self.assertEqual((self.b.workspace/key).read_text(),"Rule\n")
        key=self.send("data/harness.yaml","never: [test]\nafter_edit: [{run: local}]")
        self.press(self.b,key,"receive")
        self.assertNotIn("local",(self.b.workspace/key).read_text())

    def test_plan_replaces_instead_of_appending(self):
        key="data/daily/2026-12-28.md"
        p=self.b.workspace/key
        p.parent.mkdir(parents=True)
        p.write_text("## 時間割\n| 09:00-10:00 | previous | - | - |\n## 棚卸\nkeep\n")
        self.send(key,"## 今日のゴール\n1. demo\n## 時間割\n| 09:00-10:00 | new | - | - |\n## 棚卸\nprivate")
        self.press(self.b,key,"receive")
        self.assertEqual(sync.local(self.b.workspace,key),sync.local(self.a.workspace,key))
        self.assertIn("keep",p.read_text())
        self.assertNotIn("private",p.read_text())
        self.assertNotIn("previous",p.read_text())

    def test_unsafe_content_is_rejected(self):
        for data in ({"SKILL.md":"ok","../file":"no"},{"SKILL.md":"ok",".env":"x"},{"SKILL.md":"password=example"},{"SKILL.md":'{"password":"example"}'}):
            with self.assertRaises(sync.Refused):
                sync.validate("skills/sample",data)
        with self.assertRaises(sync.Refused):
            self.send("data/daily/2026-12-28.md","## 時間割\n| 09:00-10:00 | A |\n| 09:30-10:00 | B |")
