"""接続一覧の互換性、Antigravity の認証分離とチャットへの引き継ぎを検証する。"""
from contextlib import ExitStack
from io import StringIO
import json
from pathlib import Path
import sys
import tempfile
import time
import unittest
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import agent_accounts
import agy_stats
import antigravity_accounts
import tasks


class AgentAccountsTest(unittest.TestCase):
    def setUp(self):
        temp = self.enterContext(tempfile.TemporaryDirectory())
        self.root = Path(temp)
        self.gen = self.root / ".bridge"
        self.enterContext(patch.object(Path, "home", return_value=self.root))
        self.enterContext(patch.object(tasks, "GEN", self.gen))
        self.store = antigravity_accounts.STORE

    def test_old_connection_format_and_crud(self):
        for kind, store in agent_accounts.stores().items():
            with self.subTest(kind=kind):
                fields = {"project": "example-project"} if kind == "antigravity" else {}
                row = store.add(self.gen, "Work", **fields)
                self.assertEqual(store.find(self.gen, row["id"]).home.stat().st_mode & 0o777, 0o700)
                self.assertEqual(store.list_accounts(self.gen), [row])
                with self.assertRaises(ValueError):
                    store.add(self.gen, "work", **fields)
                store.rename(self.gen, row["id"], "Personal")
                account = store.find(self.gen, row["id"])
                self.assertEqual(account.name, "Personal")
                store.remove(self.gen, row["id"])
                self.assertFalse(account.home.exists())
                self.assertEqual(store.accounts(self.gen), [])

    def test_selected_connection_uses_its_own_adc(self):
        work = self.store.add(self.gen, "work", project="workspace-cloud")
        personal = self.store.add(self.gen, "other", project="separate-cloud")
        account = tasks.chat_agent_adapter(work["id"])
        other = tasks.chat_agent_adapter(personal["id"])
        self.assertEqual(tasks.chat_provider(account.id), "antigravity")
        self.assertIn(f"CLOUDSDK_CONFIG={account.home}", account.login_command())
        self.assertIn("--project workspace-cloud", account.login_command())
        self.assertFalse(account.logged_in_hint())
        self.assertFalse(other.logged_in_hint())
        account.credentials.touch()
        env = {"GOOGLE_APPLICATION_CREDENTIALS": "/default/credentials.json", "GEMINI_API_KEY": "placeholder"}
        chosen = account.process_env(env)
        self.assertEqual(chosen["GOOGLE_APPLICATION_CREDENTIALS"], str(account.credentials))
        self.assertEqual(chosen["GOOGLE_CLOUD_QUOTA_PROJECT"], "workspace-cloud")
        self.assertEqual(chosen["AGY_ADC_AUTH"], "true")
        self.assertNotIn("GEMINI_API_KEY", chosen)
        self.assertNotEqual(other.process_env(env)["GOOGLE_APPLICATION_CREDENTIALS"], chosen["GOOGLE_APPLICATION_CREDENTIALS"])
        self.assertEqual(env["GOOGLE_APPLICATION_CREDENTIALS"], "/default/credentials.json")
        with patch.object(agy_stats, "status", return_value={"login": "ログイン済み"}) as status:
            self.assertEqual(tasks.agent_setup(account.id)["account_provider"], "antigravity")
            self.assertEqual(status.call_args.kwargs["env"]["GOOGLE_APPLICATION_CREDENTIALS"], str(account.credentials))
        self.assertTrue(account.logged_in_hint())
        self.assertFalse(other.logged_in_hint())

    def test_invalid_cloud_project_creates_no_connection(self):
        with self.assertRaises(ValueError):
            self.store.add(self.gen, "work", project="a project")
        self.assertEqual(self.store.accounts(self.gen), [])

    def test_chat_start_and_resume_keep_the_selected_connection(self):
        row = self.store.add(self.gen, "work", project="workspace-cloud")
        account = self.store.find(self.gen, row["id"])
        native = "30000000-3000-4000-8000-000000000003"
        data = self.root / "data"
        data.mkdir()
        (data / "profile.yaml").write_text("{}\n", encoding="utf-8")
        events = [
            {"event": "init", "conversation_id": native},
            {"event": "result", "result": {"status": "SUCCESS"}},
        ]
        launches = []

        def popen(argv, **options):
            launches.append((argv, options["env"]))
            return Mock(stdout=StringIO("".join(json.dumps(event) + "\n" for event in events)),
                        stderr=StringIO(""), returncode=0, poll=Mock(return_value=0))

        def send_and_wait(**kwargs):
            job = tasks.chat_start("test", kwargs.pop("session", None), None, "safe", **kwargs)
            end = time.monotonic() + 4
            while time.monotonic() < end:
                reply = tasks.chat_poll(job, 0)
                if reply["done"]:
                    self.assertTrue(next(event for event in reply["events"] if event["k"] == "done")["ok"])
                    return
                time.sleep(.01)
            self.fail("チャットが終わりませんでした")

        with ExitStack() as stack:
            for key, value in {
                "ROOT": self.root, "DATA": data, "CHAT_SESSIONS": data / "sessions.json",
                "CHAT_LOGS": data / "logs", "CHAT_JOBS": {}, "HARNESS_PENDING": {},
                "_chat_cwd": lambda *_: self.root, "load_ui": lambda: {"language": "ja"},
            }.items():
                stack.enter_context(patch.object(tasks, key, value))
            stack.enter_context(patch.object(antigravity_accounts.ManagedAntigravity, "bin", return_value="agy"))
            stack.enter_context(patch.object(antigravity_accounts.ManagedAntigravity, "watch_edits", False))
            stack.enter_context(patch("harness.ChatGuard", return_value=None))
            stack.enter_context(patch.object(tasks, "pack_hooks", return_value=[]))
            stack.enter_context(patch.object(tasks, "_chat_save_after"))
            stack.enter_context(patch("subprocess.Popen", side_effect=popen))

            with self.assertRaisesRegex(ValueError, "ログイン"):
                tasks.chat_start("test", None, None, "safe", agent=account.id)
            account.credentials.touch()
            send_and_wait(agent=account.id)
            send_and_wait(session=native)

        self.assertEqual(len(launches), 2)
        for argv, env in launches:
            self.assertEqual(argv[0], "agy")
            self.assertEqual(json.loads(argv[argv.index("--settings") + 1])["gcp"]["project"], "workspace-cloud")
            self.assertEqual(env["GOOGLE_APPLICATION_CREDENTIALS"], str(account.credentials))
        self.assertIn("--conversation", launches[-1][0])
        self.assertIn(native, launches[-1][0])
