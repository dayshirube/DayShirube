"""Closed periods can change storage format without reopening the journal."""
from sandbox_skip import outside_sandbox  # noqa: E402  (tests/sandbox_skip.py)
from copy import deepcopy
import json
import os
from pathlib import Path
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import unittest
from unittest.mock import patch

APP = Path(__file__).resolve().parents[1]
SKILL = APP / "packs/bookkeeping/skills/bookkeeping"
sys.path.insert(0, str(APP / "tools"))
import bookkeeping_rehearsal as books
import journal_owner
import journal_store


@unittest.skipUnless(os.name == "posix" and shutil.which("node"), "requires POSIX and Node")
class ClosedMonthMigration(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.ws = Path(tmp.name).resolve()
        books._seed(self.ws)
        self.key = "2026-01"
        self.name = f"group-journal/{self.key}.json"
        self.path = self.ws / books.STORE / self.name
        self.old = books._read(self.path)
        self.old.update(v=2, tax_default={"tax_status": "exempt"}, extra={"flag": True})
        self.old["entries"][0]["dr"] = "Demo"
        self.account = {"name": "Demo", "type": "expense", "from_year": 2026}
        books._write(self.ws / books.SETTINGS, {"accounts": [self.account]})
        books._write(self.path, self.old)
        self.before = self.path.read_text(encoding="utf-8")

    def ledger(self, *args, success=True):
        result = subprocess.run([sys.executable, "-B", str(SKILL / "ledger.py"), *args],
                                cwd=self.ws, env={"PATH": os.environ["PATH"], "HOME": str(self.ws),
                                                  "BRIDGE_HOME": str(self.ws)}, capture_output=True, timeout=30)
        self.assertEqual(result.returncode == 0, success, result.stderr.decode()[-400:])
        return result.stdout

    def test_preview_commit_retry_and_restore_source(self):
        original = books._stored(self.ws)
        preview = json.loads(self.ledger("migrate"))
        self.assertEqual(preview["closed_months"], [self.key])
        self.assertFalse(preview["written"])
        self.assertEqual(books._stored(self.ws), original)
        self.assertFalse((self.ws / "data/receipt-backups").exists())
        self.ledger("migrate", "--write", success=False)
        self.assertEqual(books._stored(self.ws), original)
        self.ledger("backup", "init")
        result = json.loads(self.ledger("migrate", "--write"))
        self.assertEqual(result["reports"], preview["reports"])
        self.assertEqual(books._read(self.path), dict(self.old, schema_version=2, account_profile=[self.account],
                                                       migration_backup=result["generation"]))
        migrated = books._stored(self.ws)
        self.assertFalse(json.loads(self.ledger("migrate", "--write"))["written"])
        self.assertEqual(books._stored(self.ws), migrated)
        self.ledger("backup", "restore", result["generation"])
        restored, = (self.ws / ".bookkeeping-local").glob("restore-*")
        self.assertEqual(books._stored(restored), original)

    def test_owner_accepts_only_metadata_and_checks_backup(self):
        unused = dict(self.account, name="Unused")
        books._write(self.ws / books.SETTINGS, {"accounts": [self.account, unused]})
        self.old["schema_version"] = 1
        books._write(self.path, self.old)
        self.before = self.path.read_text(encoding="utf-8")
        self.ledger("backup", "init")
        generation, = (self.ws / "data/receipt-backups/generations").glob("*.bin")
        journal_owner.marker(self.ws).parent.mkdir(exist_ok=True)
        journal_owner.marker(self.ws).touch()
        new = dict(self.old, schema_version=2, migration_backup=generation.name, account_profile=[self.account])

        def submit(value):
            journal_owner.accept(self.ws, {self.name: [self.before, json.dumps(value)]})

        for change in ({"period_history": []}, {"month": "2026-03"}, {"extra": {"flag": 1}}, {"v": 1},
                       {"schema_version": 2.0}, {"tax_default": {}}, {"entries": []},
                       {"account_profile": []}, {"account_profile": [dict(self.account, type="asset")]},
                       {"account_profile": [self.account, unused]},
                       {"migration_backup": "../bad"}, {"migration_backup": "0" * 13 + generation.name[13:]}):
            with self.subTest(change=change), self.assertRaises(PermissionError):
                submit(dict(new, **change))
        for field, value in (("amount", 1001), ("status", "pending"), ("history", [{"x": 1}])):
            tampered = deepcopy(new)
            tampered["entries"][0][field] = value
            with self.assertRaises(PermissionError):
                submit(tampered)
        self.assertEqual(self.path.read_text(encoding="utf-8"), self.before)
        with self.assertRaises(PermissionError):
            journal_store.validate(self.key, self.old, new, True)
        with patch.object(journal_owner, "authenticate", side_effect=AssertionError("unexpected authentication")):
            submit(new)
        self.assertEqual(books._read(self.path), new)
        with self.assertRaises(PermissionError):
            submit(new)

    @outside_sandbox
    def test_protected_worker_sends_complete_mixed_migration(self):
        carry = dict(self.account, name="Carry", type="asset")
        books._write(self.ws / books.SETTINGS, {"accounts": [self.account, carry],
                                               "opening": {"2026": {"Carry": 500, "元入金": 500}}})
        self.ledger("backup", "init")
        marker = journal_owner.marker(self.ws)
        marker.parent.mkdir(exist_ok=True)
        marker.touch()
        with tempfile.TemporaryDirectory(dir="/tmp") as tmp, socket.socket(socket.AF_UNIX) as listener:
            address = str(Path(tmp) / "test.sock")
            listener.bind(address)
            listener.listen()
            env = {"BRIDGE_HOME": str(self.ws), "HOME": str(self.ws), "PATH": os.environ["PATH"],
                   journal_owner.CHANNEL: address}
            with subprocess.Popen([sys.executable, "-B", str(SKILL / "ledger.py"), "migrate", "--write"],
                                  cwd=self.ws, env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE) as proc:
                worker = threading.Thread(target=journal_owner.serve,
                                          args=(self.ws, listener, proc, tempfile.TemporaryDirectory()))
                worker.start()
                try:
                    out, err = proc.communicate(timeout=30)
                finally:
                    if proc.poll() is None:
                        proc.kill()
                        proc.wait()
                    worker.join(3)
                self.assertEqual(proc.returncode, 0, err.decode()[-400:])
        result = json.loads(out)
        self.assertEqual(result["closed_months"], [self.key])
        self.assertEqual(books._read(self.path), dict(self.old, schema_version=2, account_profile=[carry, self.account],
                                                       migration_backup=result["generation"]))
        self.assertEqual(books._read(self.path.with_name("2026-02.json"))["schema_version"], 2)
