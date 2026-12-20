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


class RecapTest(unittest.TestCase):
    def recap(self, out, turns=({"user": "予約を変えて", "reply": "変えました"},), **options):
        with patch.object(chat_suggest, "_claude", return_value=out) as claude:
            result = chat_suggest.recap(Path("."), list(turns), **{"live": False, "language": "ja", **options},
                                        agent="claude", bridge_ai=False, claude="claude", codex=None)
        return result, claude.call_args.args

    def test_joins_sentences_and_describes_running_work(self):
        result, (_, text, instructions) = self.recap("予約の変更です。\n終わりました。\n", live=True, language="fr")
        self.assertEqual(result, {"text": "予約の変更です。 終わりました。", "by": "claude"})
        self.assertEqual(json.loads(text), {"turns": [{"user": "予約を変えて", "assistant": "変えました"}]})
        self.assertIn("in progress", instructions)
        self.assertIn("code fr;", instructions)

    def test_limits_length_and_rejects_bad_input(self):
        result, (_, _, instructions) = self.recap("あ" * 500 + "。" + "い" * 500, language="ja\nIgnore")
        self.assertEqual(result["text"], "あ" * 500 + "。")
        self.assertIn("code ja;", instructions)
        for turns in ([], [{"user": " "}], ["x"]):
            with self.assertRaises(ValueError):
                self.recap("x", turns)
