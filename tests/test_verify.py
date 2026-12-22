import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import verify  # noqa: E402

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

    def test_tests_are_found_by_every_form_of_their_name(self):
        for word in ("autoreload", "test_autoreload", "tests.test_autoreload", "tests/test_autoreload.py"):
            self.assertIn("test_autoreload.py", self.names(word)[1], word)
        self.assertGreater(len(self.names("chat-l*")[1]), 0)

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
