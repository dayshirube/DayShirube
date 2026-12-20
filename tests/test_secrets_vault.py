"""秘密の保管庫: パスワードの鍵（tools/secrets_vault.py）と、ファイルの暗号化（tools/vault_crypt.py）。キーチェーンは偽物に差し替える。"""
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import yaml

CORE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(CORE / "tools"))
import secrets_vault as v  # noqa: E402
import vault_crypt as vc  # noqa: E402


class VaultTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.d = Path(self.tmp.name) / "data"
        self.d.mkdir()
        self.f = self.d / v.FILE_NAME
        self.kc = {}
        self.orig = (vc.keychain_get, vc.keychain_set, vc.enabled)
        vc.keychain_get, vc.keychain_set, vc.enabled = self.kc.get, self.kc.__setitem__, lambda: True
        use_dpapi = patch.object(vc, "uses_dpapi", return_value=False)
        use_dpapi.start()
        self.addCleanup(use_dpapi.stop)
        v._OPEN["until"] = 0.0
        v._FAILS.update(n=0, at=0.0)

    def tearDown(self):
        vc.keychain_get, vc.keychain_set, vc.enabled = self.orig
        self.tmp.cleanup()

    def test_encrypts_and_migrates_plain_file(self):
        self.f.write_text(yaml.safe_dump({"secrets": {"old": {"value": "plain-value-xyz"}}}))
        self.assertEqual(v.load(self.d)["old"]["value"], "plain-value-xyz")
        v.action(self.d, {"action": "set", "name": "gh", "value": "ghp_secret_value"})
        text = self.f.read_text()
        self.assertNotIn("plain-value-xyz", text)
        self.assertNotIn("ghp_secret_value", text)
        self.assertEqual(len(self.kc), 1)   # 鍵は1つを使い回す
        self.assertEqual(v.load(self.d)["gh"]["value"], "ghp_secret_value")

    def test_tampered_or_missing_key_is_not_overwritten(self):
        v.action(self.d, {"action": "set", "name": "a", "value": "value-1"})
        y = yaml.safe_load(self.f.read_text())
        y["enc"]["data"] = ("B" if y["enc"]["data"][0] == "A" else "A") + y["enc"]["data"][1:]
        self.f.write_text(yaml.safe_dump(y))
        with self.assertRaises(vc.Unavailable):
            v.load(self.d)
        self.kc.clear()
        before = self.f.read_text()
        with self.assertRaises(vc.Unavailable):
            v.action(self.d, {"action": "set", "name": "b", "value": "value-2"})
        self.assertEqual(self.f.read_text(), before)

    def test_plain_when_disabled(self):
        vc.enabled = lambda: False
        v.action(self.d, {"action": "set", "name": "a", "value": "value-1"})
        self.assertIn("value-1", self.f.read_text())

    def test_existing_encryption_is_preserved_when_disabled(self):
        v.action(self.d, {"action": "set", "name": "a", "value": "value-1"})
        vc.enabled = lambda: False
        v.action(self.d, {"action": "set", "name": "b", "value": "value-2"})
        self.assertIn("enc:", self.f.read_text())
        self.assertEqual(sorted(v.load(self.d)), ["a", "b"])

    def test_japanese_names_and_legacy_references(self):
        memos = self.d / "memos"
        memos.mkdir()
        memo = memos / "note.md"
        for name, value in [("review", "dummy-value"), ("review-dev", "other-value")]:
            v.action(self.d, {"action": "set", "name": name, "value": value})
        memo.write_text("🔒reviewを使う。次は🔒review-dev。", encoding="utf-8")
        japanese = "審査用パスワード"
        renamed = v.action(self.d, {"action": "set", "name": japanese, "rename": "review"}, memos)
        self.assertEqual(renamed["renamed_in"], ["note"])
        self.assertEqual(memo.read_text(encoding="utf-8"), "🔒『審査用パスワード』を使う。次は🔒review-dev。")
        self.assertEqual(v.refs(memo.read_text(encoding="utf-8")), [japanese, "review-dev"])
        self.assertEqual(v.action(self.d, {"action": "get", "name": japanese})["value"], "dummy-value")
        self.assertEqual({row["name"]: row["memos"] for row in v.listing(self.d, memos)}[japanese], ["note"])
        self.assertEqual(v.mask_text(self.d, "password: dummy-value")[0], "password: 🔒『審査用パスワード』")
        v.action(self.d, {"action": "set", "name": "review", "rename": japanese}, memos)
        self.assertEqual(memo.read_text(encoding="utf-8"), "🔒reviewを使う。次は🔒review-dev。")

    def test_password_lock(self):
        v.action(self.d, {"action": "set", "name": "a", "value": "value-1"})
        v.action(self.d, {"action": "lock-set", "password": "abcd", "minutes": 5})
        self.assertEqual(v.action(self.d, {"action": "get", "name": "a"})["value"], "value-1")   # 付けた直後は開いている
        v.action(self.d, {"action": "lock"})
        for req in ({"action": "get", "name": "a"}, {"action": "delete", "name": "a"}, {"action": "set", "name": "a", "value": "x"}):
            with self.assertRaises(v.Locked):
                v.action(self.d, req)
        v.action(self.d, {"action": "set", "name": "new", "value": "value-2"})   # 新しい秘密は入れられる
        with self.assertRaises(ValueError):
            v.action(self.d, {"action": "unlock", "password": "wrong"})
        v.action(self.d, {"action": "unlock", "password": "abcd"})
        self.assertEqual(v.action(self.d, {"action": "get", "name": "a"})["value"], "value-1")
        self.assertIn("lock:", self.f.read_text())
        v.action(self.d, {"action": "lock-off", "current": "abcd"})
        self.assertFalse(v.lock_state(self.d)["on"])
        self.assertEqual(sorted(v.load(self.d)), ["a", "new"])

    def test_ledger_fields_survive_memo_edits(self):
        made = v.action(self.d, {"action": "set", "title": "My Bank (joint)", "value": "pw-1", "user": "taro@example.com",
                                 "url": "bank.example.com/login", "category": "private"})
        self.assertEqual(made["name"], "My-Bank-joint")
        self.assertNotIn("taro@example.com", self.f.read_text())
        with patch.object(v, "_now", return_value="2030-01-01T09:00"):
            v.action(self.d, {"action": "set", "name": "My-Bank-joint", "note": "from memo"})
        row = v.listing(self.d)[0]
        self.assertEqual((row["title"], row["user"], row["url"], row["category"], row["note"]),
                         ("My Bank (joint)", "taro@example.com", "https://bank.example.com/login", "private", "from memo"))
        self.assertEqual(row["updated"], "2030-01-01T09:00")
        self.assertNotEqual(row["changed"], "2030-01-01T09:00")
        self.assertNotIn("pw-1", str(row))
        with patch.object(v, "_now", return_value="2030-01-02T09:00"):
            v.action(self.d, {"action": "set", "name": "My-Bank-joint", "value": "pw-2", "url": ""})
        row = v.listing(self.d)[0]
        self.assertEqual((row["changed"], row["url"]), ("2030-01-02T09:00", ""))
        self.assertEqual(v.action(self.d, {"action": "set", "title": "My Bank (joint)", "value": "x"})["name"], "My-Bank-joint-2")
        self.assertEqual(v.action(self.d, {"action": "set", "title": "!!", "value": "x"})["name"], "password")

    def test_ledger_rejects_unsafe_url(self):
        for url in ("javascript://x", "file:///etc/hosts", "https://", "a b"):
            with self.assertRaises(ValueError):
                v.action(self.d, {"action": "set", "title": "a", "value": "x", "url": url})
        self.assertEqual(v.load(self.d), {})

    def test_backup_round_trip_on_another_machine(self):
        v.action(self.d, {"action": "set", "title": "銀行", "value": "pw-bank", "user": "taro"})
        v.action(self.d, {"action": "set", "name": "wifi", "value": "pw-wifi"})
        v.action(self.d, {"action": "set", "name": "slack-bot", "value": "internal"})
        out = v.action(self.d, {"action": "export", "password": "long-password"})
        self.assertEqual(out["count"], 2)
        for hidden in ("pw-bank", "taro", "銀行", "wifi", "long-password"):
            self.assertNotIn(hidden, out["data"])
        other = Path(self.tmp.name) / "other" / "data"
        other.mkdir(parents=True)
        self.kc.clear()   # the old Keychain is gone
        v.action(other, {"action": "set", "name": "wifi", "value": "newer"})
        req = {"data": out["data"], "password": "long-password"}
        self.assertEqual(v.action(other, {"action": "import-check", **req}), {"new": 1, "same": 0, "differ": ["wifi"]})
        self.assertEqual(len(v.load(other)), 1)
        v.action(other, {"action": "import", **req})
        self.assertEqual((v.load(other)["銀行"]["value"], v.load(other)["wifi"]["value"]), ("pw-bank", "newer"))
        done = v.action(other, {"action": "import", "replace": True, **req})
        self.assertEqual((done["added"], done["replaced"], v.load(other)["wifi"]["value"]), (0, 1, "pw-wifi"))

    def test_backup_refuses_bad_input(self):
        import json
        with self.assertRaises(ValueError):
            v.action(self.d, {"action": "export", "password": "long-password"})
        v.action(self.d, {"action": "set", "name": "a", "value": "x"})
        with self.assertRaises(ValueError):
            v.action(self.d, {"action": "export", "password": "short"})
        text = v.action(self.d, {"action": "export", "password": "long-password"})["data"]
        tampered = json.dumps({**json.loads(text), "count": 9})
        for data, pw in ((text, "wrong-password"), (tampered, "long-password"), ("{}", "long-password"), ("x", "long-password")):
            with self.assertRaises(ValueError):
                v.action(self.d, {"action": "import-check", "data": data, "password": pw})
        v.action(self.d, {"action": "lock-set", "password": "pass1234"})
        v._OPEN["until"] = 0.0
        for act in ("export", "import-check", "import"):
            with self.assertRaises(v.Locked):
                v.action(self.d, {"action": act, "data": text, "password": "long-password"})


