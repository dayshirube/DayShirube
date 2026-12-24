"""DayShirube AI must not end a turn on a file its edit left unparsable."""
import json
import shutil
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))

import bridge_ai_agent as agent  # noqa: E402
import code_syntax  # noqa: E402


def say(text):
    return {"output": [{"type": "message", "role": "assistant", "content": [{"type": "output_text", "text": text}]}], "usage": {}}


def tool(name, **args):
    return {"output": [{"type": "function_call", "call_id": "c1", "name": name, "arguments": json.dumps(args)}], "usage": {}}


class ProblemTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.dir = Path(tmp.name)

    def check(self, name, text):
        f = self.dir / name
        f.parent.mkdir(parents=True, exist_ok=True)
        f.write_text(text, encoding="utf-8")
        return code_syntax.problem(f)

    def test_broken_files_name_the_line(self):
        for name, text, line in (("a.py", "x = 1\n**\n", "2行目"), ("a.json", '{\n"a": 1,\n}', "行目"), ("a.yaml", "a: 1\nb: [1\n", "行目"),
                                 ("a.toml", "a = \n", "line 1")):
            with self.subTest(name):
                self.assertIn(line, self.check(name, text) or "")

    def test_good_files_and_files_it_cannot_judge(self):
        for name, text in (("a.py", "\ufeffx = '\\d'\n"), ("b.py", ""), ("a.json", "{}"), ("a.yaml", "a: !Ref B\n---\nc: 1\n"), ("a.toml", "a = 1\n"),
                           ("t.yaml", "a: {{ .Values.x }}\n{{- if y }}\n"), ("tsconfig.json", "{ // note\n}"), (".vscode/settings.json", "{ // note\n}"),
                           ("a.md", "**"), ("a.ts", "let a: number = ")):
            with self.subTest(name):
                self.assertIsNone(self.check(name, text))
        self.assertIsNone(code_syntax.problem(self.dir / "missing.py"))

    @unittest.skipUnless(shutil.which("node"), "Node.js is not installed")
    def test_javascript(self):
        self.assertIsNone(self.check("m.js", 'import a from "./a.js";\nexport const b = a;\n'))
        self.assertIsNone(self.check("c.cjs", "const a = require('a');\n"))
        self.assertIn("2行目", self.check("x.js", "const a = 1;\n**\n"))

    def test_javascript_without_node(self):
        with mock.patch.object(code_syntax, "_node", return_value=None):
            self.assertIsNone(self.check("x.js", "**\n"))


class TurnTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.ws = Path(tmp.name).resolve()
        (self.ws / "work").mkdir()
        self.file = self.ws / "work" / "a.py"
        self.sent, self.events = [], []

    def turn(self, *replies, **options):
        def call(body, key):
            self.sent.append(json.dumps(body["input"], ensure_ascii=False))
            return replies[len(self.sent) - 1]
        with mock.patch.object(agent, "call", side_effect=call), mock.patch.object(agent, "instructions", return_value="# 今\n"):
            return agent.run_turn(self.ws, self.ws, {"items": []}, "Fix it", key="k", on_event=self.events.append, **options)

    def test_told_at_once_and_sent_back_before_the_reply(self):
        r = self.turn(tool("write", path="work/a.py", content="x = 1\n**\n"), say("Done"),
                      tool("edit", path="work/a.py", old="**\n", new=""), say("Fixed"))
        self.assertIn("構文エラーになっています（2行目", self.sent[1])
        self.assertIn("[DayShirube] 書き換えたファイルに構文エラー", self.sent[2])
        self.assertEqual((r["text"], self.file.read_text()), ("Fixed", "x = 1\n"))
        self.assertEqual([e["k"] for e in self.events].count("toolerr"), 1)

    def test_clean_edit_adds_nothing(self):
        r = self.turn(tool("write", path="work/a.py", content="x = 1\n"), say("Done"))
        self.assertNotIn("構文エラー", self.sent[-1])
        self.assertEqual((r["text"], len(self.sent)), ("Done", 2))

    def test_gives_up_after_two_and_tells_the_user(self):
        for language, words in (("ja", "構文エラーが残っています"), ("en", "still have syntax errors")):
            with self.subTest(language):
                self.sent.clear()
                self.file.unlink(missing_ok=True)
                r = self.turn(tool("write", path="work/a.py", content="**\n"), say("Done"), say("Done"), say("Done"), language=language)
                self.assertEqual(len(self.sent), 4)
                self.assertIn(words, r["text"])
                self.assertIn("work/a.py", r["text"])

    def test_already_broken_is_mentioned_but_not_insisted_on(self):
        self.file.write_text("**\nx = 1\n")
        r = self.turn(tool("read", path="work/a.py"), tool("edit", path="work/a.py", old="x = 1", new="x = 2"), say("Done"))
        self.assertIn("書き換える前から構文エラー", self.sent[-1])
        self.assertEqual(r["text"], "Done")

    def test_step_limit_still_warns(self):
        with mock.patch.object(agent, "MAX_STEPS", 1):
            self.assertIn("構文エラーが残っています", self.turn(tool("write", path="work/a.py", content="**\n"))["text"])


if __name__ == "__main__":
    unittest.main()
