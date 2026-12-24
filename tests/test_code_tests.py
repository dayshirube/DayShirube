"""DayShirube AI runs the tests of a work folder: which ones, how, and what is said about them (code_tests.py, ai_tests.py)."""
import json
import os
import shutil
import socket
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))

import ai_tests  # noqa: E402
import bridge_ai_agent as agent  # noqa: E402
import chat_approve  # noqa: E402
import code_sandbox  # noqa: E402
import code_tests  # noqa: E402
from test_code_syntax import say, tool  # noqa: E402

GOOD = "import unittest\nfrom calc import add\nclass T(unittest.TestCase):\n    def test_add(self):\n        self.assertEqual(add(1, 2), 3)\n"


class Folder(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name).resolve()
        self.ws, self.app = root / "ws", root / "app"
        self.ws.mkdir()
        self.app.mkdir()

    def put(self, name, text):
        f = self.app / name
        f.parent.mkdir(parents=True, exist_ok=True)
        f.write_text(text, encoding="utf-8")
        return f

    def unrestricted(self):
        """macOS cannot nest sandboxes, so the tests of this file run the commands themselves. RealSandbox checks the restrictions."""
        for p in (mock.patch.object(code_sandbox, "available", return_value=True),
                  mock.patch.object(code_sandbox.Run, "command", lambda self, argv, writable, readable: argv)):
            p.start()
            self.addCleanup(p.stop)


class ChooseTest(Folder):
    def test_related_tests_in_order(self):
        calc = self.put("src/calc.py", "")
        edited = self.put("tests/test_new.py", "")
        named = self.put("tests/test_calc.py", "")
        mentions = self.put("tests/test_all.py", "import calc")
        self.put("tests/test_other.py", "calculator")
        self.put("node_modules/x/calc.test.js", "calc")
        self.assertEqual(code_tests.related(self.app, [calc, edited]), [edited, named, mentions])

    def test_runner_comes_from_the_file(self):
        cases = {"tests/test_a.py": ("import unittest", "unittest"), "tests/test_b.py": ("def test_b(): pass", "pytest"),
                 "web/a.test.mjs": ("import t from 'node:test'", "node")}
        for name, (text, kind) in cases.items():
            if kind == "node" and not shutil.which("node"):
                continue
            with self.subTest(name):
                self.assertEqual(code_tests.command(self.app, self.put(name, text))[0], kind)
        self.assertIsNone(code_tests.command(self.app, self.put("web/b.test.js", "describe('x')")))

    def test_packages_installed_for_the_person_are_found(self):
        with mock.patch.object(code_tests, "_user_base", return_value="/base"):
            self.assertEqual(code_tests.command(self.app, self.put("test_a.py", "import unittest"))[3]["PYTHONUSERBASE"], "/base")

    def test_folders(self):
        inside = self.ws / "data"
        inside.mkdir()
        for folder, ok in ((self.app, True), (self.ws, False), (inside, False), (self.ws.parent, False), (Path.home(), False)):
            with self.subTest(str(folder)):
                self.assertEqual(code_tests.suitable(self.ws, folder), ok)


