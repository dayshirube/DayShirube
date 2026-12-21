import sys
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "tools"))
import codex_api  # noqa: E402


class OpenAIKeyTest(unittest.TestCase):
    def pick(self, vault):
        with mock.patch("secrets_vault.load", return_value=vault):
            return codex_api.openai_key(ws=Path("ws"))

    def test_replacement_wins_over_an_older_key(self):
        vault = {"OpenAI-API": {"value": "sk-old", "updated": "2026-01-01"},
                 "open-api-key": {"value": "sk-new", "updated": "2026-02-01"},
                 "other": {"value": "sk-other", "updated": "2026-03-01"},
                 "claude": {"value": "sk-ant-x", "updated": "2026-04-01"}}
        self.assertEqual(self.pick(vault), ("sk-new", "open-api-key"))

    def test_requested_name_comes_first(self):
        vault = {"openai-api": {"value": "sk-a", "updated": "2026-01-01"}, "open-2": {"value": "sk-b", "updated": "2026-02-01"}}
        self.assertEqual(self.pick(vault), ("sk-a", "openai-api"))


if __name__ == "__main__":
    unittest.main()
