"""A token of the vault put into a .env file (tools/secret_env.py) and its last day. Every value is made up."""
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

CORE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(CORE / "tools"))
import secret_env
import secrets_vault as vault
import vault_crypt


class SecretEnv(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve()
        self.data, self.app = self.root / "ws/data", self.root / "app"
        self.data.mkdir(parents=True)
        self.app.mkdir()
        self.file = self.app / ".env.local"
        for change in (patch.object(vault_crypt, "enabled", return_value=False), patch.object(vault, "_OPEN", {"until": 0.0})):
            change.start()
            self.addCleanup(change.stop)

    def act(self, action="set", name="site", env=None, **more):
        env = {"file": str(self.file), "key": "SITE_TOKEN"} if env is None else env
        return vault.action(self.data, {"action": action, "name": name, "env": env, **more}, env_roots=[self.app])

    def test_saves_and_writes_only_that_setting(self):
        self.file.write_text("# note\r\nA=1\r\nexport SITE_TOKEN=\r\nB=2")
        os.chmod(self.file, 0o640)
        answer = self.act(value="tok_1", expires="2027-01-31")
        self.assertEqual(self.file.read_bytes(), b"# note\r\nA=1\r\nexport SITE_TOKEN=tok_1\r\nB=2")
        self.assertEqual(self.file.stat().st_mode & 0o777, 0o640)
        self.assertNotIn("tok_1", str(answer))
        row = vault.listing(self.data)[0]
        self.assertEqual((row["name"], row["expires"]), ("site", "2027-01-31"))
        self.assertNotIn("value", row)

    def test_new_file_and_a_value_already_in_the_vault(self):
        self.act(value="tok_1", env={"file": str(self.file), "key": "A"})
        self.assertEqual((self.file.read_text(), self.file.stat().st_mode & 0o777), ("A=tok_1\n", 0o600))
        self.act("env")
        self.assertEqual(self.file.read_text(), "A=tok_1\nSITE_TOKEN=tok_1\n")
        self.assertEqual(list(self.app.iterdir()), [self.file])

    def test_another_value_is_replaced_only_after_a_question(self):
        self.file.write_text("SITE_TOKEN='old one'\n")
        with self.assertRaises(secret_env.Exists):
            self.act(value="new")
        self.assertEqual((self.file.read_text(), vault.listing(self.data)), ("SITE_TOKEN='old one'\n", []))   # nothing half done
        self.act(value="it is $new", env={"file": str(self.file), "key": "SITE_TOKEN", "replace": True})
        self.assertEqual(self.file.read_text(), "SITE_TOKEN='it is $new'\n")

    def renew(self, value, name="site", **more):
        return vault.action(self.data, {"action": "set", "name": name, "value": value, **more}, env_roots=[self.app])

    def test_a_new_value_follows_into_the_files_that_had_the_old_one(self):
        other = self.app / ".env"
        self.act(value="tok_1")
        self.act("env", env={"file": str(other), "key": "TOKEN"})
        self.assertEqual([x["key"] for x in vault.listing(self.data)[0]["envs"]], ["SITE_TOKEN", "TOKEN"])
        other.write_text('A=1\nTOKEN="tok_1"  # mine\n')
        answer = self.renew("it is new", name="site-2", rename="site")   # a new name keeps the places
        self.assertEqual([x.get("done") for x in answer["synced"]], [True, True])
        self.assertEqual((self.file.read_text(), other.read_text()), ("SITE_TOKEN='it is new'\n", "A=1\nTOKEN='it is new'\n"))
        self.assertNotIn("it is new", str(answer))
        self.assertNotIn("synced", self.renew(None, name="site-2", note="only a note"))
        self.assertNotIn("synced", self.renew("tok_3", name="site-2", sync=False))
        self.assertEqual(self.file.read_text(), "SITE_TOKEN='it is new'\n")

    def test_files_that_do_not_follow_never_stop_the_vault(self):
        self.act(value="tok_1")
        self.file.write_text("SITE_TOKEN=by_hand\n")
        self.assertTrue(self.renew("tok_2")["synced"][0]["exists"])
        self.assertEqual(self.file.read_text(), "SITE_TOKEN=by_hand\n")
        self.act("env", env={"file": str(self.file), "key": "SITE_TOKEN", "replace": True})
        self.assertEqual(self.file.read_text(), "SITE_TOKEN=tok_2\n")
        self.assertIn("error", self.renew("two\nlines")["synced"][0])
        self.assertEqual(vault.action(self.data, {"action": "get", "name": "site"})["value"], "two\nlines")
        away = vault.action(self.data, {"action": "set", "name": "site", "value": "tok_4"}, env_roots=[])   # no longer a registered folder
        self.assertIn("error", away["synced"][0])
        self.assertEqual(self.file.read_text(), "SITE_TOKEN=tok_2\n")
        self.file.write_text("A=1\n")
        self.assertTrue(self.renew("tok_5")["synced"][0]["gone"])   # the line is not put back, and the place is forgotten
        self.assertEqual((self.file.read_text(), vault.listing(self.data)[0]["envs"]), ("A=1\n", []))

    def test_places_that_are_refused(self):
        (self.app / "link").symlink_to(self.root)
        (self.app / ".env.linked").symlink_to(self.root / "elsewhere")
        for file in (self.root / ".env", self.app / "link/.env", self.app / "../.env", self.app / ".env.example", self.app / "run.sh",
                     self.app / ".env.linked", self.app / "none/.env", Path(".env")):
            with self.subTest(file=file), self.assertRaises(ValueError):
                self.act(value="tok", env={"file": str(file), "key": "A"})
        for key in ("", "A B", "A=1\nB", "1A"):
            with self.subTest(key=key), self.assertRaises(ValueError):
                self.act(value="tok", env={"file": str(self.file), "key": key})
        for value in ("a\nb", "it's $x"):
            with self.subTest(value=value), self.assertRaises(ValueError):
                self.act(value=value)
        self.file.write_text('SITE_TOKEN="one\ntwo"\n')
        with self.assertRaises(ValueError):
            self.act(value="tok", env={"file": str(self.file), "key": "SITE_TOKEN", "replace": True})
        self.assertEqual(vault.listing(self.data), [])

    def test_git_must_leave_the_file_out(self):
        subprocess.run(["git", "init", "-q", str(self.app)], check=True)
        with self.assertRaisesRegex(ValueError, "gitignore"):
            self.act(value="tok")
        (self.app / ".gitignore").write_text(".env*\n")
        self.act(value="tok")
        subprocess.run(["git", "-C", str(self.app), "add", "-f", ".env.local"], check=True)
        with self.assertRaisesRegex(ValueError, "gitignore"):
            self.act(value="tok")

    def test_the_lock_and_the_day(self):
        self.act(value="tok", expires="2027-01-31")
        self.act(value="tok", env={"file": str(self.file), "key": "SITE_TOKEN"})   # a caller that does not know the day keeps it
        self.assertEqual(vault.listing(self.data)[0]["expires"], "2027-01-31")
        self.act(value="tok", expires="")
        self.assertEqual(vault.listing(self.data)[0]["expires"], "")
        with self.assertRaises(ValueError):
            self.act(value="tok", expires="next week")
        vault.action(self.data, {"action": "lock-set", "password": "abcd"})
        vault.action(self.data, {"action": "lock"})
        with self.assertRaises(vault.Locked):
            self.act("env")


if __name__ == "__main__":
    unittest.main()