class ParseTest(unittest.TestCase):
    def check(self, kind, code, out, state, passed=0, skipped=0, failed=()):
        r = code_tests.parse(kind, code, out)
        self.assertEqual((r["state"], r["passed"], r["skipped"], r["failed"]), (state, passed, skipped, list(failed)))

    def test_unittest(self):
        block = "=" * 70 + "\nFAIL: test_a (m.T)\n" + "-" * 70 + "\nAssertionError\n"
        blocked = "=" * 70 + "\nERROR: test_n (m.T)\n" + "-" * 70 + "\nPermissionError: [Errno 1] Operation not permitted\n"
        self.check("unittest", 0, "Ran 3 tests in 0.1s\n\nOK (skipped=1)", "pass", 2, 1)
        self.check("unittest", 1, block + "Ran 3 tests in 0.1s\n\nFAILED (failures=1)", "fail", 2, 0, ["test_a (m.T)"])
        self.check("unittest", 1, blocked + "Ran 3 tests in 0.1s\n\nFAILED (errors=1)", "blocked", 2)
        self.check("unittest", 1, block + blocked + "Ran 3 tests in 0.1s\n\nFAILED (failures=1, errors=1)", "fail", 1, 0, ["test_a (m.T)"])
        self.check("unittest", 5, "Ran 0 tests in 0.0s\n\nNO TESTS RAN", "none")

    def test_others(self):
        self.check("pytest", 1, "FAILED t.py::test_a - assert 1 == 2\n1 failed, 4 passed, 2 skipped in 0.03s", "fail", 4, 2, ["t.py::test_a"])
        self.check("pytest", 1, "/usr/bin/python3: No module named pytest", "blocked")
        self.check("node", 1, "not ok 1 - adds\n# pass 2\n# fail 1\n# skipped 0", "fail", 2, 0, ["adds"])
        self.check("vitest", 1, "ok 1 - a > b # time=1ms\nnot ok 2 - a > c # time=2ms", "fail", 1, 0, ["a > c"])
        self.check("jest", 1, "  ● sum › adds\n\nTests:       1 failed, 3 passed, 4 total", "fail", 3, 0, ["sum › adds"])
        self.check("node", None, "", "time")
        self.check("unittest", 1, "Traceback: broken", "fail", 0, 0, ["起動できませんでした"])


class DeskTest(Folder):
    def setUp(self):
        super().setUp()
        self.put("calc.py", "def add(a, b):\n    return a + b\n")
        self.put("tests/test_calc.py", GOOD)
        self.ask = {"files": ["tests/test_calc.py"]}

    def approvals(self, *answers):
        return mock.Mock(request=mock.Mock(side_effect=list(answers)))

    def test_asks_once_per_folder(self):
        self.unrestricted()
        person = self.approvals({"behavior": "allow"})
        desk = code_tests.Desk(self.ws, self.app, person)
        for _ in range(2):
            self.assertEqual(desk.hook(self.ask)["files"][0]["state"], "pass")
        person.request.assert_called_once_with(code_tests.CARD, {"path": str(self.app)})
        self.assertIn("files", code_tests.Desk(self.ws, self.app).hook(self.ask))   # nobody to ask, but already agreed

    def test_refusal_is_kept_and_silence_is_not(self):
        self.unrestricted()
        late = {"behavior": "deny", "message": chat_approve.TIMEOUT_MESSAGE}
        no = {"behavior": "deny", "message": chat_approve.DENY_MESSAGE}
        desk = code_tests.Desk(self.ws, self.app, self.approvals(late, no))
        self.assertEqual([desk.hook(self.ask)["stop"] for _ in range(3)], ["unasked", "refused", "refused"])
        self.assertEqual(code_tests.cli(self.ws, ["forget", str(self.app)]), 0)
        self.assertIsNone(code_tests.answered(self.ws, self.app))

    def test_nothing_runs_without_the_restrictions(self):
        with mock.patch.object(code_sandbox, "available", return_value=False), mock.patch.object(code_sandbox.Run, "__call__") as run:
            person = self.approvals()
            self.assertEqual(code_tests.Desk(self.ws, self.app, person).hook(self.ask)["stop"], "sandbox")
        run.assert_not_called()
        person.request.assert_not_called()

    def test_only_test_files_of_the_folder(self):
        self.unrestricted()
        code_tests._save(self.ws, str(self.app), True)
        (self.ws / "test_out.py").write_text(GOOD)
        (self.app / "test_link.py").symlink_to(self.ws / "test_out.py")
        for name in ("../ws/test_out.py", "test_link.py", "calc.py", "tests/test_missing.py"):
            with self.subTest(name):
                self.assertEqual(code_tests.Desk(self.ws, self.app).hook({"files": [name]})["stop"], "error")

    def test_failure_from_before_the_change(self):
        self.unrestricted()
        code_tests._save(self.ws, str(self.app), True)
        self.put("calc.py", "def add(a, b):\n    return a * b\n")
        for original, state in (("def add(a, b):\n    return 0\n", "before"), ("def add(a, b):\n    return a + b\n", "fail")):
            with self.subTest(state):
                r = code_tests.Desk(self.ws, self.app).hook({**self.ask, "originals": {"calc.py": original}})
                self.assertEqual(r["files"][0]["state"], state)
        self.assertIn("a * b", (self.app / "calc.py").read_text())

    def test_keys_do_not_reach_the_tests(self):
        with mock.patch.dict(os.environ, {"OPENAI_API_KEY": "x", "NODE_OPTIONS": "y"}):
            env = code_sandbox.environment(self.app)
        self.assertFalse({"OPENAI_API_KEY", "NODE_OPTIONS", code_tests.TOKEN_ENV} & set(env))


