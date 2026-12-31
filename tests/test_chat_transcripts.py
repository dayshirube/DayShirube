"""A conversation is read on from where it was read last (tools/chat_transcripts.py), and the quick look that skips the
search for secrets (tools/secret_patterns.py) never changes what is hidden."""
import json
import os
from pathlib import Path
import re
import sys
import tempfile
import unittest
from unittest import mock

CORE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(CORE / "tools"))
import chat_transcripts
import secret_patterns


class Transcripts(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name) / "s1.jsonl"
        self.seen = []

    def reader(self, log, fp):
        """Settles every complete line; a half-written one stays in the tail."""
        for number, place, line in log.lines(fp):
            if not line.endswith(b"\n"):
                return [{"n": number, "text": "half"}]
            self.seen.append(number)
            log.keep(fp, place + len(line), number + 1, [{"n": number, "text": json.loads(line)}])
        return []

    def read(self):
        self.seen = []
        return [m["text"] for m in chat_transcripts.read(self.path, "test", self.reader)]

    def add(self, *texts):
        with self.path.open("a", encoding="utf-8") as fp:
            fp.writelines(json.dumps(t) + "\n" for t in texts)

    def test_reads_only_what_was_added(self):
        self.add("a", "b")
        self.assertEqual((self.read(), self.seen), (["a", "b"], [0, 1]))
        self.assertEqual((self.read(), self.seen), (["a", "b"], []))
        self.add("c")
        self.assertEqual((self.read(), self.seen), (["a", "b", "c"], [2]))

    def test_a_half_written_line_is_read_again(self):
        self.add("a")
        with self.path.open("a") as fp:
            fp.write('"b')
        self.assertEqual(self.read(), ["a", "half"])
        with self.path.open("a") as fp:
            fp.write('b"\n')
        self.assertEqual(self.read(), ["a", "bb"])

    def test_a_replaced_or_cut_file_is_read_from_the_start(self):
        self.add("a", "b", "c")
        self.read()
        self.path.write_text('"a"\n')
        self.assertEqual(self.read(), ["a"])
        other = self.path.with_suffix(".new")
        other.write_text('"x"\n"y"\n"z"\n')
        os.replace(other, self.path)
        self.assertEqual((self.read(), self.seen), (["x", "y", "z"], [0, 1, 2]))
        self.path.write_text('"q"\n"y"\n"z"\n"w"\n')   # the same file, written over with more
        self.assertEqual(self.read(), ["q", "y", "z", "w"])

    def test_changing_the_result_does_not_change_the_next_one(self):
        self.add("a")
        chat_transcripts.read(self.path, "test", self.reader)[0]["text"] = "changed"
        self.assertEqual(self.read(), ["a"])

    def test_keeps_a_few_conversations(self):
        for n in range(chat_transcripts.KEEP + 3):
            self.path = self.path.with_name(f"many{n}.jsonl")
            self.add("a")
            self.read()
        self.assertEqual(len(chat_transcripts._LOGS), chat_transcripts.KEEP)


def _slow(text):
    """What find_raw finds when every shape is looked for."""
    always = re.compile("")
    with mock.patch.multiple(secret_patterns, _NEEDS=[("",)] * len(secret_patterns.PATTERNS), _ANY=always, _CARD=always, _SHORTEST=0):
        return secret_patterns.find_raw(text)


class QuickLook(unittest.TestCase):
    LONG = "Ab3" * 20
    # One text for each shape, in the order of PATTERNS (joined here, so that no scanner takes them for real ones)
    SHAPES = [
        "sk_" + "live_" + LONG, "-----BEGIN PRIVATE " + "KEY-----\nabc\n-----END PRIVATE " + "KEY-----", "gh" + "p_" + LONG,
        "glp" + "at-" + LONG, "np" + "m_" + LONG[:36], "AK" + "IA" + "ABCD1234" * 2, "xo" + "xb-" + LONG, "s" + "k-" + LONG,
        "AI" + "za" + LONG[:35], "ATA" + "TT" + LONG, "ey" + "J" + "a" * 9 + ".ey" + "J" + "b" * 9 + "." + "c" * 9,
        "https://user:" + "s3cretpw@example.com", '"api_key": "' + LONG + '"', "AccountKey=" + LONG, "?sig=" + LONG,
        "Bearer " + LONG, "pw: " + "abcd1234", "パスワードは abc" + "12345 です", "暗証番号は 48" + "21", "token = " + LONG,
        "4539 5787 " + "6362 1486",
    ]

    def test_every_shape_is_still_found(self):
        self.assertEqual(len(self.SHAPES), len(secret_patterns.PATTERNS))
        for (kind, _, ignore_case), text in zip(secret_patterns.PATTERNS, self.SHAPES):
            texts = [text, f"前の文。{text}\n次の文"]
            if ignore_case:   # a regular expression that ignores case also takes these for s and k
                texts += [text.upper(), text.replace("s", "ſ"), text.replace("k", "\u212a").replace("K", "\u212a")]
            for t in texts:
                with self.subTest(kind=kind, text=t[:30]):
                    self.assertEqual(secret_patterns.find_raw(t), _slow(t))
            self.assertIn(kind, [hit["kind"] for hit in secret_patterns.find_raw(text)])

    def test_plain_text_is_left_alone(self):
        for text in ("", "短い", "ふつうの返事です。" * 50, "key", "pw: x", "2026-12-30 12345678"):
            self.assertEqual(secret_patterns.find_raw(text), _slow(text))


if __name__ == "__main__":
    unittest.main()
