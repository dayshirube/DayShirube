import pathlib
import sys
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / "tools"))

import chat_approve  # noqa: E402
import command_words as words  # noqa: E402

S = words.SENTENCES


class CommandWordsTest(unittest.TestCase):
    def test_detects_operations_anywhere_in_the_command(self):
        cases = {
            "rm -rf build": ["delete"],
            "cd app && sudo -u root rm old.txt": ["delete", "admin"],
            "/bin/zsh -lc 'git commit -m x && git push'": ["send", "commit"],
            "echo $(rm old.txt)": ["delete"],
            "find . -name '*.log' -delete": ["delete"],
            "git reset --hard HEAD~1": ["discard"],
            "git -C repo clean -fd": ["delete"],
            "curl -X POST https://example.com -d a=1": ["send"],
            "curl https://example.com": ["network"],
            "pip3 install requests": ["install"],
            "python3 -m pip install requests": ["install"],
            "echo hi > out.txt": ["write"],
            "ls > /dev/null 2>&1": [],
            "python3 build.py": ["run"],
            "Remove-Item -Recurse old": ["delete"],
            "cat <<'EOF' > note.md\nrm -rf /\nEOF": ["write"],
            "cat <<'EOF'\nit's text\nEOF\nrm old": ["delete"],
        }
        for command, kinds in cases.items():
            with self.subTest(command=command):
                self.assertEqual(words.effects(command), [S[k] for k in kinds])

    def test_quoted_text_and_unreadable_commands_claim_nothing(self):
        for command in ("""git log --grep 'rm -rf; git push'""", "unknown-tool --flag", "echo 'unbalanced", "# rm x"):
            with self.subTest(command=command):
                self.assertEqual(words.effects(command), [])

    def test_ai_explanation_is_masked_and_kept_apart(self):
        got = chat_approve.shell_words("Bash", {"command": "rm old.txt", "description": "古い  ファイルを\n片付けます"})
        self.assertEqual(got, {"effects": [S["delete"]], "note": "古い ファイルを 片付けます"})
        self.assertEqual(chat_approve.shell_words("Edit", {"path": "a"}), {})

    def test_row_sentence(self):
        self.assertEqual(chat_approve.tool_say("Bash", {"command": "make", "description": "組み立てます"}), {"say": "組み立てます"})
        self.assertIn("say", chat_approve.tool_say("Bash", {"command": "git status"}))
        self.assertEqual(chat_approve.tool_say("Bash", {"command": "make"}), {})

    def test_activity_row_carries_a_long_command_without_secrets(self):
        secret = "sk-ant-" + "api03-" + "aB3dE5fG7h" * 5
        row = chat_approve.tool_say("Bash", {"command": "echo " + "x" * 200 + " end", "description": "試します"})
        self.assertTrue(row["cmd"].endswith(" end"))
        row = chat_approve.tool_say("Bash", {"command": f"curl -H 'x-api-key: {secret}' https://example.com", "description": "試します"})
        self.assertNotIn(secret, row["cmd"])
        self.assertIn("•••", row["cmd"])
        self.assertLessEqual(len(words.shown("y" * 5000)), 1201)


if __name__ == "__main__":
    unittest.main()