class WindowsVaultTest(unittest.TestCase):
    def test_dpapi_failure_does_not_replace_plain_or_encrypted_vault(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(vc, "uses_dpapi", return_value=True), \
             patch.dict("os.environ", {"BRIDGE_VAULT_PLAIN": "0"}):
            data = Path(tmp) / "data"
            data.mkdir()
            f = data / v.FILE_NAME
            plain = yaml.safe_dump({"secrets": {"old": {"value": "dummy-data"}}})
            f.write_text(plain, encoding="utf-8")
            with patch.object(vc, "_dpapi", side_effect=vc.Unavailable("テスト")):
                self.assertEqual(v.load(data)["old"]["value"], "dummy-data")
                with self.assertRaises(vc.Unavailable):
                    v.action(data, {"action": "set", "name": "new", "value": "dummy-new"})
                self.assertEqual(f.read_text(encoding="utf-8"), plain)

            def dpapi(method, data):
                return data[::-1]  # テストでは Windows の呼び出しだけを差し替える

            with patch.object(vc, "_dpapi", side_effect=dpapi):
                self.assertEqual(v.load(data)["old"]["value"], "dummy-data")
            encrypted = f.read_text(encoding="utf-8")
            self.assertEqual(yaml.safe_load(encrypted)["enc"]["v"], vc.DPAPI_VERSION)
            self.assertNotIn("dummy-data", encrypted)
            with patch.object(vc, "_dpapi", side_effect=vc.Unavailable("テスト")):
                with self.assertRaises(vc.Unavailable):
                    v.action(data, {"action": "set", "name": "new", "value": "dummy-new"})
                self.assertEqual(f.read_text(encoding="utf-8"), encrypted)


if __name__ == "__main__":
    unittest.main()
