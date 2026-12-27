"""Round trips and cross-meeting reconciliation in a disposable workspace."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest

CORE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(CORE / "tools"))
import people_followup as pf
import packs


class Followup(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.home = Path(temp.name) / "ws"
        self.data = self.home / "data"
        self.data.mkdir(parents=True)
        (self.data / "people.yaml").write_text("people: [{name: Ann, aliases: [A1]}, {name: Bob}]")

    def change(self, op, **req):
        return pf.change(self.data, dict(who="A1", op=op, **req))

    def test_carry_wait_done_reopen_and_stale_edit(self):
        r = self.change("add", kind="topic", text="Budget?")
        self.assertEqual(self.change("add", kind="topic", text="Budget?"), r)
        self.assertEqual(pf.screen(self.data, [], [])["people_topics"][0]["who"], "Ann")
        uid = r["id"]
        self.change("wait", id=uid)
        self.assertFalse(pf.screen(self.data, [], [])["people_topics"])
        with self.assertRaises(ValueError):
            self.change("edit", id=uid, text="new")
        self.change("done", id=uid, revision=1)
        self.assertEqual(self.change("reopen", id=uid, revision=2)["kind"], "wait")
        with self.assertRaises(ValueError):
            pf.change(self.data, dict(who="Bob", op="delete", id=uid, revision=3))

    def test_memory_needs_source_and_explicit_acceptance(self):
        for op in ("add", "propose"):
            with self.assertRaises(ValueError):
                self.change(op, kind="memory", text="Annual costs")
        r = self.change("propose", kind="memory", text="Annual costs", source="Review 12/12")
        self.assertEqual(r["state"], "review")
        self.assertFalse(pf.screen(self.data, [], [])["people_topics"])
        self.change("accept", id=r["id"])
        self.change("edit", id=r["id"], revision=1, text="Monthly costs")
        self.assertEqual(pf.load(self.data)[0]["source"], "Review 12/12")
        self.change("delete", id=r["id"], revision=2)
        self.assertFalse(pf.load(self.data))

    def test_minutes_dedupe_reference_done_unknown_and_ambiguous(self):
        def minutes(date, name, notes):
            return dict(date=date, title=name, path=date + ".md", text="## ToDo\n" + notes)
        meetings = [minutes("2025-01-01", "A1", "- Send → WEB-1\n- Decide\n- Open\n- Old → WEB-3"),
                    minutes("2025-02-01", "Ann", "- Decide\n- [x] Ignore\n- Pending → WEB-2"),
                    minutes("2025-03-01", "Bob", "- Other")]
        tasks = [dict(id="WEB-1", status="done"), dict(id="WEB-2", status="waiting"),
                 dict(id="WEB-4", people=["Ann"], title="Open", status="doing")]
        def read():
            return pf.detail(self.data, "Ann", meetings, [{"tasks": tasks}])
        out = read()
        self.assertEqual(out["linked"], ["WEB-2", "WEB-4"])
        self.assertEqual([r["text"] for r in out["homework"]], ["Decide", "Old"])
        self.assertEqual(out["homework"][0]["date"], "2025-02-01")
        self.change("dismiss", kind="give", text="Decide", origin=out["homework"][0]["origin"])
        tasks.append(dict(id="WEB-5", people=["Ann"], title="Open", status="done"))
        self.assertEqual([r["text"] for r in read()["homework"]], ["Open", "Old"])

    def test_list_is_private_and_resolves_only_unique_tasks(self):
        self.change("propose", kind="memory", text="Private preference", source="Private evidence")
        self.change("add", kind="wait", text="Draft.", source="Private evidence")
        r = self.change("propose", kind="give", text="Private suggestion", source="Private evidence")
        people = [{"name": "Ann", "aliases": ["A1"]}, {"name": "Bob"}]
        tasks = [dict(id="A-1", title="Draft", people=["A1"], status="done")]
        def read():
            result = pf.screen(self.data, [{"tasks": tasks}], people)
            self.assertNotIn("Private", json.dumps(result))
            return result
        self.assertEqual(read()["people_reviews"], {"Ann": 2})
        self.assertEqual(read()["people_actions"], [{"who": "Ann", "kind": "wait", "task": "A-1"}])
        self.change("delete", id=r["id"])
        people[1]["aliases"] = ["A1"]
        self.assertEqual(read()["people_actions"][0]["text"], "Draft.")
        self.assertEqual(read()["people_reviews"], {"Ann": 1})

    def test_invalid_store_preserved(self):
        f = self.data / pf.FILE
        f.write_text("{}")
        with self.assertRaises(ValueError):
            self.change("add", kind="topic", text="Budget?")
        self.assertEqual(f.read_text(), "{}")

    def test_contact_cli(self):
        shutil.copytree(CORE / "template/workspace", self.home, dirs_exist_ok=True,
                        ignore=shutil.ignore_patterns("people.yaml"))
        packs.initialize_workspace(self.home)
        def call(*args):
            return subprocess.check_output([sys.executable, str(CORE / "tools/tasks.py"), "contact", *args],
                                           cwd=CORE, text=True, env={**os.environ, "BRIDGE_HOME": str(self.home)})
        call("topic", "A1", "Budget?")
        call("propose", "Ann", "memory", "Annual costs", "Meeting 12/12")
        brief = json.loads(call("brief", "Ann"))
        self.assertEqual([r["text"] for r in brief["open"]], ["Budget?"])
        self.change("accept", id=pf.load(self.data)[1]["id"])
        self.assertEqual(len(json.loads(call("brief", "Ann"))["open"]), 2)
