import json
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import chat_suggest


class DictationEditingTest(unittest.TestCase):
    def test_preserves_multiline_output_and_isolates_codex(self):
        draft = "えーと、会議は明日です。\n田中さんに連絡します。"
        edited = "会議は明日です。\n\n田中さんに連絡します。"
        with patch.object(chat_suggest, "_codex", return_value=edited) as codex:
            result = chat_suggest.edit_dictation(Path("."), draft, agent="codex",
                                                 bridge_ai=False, claude=None, codex="codex")
        self.assertEqual(result, {"text": edited, "by": "codex"})
        self.assertEqual(json.loads(codex.call_args.args[1]), {"draft": draft})
        self.assertTrue(codex.call_args.kwargs["isolated"])

    def test_rejects_oversize_draft_without_sending_it(self):
        with patch.object(chat_suggest, "_generate") as generate:
            with self.assertRaises(ValueError):
                chat_suggest.edit_dictation(Path("."), "a" * 12001, agent="codex",
                                             bridge_ai=False, claude=None, codex="codex")
        generate.assert_not_called()
