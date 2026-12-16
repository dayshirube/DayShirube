"""Keychain lookup with an isolated demo HOME. Never call the real Keychain."""
import os
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import vault_crypt as vc


@unittest.skipUnless(os.name == "posix", "POSIX user database")
class DemoKeychainTest(unittest.TestCase):
    def test_only_security_uses_login_home_for_both_read_and_write(self):
        env = {"HOME": "/demo/home", "CODEX_HOME": "/demo/home/.codex",
               "BRIDGE_VAULT_USE_LOGIN_HOME": "1"}
        with patch.dict(os.environ, env, clear=True), patch.object(sys, "platform", "darwin"), \
                patch("pwd.getpwuid") as user, patch.object(vc.subprocess, "run") as run:
            user.return_value.pw_dir = "/login"
            run.return_value.returncode = 0
            run.return_value.stdout = "ab" * 32
            vc.keychain_set("example", bytes.fromhex("ab" * 32))
            self.assertEqual(run.call_count, 2)
            for call in run.call_args_list:
                self.assertEqual(call.args[0][0], "/usr/bin/security")
                self.assertEqual(call.kwargs["env"]["HOME"], "/login")
            self.assertEqual(dict(os.environ), env)

    def test_default_keeps_inherited_home(self):
        with patch.dict(os.environ, {"HOME": "/demo/home"}, clear=True), \
                patch.object(vc, "_security", return_value="/usr/bin/security"), \
                patch.object(vc.subprocess, "run") as run:
            run.return_value.returncode = 44
            self.assertIsNone(vc.keychain_get("example"))
            self.assertIsNone(run.call_args.kwargs.get("env"))

    def test_no_keychain_on_other_platforms(self):
        with patch.dict(os.environ, {"BRIDGE_VAULT_USE_LOGIN_HOME": "1"}), \
                patch.object(sys, "platform", "linux"), patch.object(vc.subprocess, "run") as run:
            self.assertIsNone(vc.keychain_get("example"))
            run.assert_not_called()
