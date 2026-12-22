import io
import sys
import unittest
import wave
from pathlib import Path
from unittest.mock import Mock, call, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import tasks  # noqa: E402
import voice  # noqa: E402


class VoiceTest(unittest.TestCase):
    def test_preview_uses_short_window_without_cli_or_retry(self):
        wav = b"RIFF0000WAVE"
        with patch.object(voice, "warmup", side_effect=[None, 1234]), patch.object(
                voice, "_via_server", return_value="明日の予定を確認します。") as decode:
            self.assertEqual(voice.preview(wav, "ja")["text"], "")
            self.assertEqual(voice.preview(wav, "ja")["text"], "明日の予定を確認します。")
            decode.assert_called_once_with(1234, wav, "ja", "", 400, speculative=True)

    def test_only_previews_disable_temperature_fallback(self):
        with patch.object(voice.urllib.request, "urlopen") as send:
            send.return_value.__enter__.return_value.read.return_value = b'{"text":"ok"}'
            for preview in (True, False):
                voice._via_server(1234, b"wave", "ja", "", 400, speculative=preview)
                payload = send.call_args.args[0].data
                self.assertEqual(b'name="temperature_inc"\r\n\r\n0\r\n' in payload, preview)

    def test_clean_drops_silence_phrases(self):
        self.assertEqual(voice.clean("ご視聴ありがとうございました\n"), "")
        self.assertEqual(voice.clean(" 今日は PROJ-123 を進めます。\n次は会議です。\n"), "今日は PROJ-123 を進めます。次は会議です。")
        self.assertEqual(voice.clean("えーと、明日の定例です。あのー、資料は、あの件です。"), "明日の定例です。資料は、あの件です。")
        self.assertEqual(voice.clean("Hello there.\nSecond line.\n"), "Hello there. Second line.")

    def test_prompt_is_bounded_and_unique(self):
        p = voice.build_prompt("ja", ["田中さん", "田中さん", "PROJ-123"] + [f"項目{i}" for i in range(500)], "前の文。")
        self.assertLessEqual(len(p), voice.PROMPT_MAX)
        self.assertEqual(p.count("田中さん"), 1)
        self.assertTrue(p.endswith("PROJ-123、田中さん。 前の文。"))

    def test_workspace_vocabulary_prioritizes_full_project_name_and_short_name(self):
        projects = [
            {"id": "other", "name": "Other Project", "tasks": []},
            {"id": "selected", "name": "星舟計画", "short": "星舟", "status": "done", "tasks": []},
        ]
        with patch.object(tasks, "load_projects", return_value=projects), \
                patch.object(tasks, "load_profile", return_value={"preferences": {"voice_words": ["青葉システム"]}}), \
                patch.object(tasks, "load_people", return_value=[{"name": "田中さん", "aliases": ["田中"]}]):
            words = tasks.voice_words("selected")
        self.assertEqual(words[:3], ["星舟計画", "星舟", "selected"])
        self.assertLess(words.index("青葉システム"), words.index("Other Project"))
        self.assertIn("DayShirube", words)
        self.assertIn("田中", words)

    def test_warmup_failure_allows_cli_fallback(self):
        with patch.object(voice, "model_path", return_value=Path(__file__)), \
                patch.object(voice, "_server_port", side_effect=OSError("unavailable")):
            self.assertIsNone(voice.warmup())

    def test_repeated_output_retries_without_prompt_and_with_full_window(self):
        calls = []
        def decode(prompt, context):
            calls.append((prompt, context))
            return "柿茎子、柿茎子、柿茎子。" if prompt else "かきくけこ"

        self.assertEqual(voice._recognize(decode, "Names.", 1000, ""), "かきくけこ")
        self.assertEqual(calls, [("Names.", 1000), ("", 0)])

    def test_short_turn_verifies_doubled_question_instead_of_trimming_it(self):
        phrase = "会議の場所はどこですか?"
        for confirmed in (phrase, phrase * 2):
            decode = Mock(side_effect=[phrase * 2, confirmed])
            self.assertEqual(voice._recognize(decode, "Names.", 600, ""), confirmed)
            self.assertEqual(decode.call_args_list, [call("Names.", 600), call("", 0)])

    def test_thanks_ending_is_verified_before_inserting_it(self):
        body = "明日の予定を教えて。"
        thanks = "ありがとうございました。"
        for first, retry, expected in [
            (body + thanks, body, body),
            (body + thanks, "", body),
            (body + thanks, body + thanks, body + thanks),
            (thanks, "", ""),
            (thanks, thanks, thanks),
        ]:
            with self.subTest(first=first, retry=retry):
                decode = Mock(side_effect=[first, retry])
                self.assertEqual(voice._recognize(decode, "Names.", 0, ""), expected)
                self.assertEqual(decode.call_args_list, [call("Names.", 0), call("", 0)])

    def test_thanks_inside_a_sentence_does_not_trigger_retry(self):
        text = "ご対応ありがとうございましたと伝えてください。"
        decode = Mock(return_value=text)
        self.assertEqual(voice._recognize(decode, "Names.", 0, ""), text)
        decode.assert_called_once_with("Names.", 0)

    def test_second_decode_still_loops_but_surrounding_words_survive(self):
        for loop, mora in [("じゃ" * 15, "じゃ"), ("じゃ、" * 5 + "じゃ", "じゃ"),
                           ("じゃジャ" * 4, "じゃ"), ("あ" * 12, "あ")]:
            with self.subTest(loop=loop):
                text = "速さより、" + loop + "なくて会話です。"
                self.assertEqual(voice._recognize(lambda *_: text, "Names.", 1000, ""),
                                 "速さより、" + mora + "なくて会話です。")

    def test_loop_retry_prefers_clean_result_and_keeps_context_if_retry_is_empty(self):
        first = "今日は" + "じゃ" * 12 + "なくて明日。"
        for retry, expected in [("今日は違います。", "今日は違います。"),
                                ("", "今日はじゃなくて明日。"), ("ジャ" * 10 + "ー。", "今日はじゃなくて明日。")]:
            with self.subTest(retry=retry):
                self.assertEqual(voice._recognize(lambda hint, _: first if hint else retry,
                                                  "Names.", 1000, ""), expected)
        self.assertEqual(voice._recognize(lambda *_: "ジャ" * 8 + "ー。", "", 0, ""), "")

    def test_multiple_loops_keep_original_script_and_other_words(self):
        text = "次は" + "ジャ" * 9 + "なくて、" + "ま" * 7 + "た明日。"
        self.assertEqual(voice._recognize(lambda *_: text, "Names.", 0, ""), "次はジャなくて、また明日。")

    def test_short_repeats_numbers_and_non_kana_are_preserved(self):
        for text in ("じゃじゃ馬、はいはい。ジャジャジャジャジャー。", "000000000000", "AB" * 12, "来週、来週、来週。"):
            self.assertEqual(voice._recognize(lambda *_: text, "Names.", 1000, ""), text)

    def test_short_kana_loop_stays_out_of_preview_and_prompt(self):
        loop = "あ" * 6
        with patch.object(voice, "warmup", return_value=1234), patch.object(voice, "_via_server", return_value=loop):
            self.assertEqual(voice.preview(b"RIFF0000WAVE", "ja")["text"], "")
        self.assertNotIn(loop, voice.build_prompt("ja", [], loop))

    def test_normal_result_uses_only_one_decode(self):
        with patch.object(voice, "clean", wraps=voice.clean) as clean:
            self.assertEqual(voice._recognize(lambda *_: "星舟計画を開く。", "Names.", 1000, ""), "星舟計画を開く。")
            clean.assert_called_once()

    def test_repeated_previous_text_does_not_bias_the_prompt(self):
        self.assertNotIn("あいうえお", voice.build_prompt("ja", ["DayShirube"], "あいうえお。あいうえお。あいうえお。"))

    def test_audio_context_only_shortens_the_window_for_short_audio(self):
        for frames, expected in [(1, 0), (48000, 0), (48001, 1000), (160000, 1000), (160001, 0)]:
            with self.subTest(frames=frames):
                buf = io.BytesIO()
                with wave.open(buf, "wb") as wav:
                    wav.setparams((1, 2, 16000, frames, "NONE", "not compressed"))
                    wav.writeframes(bytes(frames * 2))
                self.assertEqual(voice._audio_context(buf.getvalue()), expected)
        self.assertEqual(voice._audio_context(b"RIFF"), 0)

    def test_short_japanese_conversation_keeps_the_prompt_and_limits_padding(self):
        for frames, lang, conversation, expected in [
            (15999, "ja", True, 0), (16000, "ja", True, 600), (64000, "ja", True, 600),
            (64001, "ja", True, 1000), (32000, "en", True, 0), (32000, "ja", False, 0),
        ]:
            with self.subTest(frames=frames, lang=lang, conversation=conversation):
                buf = io.BytesIO()
                with wave.open(buf, "wb") as wav:
                    wav.setparams((1, 2, 16000, frames, "NONE", "not compressed"))
                    wav.writeframes(bytes(frames * 2))
                with patch.object(voice, "cli", return_value="whisper"), patch.object(
                        voice, "model_path", return_value=Path(__file__)), patch.object(
                        voice, "warmup", return_value=1234), patch.object(
                        voice, "_via_server", return_value="明日の予定は？") as decode:
                    voice.transcribe(buf.getvalue(), lang, ["Project"], conversation=conversation)
                    decode.assert_called_once_with(1234, buf.getvalue(), lang, voice.build_prompt(lang, ["Project"]), expected)

    def test_rejects_non_wav(self):
        with self.assertRaises(ValueError):
            voice.transcribe(b"not a wav file at all", "ja")
        with self.assertRaises(ValueError):
            voice.transcribe(b"", "ja")


if __name__ == "__main__":
    unittest.main()
