import os
import site
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))
import verify  # noqa: E402
import verify_outside  # noqa: E402

TESTS = Path(__file__).resolve().parent


class VerifyTest(unittest.TestCase):
    def names(self, *words):
        files, tests, notes, unknown = verify.resolve(list(words))
        return [f.name for f in files], [t.name for t in tests], notes, unknown

    def test_a_changed_module_brings_its_tests(self):
        files, tests, _, unknown = self.names("tools/autoreload.py")
        self.assertEqual((files, unknown), (["autoreload.py"], []))
        self.assertEqual(tests[0], "test_autoreload.py")

    def test_a_changed_test_is_run_itself(self):
        self.assertEqual(self.names("tests/chat-list.browser.cjs")[1], ["chat-list.browser.cjs"])

    def test_the_scripts_that_retake_the_guide_photos_are_never_run(self):
        for word in ("tests/guide-shots.browser.cjs", "guide-shots-more"):
            _, tests, notes, unknown = verify.resolve([word])
            self.assertEqual((tests, unknown), ([], []))
            self.assertTrue(any("retake the photos" in n for n in notes))

    def test_tests_are_found_by_every_form_of_their_name(self):
        for word in ("autoreload", "test_autoreload", "tests.test_autoreload", "tests/test_autoreload.py"):
            self.assertIn("test_autoreload.py", self.names(word)[1], word)
        self.assertGreater(len(self.names("chat-l*")[1]), 0)

    def test_node_tests_are_found_by_name_by_kind_and_by_the_file_they_load(self):
        for word in ("chat-handoff", "chat-handoff.test.cjs", "tests/chat-handoff.test.cjs"):
            self.assertEqual(self.names(word)[1], ["chat-handoff.test.cjs"], word)
        self.assertEqual(self.names("*.test.cjs")[1], sorted(p.name for p in TESTS.glob("*.test.cjs")))
        self.assertIn("chat-handoff.test.cjs", self.names("app/js/features/chat.js")[1])
        self.assertIn("code-viewer.test.cjs", self.names("app/js/features/code-viewer.js")[1])

    def test_unknown_words_and_files_elsewhere_are_reported(self):
        self.assertEqual(self.names("no-such-thing")[3], ["no-such-thing"])
        with tempfile.NamedTemporaryFile(suffix=".py") as other:
            self.assertEqual(self.names(other.name)[3], [other.name])

    def test_a_file_name_inside_another_name_does_not_count(self):
        tests = self.names("packs/slide-deck/history.js")[1]
        self.assertNotIn("memo-history.browser.cjs", tests)
        self.assertIn("test_slide_deck.py", tests)

    def test_related_tests_left_out_are_named(self):
        run, left = verify.related("tools/tasks.py")
        self.assertEqual(len(run), verify.RELATED_MAX)
        self.assertTrue(any("more related tests were not run" in n for n in self.names("tools/tasks.py")[2]) and left)

    def test_the_third_argument_follows_the_test(self):
        def third(name):
            return verify.browser_job(TESTS / f"{name}.browser.cjs", "core", "-")[0][4:]
        self.assertEqual(third("chat-list"), ["http://127.0.0.1:8976"])
        self.assertEqual(third("ai-sessions"), ["http://127.0.0.1:8976"])   # an origin without a default
        self.assertEqual(third("memo-history"), ["http://127.0.0.1:8976"])  # the test names another port
        self.assertEqual(third("mobile-memo-refs"), [])                     # makes its own workspace
        self.assertEqual(third("cloud-costs"), [])                          # a folder for screenshots

    def test_the_server_options_come_from_the_top_of_the_test(self):
        def server(name):
            return verify.browser_job(TESTS / f"{name}.browser.cjs", "core", "-")[1]["DAYSHIRUBE_PIPE_SERVER"].split()[1:]
        self.assertEqual(server("chat-list"), ["--chat-agents"])
        self.assertEqual(server("ai-history"), ["--ai-history", "--chat-agents"])
        self.assertIn("--browser-pack", server("browser-weather"))
        self.assertIn("--bookkeeping-entry", server("chat-act-show"))

    def test_what_a_test_declares_at_its_top_is_followed(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder, "x.browser.cjs")
            path.write_text("// Setup: pack on skin-aurora --yes\n// Setup: pack on learning --yes\n// Needs: a visible window\n"
                            "// Server: tests/docs-embed-server.py\nconst origin = process.argv[4];\n", encoding="utf-8")
            self.assertEqual(verify.declared(path, "Setup"), ["pack on skin-aurora --yes", "pack on learning --yes"])
            self.assertEqual(verify.declared(path, "Needs"), ["a visible window"])
            self.assertEqual(verify.browser_job(path, "core", "-")[1]["DAYSHIRUBE_PIPE_SERVER"], "tests/docs-embed-server.py")
            path.write_text("// Args: {workspace}/data/x - --builtin\n", encoding="utf-8")
            with mock.patch.dict(os.environ, {"BRIDGE_HOME": "/home/me/work"}):
                self.assertEqual(verify.browser_job(path, "core", "-")[0][4:], ["/home/me/work/data/x", "-", "--builtin"])

    def test_no_test_gets_your_own_workspace_or_the_tokens_of_the_chat(self):
        with tempfile.TemporaryDirectory() as folder, mock.patch.dict(os.environ, {
                "BRIDGE_HOME": "/home/me/work", "DAYSHIRUBE_APPROVE_TOKEN": "secret", "DAYSHIRUBE_TEST_PIPE": "1"}):
            env = verify.child_env(Path(folder))
            self.assertEqual((env["BRIDGE_HOME"], env["DAYSHIRUBE_TEST_PIPE"]), (folder, "1"))
            self.assertNotIn("DAYSHIRUBE_APPROVE_TOKEN", env)
            home = verify.make_home(Path(folder, "home"), ["pack on skin-aurora --yes"])
            self.assertIn("skin-aurora", (home / "data/packs.yaml").read_text(encoding="utf-8"))
            with self.assertRaises(RuntimeError):
                verify.make_home(Path(folder, "other"), ["no-such-command"])

    def test_the_pack_server_refuses_your_own_workspace(self):
        with tempfile.TemporaryDirectory() as folder:
            home = verify.make_home(Path(folder, "mine"))
            Path(folder, ".config/bridge").mkdir(parents=True)
            Path(folder, ".config/bridge/home").write_text(str(home), encoding="utf-8")
            done = subprocess.run([sys.executable, "-B", verify.PACKS, "serve", "8770"], cwd=verify.APP, capture_output=True, text=True, timeout=30,
                                  env={**verify.child_env(home), "HOME": folder, "PYTHONUSERBASE": site.getuserbase()})
            self.assertNotEqual(done.returncode, 0)
            self.assertIn("workspace", done.stderr + done.stdout)

    def test_outside_a_sandbox_a_test_gets_a_home_of_its_own_and_none_of_the_secrets(self):
        with tempfile.TemporaryDirectory() as folder, mock.patch.object(verify_outside, "free_port", lambda: 5), mock.patch.dict(os.environ, {
                "BRIDGE_HOME": "/home/me/work", "DAYSHIRUBE_APPROVE_TOKEN": "secret", "ANTHROPIC_API_KEY": "secret"}):
            root = Path(folder)
            env = verify_outside.outside_env(root, root / "ws")
            self.assertEqual((env["HOME"], env["BRIDGE_HOME"], env["DAYSHIRUBE_TEST_PIPE"]), (str(root / "home"), str(root / "ws"), "0"))
            self.assertIn("PATH", env)
            self.assertNotIn("secret", env.values())

    def test_outside_a_sandbox_the_server_listens_on_the_port_of_this_run(self):
        self.assertEqual(verify_outside.server_command(f"{verify.PACKS} serve 8770", 5)[2:], [verify.PACKS, "serve", "5"])
        self.assertEqual(verify_outside.server_command(f"{verify.VIEWER} --chat-agents", 5)[2:], [verify.VIEWER, "--chat-agents"])

    def test_a_tool_replaces_the_browser_or_is_reported_as_missing(self):
        path, cmd = TESTS / "chrome-passwords.browser.cjs", ["node", "x", "core", "shell"]
        with mock.patch.object(verify_outside, "find_tool", lambda needs: "/chrome"):
            self.assertEqual(verify.tool_job(path, cmd, {})[0], ["node", "x", "core", "/chrome"])
        with mock.patch.object(verify_outside, "find_tool", lambda needs: None):
            self.assertIsNone(verify.tool_job(path, cmd, {}))

    @unittest.skipIf(os.name == "nt" or not verify_outside.ports_work(), "needs a real port")
    def test_what_a_test_leaves_running_outside_is_stopped(self):
        with tempfile.TemporaryDirectory() as folder:
            log, keeper = Path(folder, "x.log"), "import subprocess, sys, tempfile; print(subprocess.Popen([sys.executable, '-c', 'import time; time.sleep(60)', tempfile.gettempdir()], start_new_session=True).pid)"
            code, _ = verify_outside.run([sys.executable, "-c", keeper], {}, 20, log, lambda home: home.mkdir())
            self.assertEqual(code, 0)
            pid = int(log.read_text(encoding="utf-8"))
            for _ in range(50):
                try:
                    os.kill(pid, 0)
                except ProcessLookupError:
                    break
                time.sleep(.1)
            else:
                self.fail("the process outlived its test")

    def shown(self, text, code=1):
        with tempfile.TemporaryDirectory() as folder:
            log = Path(folder, "x.log")
            log.write_text(text, encoding="utf-8")
            return verify.failure(log, code, 9)

    def test_a_slow_server_is_a_failure_not_a_limit(self):
        self.assertIsNone(verify.OUTSIDE.search("The test server did not start (No answer in 3s: GET /data.js (a stream cannot pass the pipe))."))
        self.assertTrue(verify.OUTSIDE.search("download.saveAs: canceled"))

    def test_only_the_reason_of_a_failure_is_shown(self):
        rows = self.shown("noise\n" * 500 + "AssertionError: the menu is open\n    at Object.<anonymous> (/x/tests/a.browser.cjs:12:3)\n    at node:internal/main:1\n")
        self.assertEqual(rows[0], "AssertionError: the menu is open")
        self.assertIn("/x/tests/a.browser.cjs:12:3", rows[-1])
        self.assertLessEqual(len(rows), verify.SHOWN)
        self.assertIn("timed out", self.shown("waiting\n", -1)[0])

    def test_a_failing_unit_test_shows_its_last_lines(self):
        body = "FAIL: test_a (x.T)\n" + "-" * 70 + "\n" + "row\n" * 40 + "AssertionError: 1 != 2\n\n" + "-" * 70 + "\nRan 3 tests\n"
        rows = self.shown(body)
        self.assertEqual((rows[0], rows[-1]), ("FAIL: test_a (x.T)", "AssertionError: 1 != 2"))

    def test_the_exit_code_says_whether_everything_ran(self):
        def code(*words):
            return subprocess.run([sys.executable, str(TESTS / "verify.py"), *words], capture_output=True, text=True).returncode
        self.assertEqual(code("tests/sandbox_skip.py"), 0)
        self.assertEqual(code("no-such-thing"), 2)
        self.assertEqual(code("tests/sandbox_skip.py", "no-such-thing"), 2)


if __name__ == "__main__":
    unittest.main()
