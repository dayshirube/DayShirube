"""Exercise the optional owner boundary using disposable workspaces only."""
from copy import deepcopy
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import journal_owner as owner
import journal_store


class OwnerTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.ws = Path(tmp.name).resolve()
        self.key = "2027-02"
        self.name = "group-journal/2027-02.json"
        self.path = owner.root(self.ws)/self.name
        self.path.parent.mkdir(parents=True)
        self.entry = dict(id="j1",date="2027-02-01",dr="通信費",cr="普通預金",status="pending",
                          amount=100,tax="out",history=[dict(at="1",by="ai")])
        with patch.object(owner,"authenticate") as auth:
            owner.mode(self.ws, True, {"enable":True})
            auth.assert_called_once()

    def send(self, entries, before=None):
        owner.accept(self.ws,{self.name:[before,json.dumps(dict(entries=entries))]})

    def test_pending_only(self):
        self.send([self.entry])
        first = self.path.read_text()
        for entries in ([],[dict(self.entry,status="ok")],[dict(self.entry,status="void")]):
            with self.assertRaises(PermissionError):
                self.send(entries,first)
        with self.assertRaises(PermissionError):
            self.send([self.entry])
        self.assertEqual(self.path.read_text(),first)
        with self.assertRaises(PermissionError):
            owner.accept(self.ws,{"other/path":[None,"{}"]})

    def test_posted(self):
        row = dict(self.entry,status="ok")
        first = json.dumps(dict(entries=[row]))
        self.path.write_text(first)
        for entries in ([],[dict(row,amount=50)],[dict(row,status="pending")]):
            with self.assertRaises(PermissionError):
                self.send(entries,first)
        self.send([row,dict(self.entry,id="j2")],first)

    def test_screen_confirmation(self):
        old = dict(entries=[self.entry])
        new = deepcopy(old)
        new["entries"][0].update(status="ok")
        new["entries"][0]["history"].append(dict(at="2",by="screen"))
        with journal_store.access(self.ws):
            with patch.object(owner,"authenticate",side_effect=PermissionError) as auth:
                with self.assertRaises(PermissionError):
                    journal_store.validate(self.key,old,new,True)
                auth.assert_called_once()
            with patch.object(owner,"authenticate") as auth:
                journal_store.validate(self.key,old,new,True)
                auth.assert_called_once()
            with self.assertRaises(PermissionError):
                journal_store.validate(self.key,old,new,False)

    def test_period_requires_owner(self):
        before = dict(entries=[])
        after = dict(entries=[], period_history=[dict(action="close", by="screen", reason="checked")])
        with self.assertRaises(PermissionError):
            owner.accept(self.ws, {self.name:[None, json.dumps(after)]})
        with journal_store.access(self.ws), patch.object(owner, "authenticate") as auth:
            journal_store.validate(self.key, before, after, True)
            auth.assert_called_once()
        self.path.write_text(json.dumps(after))
        with self.assertRaises(PermissionError):
            self.send([self.entry], self.path.read_text())

    def test_migration_readback(self):
        row = dict(self.entry,status="ok")
        before = json.dumps(dict(entries=[row]))
        after = json.dumps(dict(entries=[row],schema_version=2))
        self.path.write_text(before)
        original = owner.put

        def skip_month(path, body):
            if path != self.path:
                original(path, body)

        with patch.object(owner, "put", side_effect=skip_month):
            with self.assertRaises(PermissionError):
                owner.accept(self.ws, {self.name:[before,after]})
        self.assertEqual(self.path.read_text(),before)
        self.assertFalse((owner.root(self.ws)/".journal-undo").exists())
        owner.accept(self.ws, {self.name:[before,after]})
        self.assertEqual(self.path.read_text(),after)

    def test_recover(self):
        after=json.dumps(dict(entries=[self.entry]))
        self.path.write_text(after)
        undo=owner.root(self.ws)/".journal-undo"
        undo.write_text(json.dumps({self.name:[None,after]}))
        owner.accept(self.ws,{})
        self.assertFalse(self.path.exists())
        self.assertFalse(undo.exists())

    @unittest.skipUnless(sys.platform=="darwin","macOS only")
    def test_isolated_agent(self):
        self.path.write_text('{"entries":[]}')
        script = """
from pathlib import Path
import json, os, socket, sys
book=Path(sys.argv[1])
for p in (book,Path(sys.argv[2]),book.parent/'2027-03.json'):
    try:
        p.write_text('{}')
    except PermissionError:
        continue
    raise AssertionError('Direct write allowed')
try:
    book.unlink()
except PermissionError:
    pass
else:
    raise AssertionError('Direct removal allowed')
with socket.socket(socket.AF_UNIX) as s:
    s.connect(os.environ['DAYSHIRUBE_JOURNAL_CHANNEL'])
    s.sendall(json.dumps({'group-journal/2027-02.json':[book.read_text(),sys.argv[3]]}).encode())
    s.shutdown(socket.SHUT_WR)
    assert s.recv(16)==b'OK'
"""
        # macOS cannot nest sandboxes, so this needs a run outside any of them.
        if subprocess.run(["/usr/bin/sandbox-exec","-p","(version 1)(allow default)","/usr/bin/true"],
                          capture_output=True).returncode:
            self.skipTest("already inside a macOS sandbox")
        proc=owner.launch(self.ws,[sys.executable,"-B","-c",script,str(self.path),
                        str(owner.marker(self.ws)),json.dumps(dict(entries=[self.entry]))],
                        env=dict(os.environ),stderr=subprocess.PIPE,text=True)
        _,err=proc.communicate(timeout=15)
        self.assertEqual(proc.returncode,0,err)
        self.assertEqual(json.loads(self.path.read_text())["entries"],[self.entry])