class DoorTest(unittest.TestCase):
    """The server's side of the request, over a socket pair because a command sandbox may forbid ports."""

    def post(self, token):
        near, far = socket.socketpair()
        body = json.dumps({"files": ["a"]}).encode()
        with near, far:
            near.sendall(b"POST /tests HTTP/1.1\r\nAuthorization: Bearer " + token.encode() + b"\r\nContent-Length: %d\r\n\r\n" % len(body) + body)
            near.shutdown(socket.SHUT_WR)
            chat_approve._McpHandler(far, ("127.0.0.1", 0), None)
            far.shutdown(socket.SHUT_WR)
            return near.makefile("rb").read().decode()

    def test_token_and_end_of_the_conversation(self):
        desk = mock.Mock(hook=mock.Mock(return_value={"files": []}))
        with mock.patch.object(chat_approve, "_listen", return_value=1):
            token, env = chat_approve.watch_tests(desk)
        self.assertIsNotNone(code_tests.from_env(env))
        self.assertIn('{"files": []}', self.post(token))
        desk.hook.assert_called_once_with({"files": ["a"]})
        self.assertIn(" 403 ", self.post("wrong"))
        chat_approve.unwatch_tests(token)
        desk.close.assert_called_once_with()
        self.assertIn(" 403 ", self.post(token))

    def test_card_words(self):
        self.assertEqual(chat_approve.shell_words(code_tests.CARD, {}), {"summary": code_tests.CARD_SUMMARY})


class TurnTest(Folder):
    def setUp(self):
        super().setUp()
        self.put("calc.py", "def add(a, b):\n    return a + b\n")
        self.put("tests/test_calc.py", GOOD)
        self.unrestricted()
        code_tests._save(self.ws, str(self.app), True)
        self.sent, self.bodies, self.events = [], [], []

    def turn(self, *replies, **options):
        def call(body, key):
            self.bodies.append(body)
            self.sent.append(json.dumps(body["input"], ensure_ascii=False))
            return replies[len(self.sent) - 1]
        options.setdefault("tests", code_tests.Desk(self.ws, self.app).hook)
        with mock.patch.object(agent, "call", side_effect=call):
            return agent.run_turn(self.ws, self.app, {"items": []}, "Fix it", key="k", on_event=self.events.append, **options)

    def write(self, body, name="calc.py"):
        return tool("write", path=str(self.app / name), content=f"def add(a, b):\n    return {body}\n", overwrite=True)

    def test_failing_change_is_sent_back(self):
        r = self.turn(self.write("a - b"), say("Done"), self.write("b + a"), say("Fixed"))
        self.assertIn("関係する試験が落ちています", self.sent[2])
        self.assertIn("test_add", self.sent[2])
        self.assertEqual(r["text"], "Fixed\n\n試験: 1件合格")
        self.assertEqual([e["text"] for e in self.events if e.get("name") == code_tests.CARD], ["tests/test_calc.py"] * 2)

    def test_the_ai_runs_them_and_they_are_not_run_twice(self):
        desk = mock.Mock(side_effect=code_tests.Desk(self.ws, self.app).hook)
        r = self.turn(self.write("b + a"), tool("run_tests"), say("Done"), tests=desk)
        self.assertIn("合格 1", self.sent[2])
        self.assertEqual((desk.call_count, r["text"]), (1, "Done\n\n試験: 1件合格"))

    def test_gives_up_after_two_and_tells_the_user(self):
        for language, words in (("ja", "試験: 0件合格・1件不合格"), ("en", "Tests: 0 passed, 1 failed")):
            with self.subTest(language):
                self.sent.clear()
                self.put("calc.py", "def add(a, b):\n    return a + b\n")
                r = self.turn(self.write("a - b"), say("Done"), say("Done"), say("Done"), language=language)
                self.assertEqual(len(self.sent), 4)
                self.assertIn("> [!WARNING]\n> " + words, r["text"])
                self.assertIn("tests/test_calc.py", r["text"])

    def test_nothing_is_said_without_a_code_change(self):
        self.assertEqual(self.turn(say("Hello"))["text"], "Hello")
        self.sent.clear()
        self.assertEqual(self.turn(self.write("1", "notes.md"), say("Done"))["text"], "Done")

    def test_says_why_they_did_not_run(self):
        r = self.turn(self.write("b + a"), say("Done"), tests=lambda msg: {"stop": "refused", "say": "許可されていません"})
        self.assertEqual(r["text"], "Done\n\n試験: 動かしていません（許可されていません）")

    def test_asked_for_without_a_change(self):
        r = self.turn(tool("run_tests", files=["tests/test_calc.py"]), say("Done"))
        self.assertEqual(r["text"], "Done\n\n試験: 1件合格")

    def test_only_offered_where_it_works(self):
        names = lambda: [t.get("name") for t in self.bodies[-1]["tools"]]
        self.turn(say("Hi"))
        self.assertIn("run_tests", names())
        self.sent.clear()
        self.turn(say("Hi"), tests=None)
        self.assertNotIn("run_tests", names())

    def test_more_steps_for_code(self):
        with mock.patch.object(agent, "MAX_STEPS", 2), mock.patch.object(ai_tests, "MAX_STEPS", 3):
            self.turn(self.write("b + a"), tool("list", path=str(self.app)), say("Done"))
            self.assertEqual(len(self.sent), 3)
            self.sent.clear()
            self.assertIn("手順が長くなりすぎた", self.turn(*[tool("list", path=str(self.app))] * 3)["text"])
            self.assertEqual(len(self.sent), 2)


