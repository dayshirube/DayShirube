import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import voice  # noqa: E402


class VoiceTest(unittest.TestCase):
    def test_clean_drops_silence_phrases(self):
        self.assertEqual(voice.clean("ご視聴ありがとうございました\n"), "")
        self.assertEqual(voice.clean(" 今日は PROJ-123 を進めます。\n次は会議です。\n"), "今日は PROJ-123 を進めます。次は会議です。")
        self.assertEqual(voice.clean("えーと、明日の定例です。あのー、資料は、あの件です。"), "明日の定例です。資料は、あの件です。")
        self.assertEqual(voice.clean("Hello there.\nSecond line.\n"), "Hello there. Second line.")

    def test_prompt_is_bounded_and_unique(self):
        p = voice.build_prompt("ja", ["田中さん", "田中さん", "PROJ-123"] + [f"項目{i}" for i in range(500)])
        self.assertLessEqual(len(p), voice.PROMPT_MAX + 1)
        self.assertEqual(p.count("田中さん"), 1)
        self.assertTrue(p.endswith("。"))

    def test_rejects_non_wav(self):
        with self.assertRaises(ValueError):
            voice.transcribe(b"not a wav file at all", "ja")
        with self.assertRaises(ValueError):
            voice.transcribe(b"", "ja")


if __name__ == "__main__":
    unittest.main()
