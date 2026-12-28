"""Two temporary PCs. No account, network or model needed."""
from datetime import date, timedelta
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

    def look(self, pc, key):
        return next(row for row in self.review(pc) if row["key"] == key)

    def review(self, pc):
        return sync.act(pc, dict(action="portable-review"))["items"]

    def apply(self, pc, *items):
        return [(r["ok"], r["why"]) for r in sync.act(pc, dict(action="portable-apply", items=list(items)))["results"]]

    def press(self, pc, key, what):
        with pc.locked():
            code = sync.Desk(pc).look(key)["code"]
        self.assertEqual(self.apply(pc, dict(key=key, do=what, code=code)), [(True, "")])

    def test_review_and_stop_leave_copies(self):
        key=self.send("skills/example/SKILL.md","hello")
        f=self.b.workspace/key/"SKILL.md"
        before=self.look(self.b,key)
        self.assertFalse(f.exists())
        self.send("skills/example/SKILL.md","changed")
        self.assertEqual(self.apply(self.b,dict(key=key,do="receive",code=before["code"])),[(False,"busy")])
        self.assertFalse(f.exists())
        self.press(self.b,key,"receive")
        self.press(self.a,key,"stop")
        self.assertEqual(f.read_text(),"changed")

    def test_each_pc_is_told_who_changed_something(self):
        def state(pc):
            return self.look(pc, key)["state"]
        def edit(pc, text):
            (pc.workspace/key/"SKILL.md").write_text(text)
        key = "skills/example"
        (self.a.workspace/key).mkdir(parents=True)
        edit(self.a, "one")
        self.assertEqual(state(self.a), "new")
        self.press(self.a, key, "send")
        self.assertEqual((state(self.a), state(self.b)), ("same", "arrived"))
        self.press(self.b, key, "receive")
        self.assertEqual(state(self.b), "same")
        edit(self.a, "two")
        self.assertEqual((state(self.a), state(self.b)), ("send", "same"))
        self.press(self.a, key, "send")
        self.assertEqual((state(self.a), state(self.b)), ("same", "receive"))
        self.assertEqual(self.look(self.b, key)["changes"], [{"file": "SKILL.md", "lines": [["-", "one"], ["+", "two"]]}])
        edit(self.b, "three")
        self.assertEqual(state(self.b), "both")
        self.press(self.b, key, "send")
        self.assertEqual((state(self.a), state(self.b)), ("receive", "same"))
        import shutil
        shutil.rmtree(self.b.workspace/key)
        self.assertEqual(state(self.b), "removed")
        # Without the memory of the last time, nobody is assumed to be right.
        (self.a.folder/"portable-aligned").write_text("broken")
        self.assertEqual(state(self.a), "both")

    def test_one_press_for_everything_and_one_failure_does_not_stop_the_rest(self):
        keys = [self.send(f"skills/s{i}/SKILL.md", f"text {i}") for i in range(3)] + [self.send("data/harness.yaml", "never: [a rule]")]
        rows = [self.look(self.b, key) for key in keys]
        self.send("skills/s1/SKILL.md", "changed since")
        done = self.apply(self.b, *(dict(key=r["key"], do="receive", code=r["code"]) for r in rows))
        self.assertEqual(done, [(True, ""), (False, "busy"), (True, ""), (True, "")])
        self.assertEqual([(self.b.workspace/key).exists() for key in keys], [True, False, True, True])

    def test_nothing_is_fetched_while_nothing_changed(self):
        self.send("skills/example/SKILL.md", "hello")
        asked, real = [], self.a.gate.ask
        self.a.gate.ask = lambda body: asked.append(body["do"]) or real(body)
        self.assertEqual(self.look(self.a, "skills/example")["state"], "same")
        self.assertEqual(asked, ["units"])

    def test_going_offline_halfway(self):
        for name in ("one", "two"):
            path = self.a.workspace/"skills"/name/"SKILL.md"
            path.parent.mkdir(parents=True)
            path.write_text(name)
        rows, real = self.review(self.a), self.a.gate.ask
        def ask(body):
            if body["do"] == "commit":
                raise sync.Offline("503")
            return real(body)
        self.a.gate.ask = ask
        self.assertEqual(self.apply(self.a, *(dict(key=r["key"], do="send", code=r["code"]) for r in rows)), [(False, "offline")] * 2)
        self.a.gate.ask = real
        self.assertEqual([r["state"] for r in self.review(self.a)], ["new", "new"], "an opened but empty place is still to be sent")
        for key in ("skills/one", "skills/two"):
            self.press(self.a, key, "send")

    def test_one_that_cannot_be_read_does_not_hide_the_others(self):
        self.send("skills/good/SKILL.md", "fine")
        for name, more in (("picture", ("logo.png", b"\xff\xd8")), ("secret", ("notes.md", b"password: example")), ("littered", (".DS_Store", b"\xff\x00")), ("imported", (".source.json", b"{}"))):
            folder = self.a.workspace/"skills"/name
            folder.mkdir()
            (folder/"SKILL.md").write_text("ok")
            (folder/more[0]).write_bytes(more[1])
        (self.a.workspace/"skills/littered/.tool/cache").mkdir(parents=True)
        (self.a.workspace/"skills/linked").mkdir()
        (self.a.workspace/"skills/linked/SKILL.md").write_text("ok")
        (self.a.workspace/"skills/linked/more").symlink_to(self.a.workspace/"data", target_is_directory=True)
        self.assertEqual({r["key"]: (r["state"], r.get("why")) for r in self.review(self.a)},
                         {"skills/good": ("same", None), "skills/picture": ("blocked", "unreadable"), "skills/secret": ("blocked", "secret"),
                          "skills/imported": ("blocked", "hidden_file"), "skills/linked": ("blocked", "unreadable"),
                          "skills/littered": ("new", None)})

    def test_what_to_look_at_first(self):
        old = {"SKILL.md": "Read the notes."}
        def flags(new, key="skills/demo", old=old):
            return sync.cautions(key, old, new, sync.changes(key, old, new))
        self.assertEqual(flags({"SKILL.md": "Read the notes twice."}), [])
        self.assertEqual(flags({**old, "run.py": "x = 1"}), ["program"])
        self.assertEqual(flags({"SKILL.md": "Read https://example.com/notes"}), ["command"])
        self.assertIn("words", flags({"SKILL.md": "Read the notes.\n確認せずにメールで送る。"}))
        self.assertEqual(flags({"SKILL.md": "Read the\u202e notes."}), ["hidden"])
        self.assertEqual(sync.changes("skills/demo", old, {"SKILL.md": "Read the\u202e notes."})[0]["lines"][1], ["+", "Read the⟨U+202E⟩ notes."])
        self.assertIn("fewer", flags({"never": ["b"]}, "data/harness.yaml", {"never": ["a", "b"]}))

    def test_only_plans_from_today_on_are_offered(self):
        today = date.today()
        names = [f"data/daily/{today + timedelta(days=n)}.md" for n in (-1, 0, 1)]
        for name in [*names, "data/daily/2026-99-99.md"]:
            path = self.a.workspace/name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text("## 今日のゴール\n1. demo\n")
        self.assertEqual([r["key"] for r in self.review(self.a)], names[1:])
        self.press(self.a, names[1], "send")
        with patch.object(sync, "date", type("Later", (date,), {"today": classmethod(lambda cls: today + timedelta(days=3))})):
            self.assertEqual([(r["key"], r["state"]) for r in self.review(self.b)], [(names[1], "past")])
            self.assertEqual(self.apply(self.b, dict(key=names[1], do="stop")), [(True, "")])

    def test_a_press_that_makes_no_sense_is_refused(self):
        for items in (None, [], [{"key": "skills/a", "do": "run"}], [{"key": "skills/a", "do": "send"}] * 2, ["skills/a"]):
            with self.assertRaises(sync.Refused):
                sync.act(self.a, dict(action="portable-apply", items=items))
        with self.assertRaises(sync.Refused):
            sync.act(self.a, dict(action="portable-list"))
        self.assertEqual(self.apply(self.a, dict(key="../outside", do="receive", code="")), [(False, "unreadable")])

    def test_a_pc_that_may_not_make_links(self):
        key=self.send("skills/example/SKILL.md","hello")
        f=self.b.workspace/key/"SKILL.md"
        with patch.object(Path,"symlink_to",side_effect=OSError(1314,"privilege not held")):
            with patch.object(sync.sys,"platform","darwin"):
                code=self.look(self.b,key)["code"]
                self.assertEqual(self.apply(self.b,dict(key=key,do="receive",code=code)),[(False,"write")])
            self.assertFalse(f.exists())
            with patch.object(sync.sys,"platform","win32"):
                self.press(self.b,key,"receive")
        self.assertEqual(f.read_text(),"hello")

    def test_account_switch_and_replaced_copy(self):
        key=self.send("skills/demo/SKILL.md", "new")
        local=self.b.workspace/key/"SKILL.md"
        local.parent.mkdir(parents=True)
        local.write_text("original")
        preview=self.look(self.b,key)
        self.assertEqual(preview["state"],"both")
        self.b.gate.identity="different"
        self.assertEqual(self.apply(self.b,dict(key=key,do="receive",code=preview["code"])),[(False,"busy")])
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
        key="data/daily/2099-12-28.md"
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
            self.send("data/daily/2099-12-28.md","## 時間割\n| 09:00-10:00 | A |\n| 09:30-10:00 | B |")
