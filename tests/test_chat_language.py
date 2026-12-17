import sys
import unittest
from pathlib import Path

APP = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(APP / "tools"))

import tasks  # noqa: E402


class ChatLanguageTest(unittest.TestCase):
    def test_english_is_the_last_thing_the_ai_reads(self):
        self.assertTrue(tasks._chat_ending("en").endswith(tasks.CHAT_ENGLISH_LAST))

    def test_english_sample_is_in_english(self):
        sample = tasks._chat_ending("en").split("```choices\n")[1].split("```")[0]
        self.assertTrue(sample.isascii(), sample)

    def test_japanese_prompt_is_unchanged(self):
        self.assertEqual(tasks._chat_ending("ja"), tasks.CHAT_CHOICES)


if __name__ == "__main__":
    unittest.main()
