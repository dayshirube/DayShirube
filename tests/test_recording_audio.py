"""Only the sound is cut out of a recording, part by part, and nothing is lost at the joins."""
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import recording_audio as ra  # noqa: E402

el = ra._element


def track(number, kind):
    return el(ra.TRACK, el(ra.TRACK_NUMBER, bytes([number])) + el(ra.TRACK_TYPE, bytes([kind])))


def block(number, offset, data):
    return bytes([0x80 | number]) + offset.to_bytes(2, "big") + b"\x00" + data


def recording(seconds, tracks):
    out = el(ra.EBML, b"") + ra.SEGMENT.to_bytes(4, "big") + ra.UNKNOWN + el(ra.INFO, b"") + el(ra.TRACKS, tracks)
    for s in range(0, seconds, 10):
        out += ra.CLUSTER.to_bytes(4, "big") + ra.UNKNOWN + el(ra.TIMECODE, (s * 1000).to_bytes(4, "big"))
        for k in range(10):
            out += el(ra.SIMPLE_BLOCK, block(2, k * 1000, b"video"))
            sound = block(1, k * 1000, f"a{s + k}.".encode())
            out += el(ra.SIMPLE_BLOCK, sound) if k < 9 else el(ra.BLOCK_GROUP, el(ra.BLOCK, sound))
    return out


class RecordingAudioTest(unittest.TestCase):
    def parts(self, data):
        with tempfile.TemporaryDirectory() as tmp:
            f = Path(tmp) / "r.webm"
            f.write_bytes(data)
            out, last = [], False
            while not last:
                body, last = ra.audio_part(f, len(out))
                out.append(body)
            return out

    def test_every_sound_block_once_and_no_video(self):
        parts = self.parts(recording(700, track(2, 1) + track(1, 2)))
        self.assertEqual(len(parts), 3)
        for i, p in enumerate(parts):
            self.assertNotIn(b"video", p)
            for s in range(700):
                self.assertEqual(p.count(b"\x80a%d." % s), int(s // 300 == i), (i, s))

    def test_recording_cut_off_in_the_middle(self):
        parts = self.parts(recording(20, track(1, 2))[:-12])
        self.assertEqual(len(parts), 1)
        self.assertIn(b"a18.", parts[0])

    def test_no_sound(self):
        with self.assertRaises(ValueError):
            self.parts(recording(10, track(2, 1)))


if __name__ == "__main__":
    unittest.main()