class RealSandboxTest(Folder):
    """The restrictions themselves. Skipped inside another sandbox: run this file outside one."""

    def setUp(self):
        super().setUp()
        if not code_sandbox.available():
            self.skipTest("sandbox-exec cannot start here")
        code_tests._save(self.ws, str(self.app), True)

    def run_body(self, body):
        self.put("tests/test_x.py", "import unittest\nclass T(unittest.TestCase):\n    def test_x(self):\n        " + body + "\n")
        return code_tests.Desk(self.ws, self.app).hook({"files": ["tests/test_x.py"]})["files"][0]

    def test_allowed(self):
        for body in ("open('made.txt', 'w').write('x')", "import tempfile; open(tempfile.mkdtemp() + '/a', 'w').close()",
                     "import subprocess, sys; subprocess.run([sys.executable, '-c', '1'], check=True)", "import socket; socket.socketpair()",
                     "import ssl; ssl.create_default_context()", "import multiprocessing; multiprocessing.Lock()"):
            with self.subTest(body):
                r = self.run_body(body)
                self.assertEqual(r["state"], "pass", r["output"])

    def test_denied(self):
        (self.ws / "note.txt").write_text("x")
        self.put("a.private.txt", "x")
        self.put(".git/config", "x")
        for body in (f"open({str(self.ws / 'note.txt')!r}).read()", f"open({str(self.ws / 'note.txt')!r}, 'w')", "open('a.private.txt').read()",
                     "open('.git/hook', 'w')", "open('.git/config').read()", "import os; os.listdir(" + repr(str(Path.home())) + ")",
                     "import socket; socket.socket().bind(('127.0.0.1', 0))", "import socket; socket.create_connection(('127.0.0.1', 9), 2)",
                     "import subprocess; subprocess.run(['/usr/bin/open', '/'], check=True)"):
            with self.subTest(body):
                self.assertNotEqual(self.run_body(body)["state"], "pass")

    @unittest.skipUnless(shutil.which("node"), "Node.js is not installed")
    def test_node(self):
        self.put("a.test.mjs", "import test from 'node:test';\ntest('a', () => {});\n")
        r = code_tests.Desk(self.ws, self.app).hook({"files": ["a.test.mjs"]})["files"][0]
        self.assertEqual((r["state"], r["passed"]), ("pass", 1), r["output"])


if __name__ == "__main__":
    unittest.main()
