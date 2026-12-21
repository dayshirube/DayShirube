"""Who speaks when: files are checked before use, sound is bounded, in order, and gone afterwards."""
import hashlib
import io
import stat
import sys
import tarfile
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import speakers  # noqa: E402

SOUND = b"\x01\x00" * speakers.RATE


class Speakers(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name) / "ready"
        for name, value in (("ROOT", self.root), ("_build", lambda: ("x", 1, "0"))):
            p = patch.object(speakers, name, value)
            p.start()
            self.addCleanup(p.stop)
        self.addCleanup(lambda: speakers.close(speakers._JOB.get("id", "")))

    def install(self, script):
        for p in speakers._files().values():
            p.parent.mkdir(parents=True, exist_ok=True)
            p.write_text("#!/bin/sh\n" + script)
            p.chmod(p.stat().st_mode | stat.S_IXUSR)

    def wait(self, job):
        for _ in range(100):
            r = speakers.poll(job)
            if r["state"] != "finding":
                return r
            time.sleep(0.05)
        self.fail("still running")

    def test_speakers_are_numbered_as_they_appear(self):
        text = "log\n5.000 -- 6.5 speaker_00\n0.031 -- 4.2 speaker_03\n7.0 -- 8.0 speaker_03 (0.9)\n"
        self.assertEqual(speakers.turns(text), [[0.031, 4.2, 1], [5.0, 6.5, 2], [7.0, 8.0, 1]])

    @unittest.skipIf(sys.platform == "win32", "needs a shell script")
    def test_a_recording_is_read_and_its_sound_deleted(self):
        self.install('for f; do :; done; test -s "$f" && echo "0.0 -- 1.0 speaker_00"')
        job = speakers.open_job()["job"]
        folder = speakers._JOB["dir"]
        self.assertEqual(speakers.add(job, SOUND), {"seconds": 1.0})
        self.assertEqual(speakers.add(job, SOUND), {"seconds": 2.0})
        speakers.find(job)
        self.assertEqual(self.wait(job), {"state": "done", "turns": [[0.0, 1.0, 1]]})
        for _ in range(40):
            if not folder.exists():
                break
            time.sleep(0.05)
        self.assertFalse(folder.exists())
        with self.assertRaises(ValueError):
            speakers.add(job, SOUND)

    @unittest.skipIf(sys.platform == "win32", "needs a shell script")
    def test_stopping_ends_the_program(self):
        self.install("exec sleep 30")
        job = speakers.open_job()["job"]
        speakers.add(job, SOUND)
        speakers.find(job)
        state = speakers._JOB
        for _ in range(100):
            if state.get("proc"):
                break
            time.sleep(0.02)
        speakers.close(job)
        self.assertNotEqual(state["proc"].wait(timeout=5), 0)
        with self.assertRaises(ValueError):
            speakers.poll(job)

    def test_not_ready_and_too_long(self):
        with self.assertRaises(ValueError):
            speakers.open_job()
        self.install("")
        job = speakers.open_job()["job"]
        with patch.object(speakers, "HOURS_MAX", 0), self.assertRaises(ValueError):
            speakers.add(job, SOUND)
        with self.assertRaises(ValueError):
            speakers.add("other", SOUND)

    def test_changed_download_is_refused(self):
        speakers._PREP.update(done=0)
        with patch.object(speakers.urllib.request, "urlopen", return_value=io.BytesIO(b"changed")), self.assertRaisesRegex(ValueError, "一致しません"):
            speakers._download("https://example.com/x", 7, hashlib.sha256(b"genuine").hexdigest(), self.root.parent / "x")

    def test_only_named_files_leave_the_archive(self):
        archive = self.root.parent / "a.tar.bz2"
        with tarfile.open(archive, "w:bz2") as tf:
            for name in ("../evil", "pkg/bin/tool", "pkg/lib/other"):
                info = tarfile.TarInfo(name)
                info.size = 2
                tf.addfile(info, io.BytesIO(b"ok"))
        speakers._pick(archive, {"/bin/tool": self.root / "bin/tool"})
        self.assertEqual([p.name for p in self.root.rglob("*") if p.is_file()], ["tool"])
        with self.assertRaises(ValueError):
            speakers._pick(archive, {"/bin/missing": self.root / "x"})


if __name__ == "__main__":
    unittest.main()
