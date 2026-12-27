"""「写真で仕上げる」: jobs, results and the setup download, with a stand-in for the AI."""
import hashlib
import importlib
import io
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import time
import unittest
from unittest import mock

CORE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(CORE / "tools"))
sys.path.insert(0, str(CORE / "tests"))
import wardrobe_finish as finish  # noqa: E402
import wardrobe_finish_setup as setup  # noqa: E402
import wardrobe_finish_worker as worker  # noqa: E402
import wardrobe_store as closet  # noqa: E402
from test_wardrobe import JPEG, photo  # noqa: E402

ASSETS = CORE / "packs" / "wardrobe" / "assets"
# argv of the real one: worker.py <home> <input.json> <progress.json> <out.jpg>
DRAW = """import json, shutil, sys, time
home, job, progress, out = sys.argv[1:]
data = json.load(open(job))
json.dump({"step": "run", "done": 1, "total": 12 * len(data["garments"])}, open(progress, "w"))
%s
shutil.copy(data["person"], out)
json.dump({"step": "done", "done": 12, "total": 12}, open(progress, "w"))
"""


@unittest.skipUnless(sys.platform == "darwin", "the feature is for Macs")
class Jobs(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve()
        self.ws, home = self.root / "ws", self.root / "home"
        (home / "python/bin").mkdir(parents=True)
        (home / "python/bin/python3").symlink_to(sys.executable)
        (home / "ready").write_text(setup.VERSION)
        self.worker = self.root / "wardrobe_finish_worker.py"
        self.worker.write_text(DRAW % "")
        self.ws.mkdir()
        for patch in (mock.patch.object(setup, "HOME", home), mock.patch.object(setup, "WORKER", self.worker),
                      mock.patch.object(finish, "unsupported", return_value="")):
            patch.start()
            self.addCleanup(patch.stop)

    def save(self, action, **data):
        state = closet.save(self.ws, {"action": action, "revision": closet.load(self.ws)["revision"], **data})
        finish.prune(self.ws)
        return state

    def act(self, action, **data):
        return finish.act(self.ws, {"action": action, **data}, ASSETS)

    def finished(self):
        for _ in range(100):
            now = finish.status(self.ws)
            if not (now["job"] and now["job"]["running"]):
                return now
            time.sleep(.05)
        self.fail("the job did not end")

    def test_sample_result_and_removal(self):
        self.act("start", person="man", angle="front", itemIds=["oxford", "pleats"])
        done = self.finished()
        self.assertIsNone(done["job"])
        row = done["results"][0]
        self.assertEqual((row["person"], row["itemIds"]), ("man", ["oxford", "pleats"]))
        self.assertEqual(finish.image(self.ws, row["id"]), (ASSETS / "model-front.webp").read_bytes())
        self.act("start", person="man", angle="front", itemIds=["pleats", "oxford"])   # once more: takes the place of the first
        again = self.finished()["results"]
        self.assertEqual(len(again), 1)
        self.assertNotEqual(again[0]["id"], row["id"])
        self.assertEqual(self.act("remove", id=again[0]["id"])["results"], [])
        self.assertEqual(list((self.ws / "data/wardrobe/finish").glob("*.jpg")), [])
        with self.assertRaises(FileNotFoundError):
            finish.image(self.ws, again[0]["id"])

    def test_trousers_come_before_the_top(self):
        inputs, _ = finish._inputs(self.ws, closet.load(self.ws), "man", "front", ["oxford", "pleats"], ASSETS)
        self.assertEqual([g["category"] for g in inputs["garments"]], ["bottoms", "tops"])

    def test_back_needs_back_photos_and_result_goes_with_them(self):
        item = self.save("item.save", name="上着", category="outer", photoData=photo(JPEG))["items"][0]
        self.save("photo.set", angle="back", photoData=photo(JPEG))
        request = {"person": "own", "angle": "back", "itemIds": [item["id"]]}
        with self.assertRaisesRegex(ValueError, "上着"):
            self.act("start", **request)
        exif = JPEG[:2] + b"\xff\xdb" + JPEG[JPEG.index(b"\xff\xdb") + 2:]
        self.save("item.save", id=item["id"], backPhotoData=photo(exif))
        self.act("start", **request)
        self.assertEqual(len(self.finished()["results"]), 1)
        self.save("item.save", id=item["id"], name="ジャケット")
        self.assertEqual(len(finish.status(self.ws)["results"]), 1)
        self.save("photo.set", angle="back", photoData="")
        self.save("item.save", id=item["id"], photoData="", backPhotoData="")
        self.assertEqual(finish.status(self.ws)["results"], [])
        self.assertEqual(list((self.ws / "data/wardrobe").rglob("*.jpg")), [])

    def test_refused_combinations(self):
        for person, angle, ids in [("man", "front", []), ("man", "front", ["loafers"]), ("man", "front", ["dress", "oxford"]),
                                   ("man", "front", ["oxford", "work-jacket"]), ("man", "back", ["oxford"]), ("own", "front", ["oxford"]),
                                   ("../x", "front", ["oxford"]), ("man", "front", ["../x"]), ("man", "side", ["oxford"]), ("man", "front", "oxford")]:
            with self.subTest(person=person, angle=angle, ids=ids), self.assertRaises(ValueError):
                self.act("start", person=person, angle=angle, itemIds=ids)
        self.assertIsNone(finish.status(self.ws)["job"])

    def test_one_at_a_time_stop_and_failure(self):
        self.worker.write_text(DRAW % "time.sleep(60)")
        self.act("start", person="woman", angle="front", itemIds=["dress"])
        job = finish.status(self.ws)["job"]
        self.assertTrue(job["running"])
        for action in ("start", "uninstall"):
            with self.assertRaises(ValueError):
                self.act(action, person="man", angle="front", itemIds=["oxford"])
        self.assertIsNone(self.act("stop")["job"])
        self.assertFalse(finish._alive(self.ws / "data/wardrobe/finish/job.lock"))
        self.worker.write_text("raise SystemExit(1)")
        self.act("start", person="woman", angle="front", itemIds=["dress"])
        failed = self.finished()["job"]
        self.assertIn("止まりました", failed["error"])
        self.assertIsNone(self.act("stop")["job"])

    def test_foreign_process_is_never_stopped(self):
        other = subprocess.Popen(["/bin/sleep", "30"], start_new_session=True)
        self.addCleanup(other.kill)
        stale = self.root / "job.lock"   # the number of a process that ended long ago, now used by somebody else
        stale.write_text(str(other.pid))
        finish._stop(stale)
        self.assertIsNone(other.poll())


class Worker(unittest.TestCase):
    def test_image_math_is_blocked_before_setup_check_and_drawing(self):
        # Stand-ins keep this test independent of the private Mac installation.
        modules = {name: object() for name in ("PIL.Image", "PIL.ImageOps", "PIL.ImageMath", "PIL._imagingmath")}

        def probe(*paths):
            for name in ("PIL.ImageMath", "PIL._imagingmath"):
                with self.assertRaises(ModuleNotFoundError):
                    importlib.import_module(name)
            for name in ("PIL.Image", "PIL.ImageOps"):
                self.assertIs(importlib.import_module(name), modules[name])

        for action, args in (("check", ["--check", "home"]), ("run", ["home", "job", "progress", "out"])):
            with self.subTest(action=action), mock.patch.dict(sys.modules, modules), mock.patch.dict(os.environ):
                with mock.patch.object(worker, action, side_effect=probe) as handler:
                    worker.main(args)
                    handler.assert_called_once()


class Setup(unittest.TestCase):
    def test_download_continues_and_checks_the_digest(self):
        body = bytes(range(256)) * 40
        digest = hashlib.sha256(body).hexdigest()
        with tempfile.TemporaryDirectory() as tmp:
            dest = Path(tmp) / "weights" / "a.bin"
            dest.parent.mkdir()
            dest.with_name("a.bin.part").write_bytes(body[:1000])

            def answer(request, timeout):
                self.assertEqual(request.get_header("Range"), "bytes=1000-")
                reply = io.BytesIO(body[1000:])
                reply.status = 206
                return reply
            with mock.patch("urllib.request.urlopen", answer):
                setup.fetch("https://example.com/a", len(body), digest, dest)
            self.assertEqual(dest.read_bytes(), body)
            wrong = io.BytesIO(b"x" * len(body))
            wrong.status = 200
            with mock.patch("urllib.request.urlopen", lambda *a, **k: wrong), self.assertRaisesRegex(ValueError, "一致しません"):
                setup.fetch("https://example.com/b", len(body), digest, dest.with_name("b.bin"))
            self.assertFalse(list(dest.parent.glob("b.bin*")))

    def test_everything_is_pinned_and_the_parser_is_left_out(self):
        text = setup.REQUIREMENTS.read_text()
        packages = re.findall(r"^([A-Za-z][\w.-]*)==", text, re.M)
        self.assertEqual(len(packages), len(set(packages)))
        for block in re.split(r"^(?=[A-Za-z][\w.-]*==)", text, flags=re.M)[1:]:
            self.assertIn("--hash=sha256:", block)
        self.assertNotRegex(text, r"(?m)^(fashn|matplotlib)")
        for url, _, digest in [setup.PYTHON, *setup.WEIGHTS.values()]:
            self.assertRegex(digest, r"^[0-9a-f]{64}$")
            self.assertNotRegex(url, r"/(main|master|latest)/|human-parser")

    def test_samples_match_the_pack(self):
        rows = re.findall(r'^    \["([\w-]+)", "[^"]+", "(\w+)"', (CORE / "packs/wardrobe/samples.js").read_text(encoding="utf-8"), re.M)
        self.assertEqual({k: c for k, c in rows if c in finish.CATEGORIES}, finish.SAMPLES)
        for name in finish.PEOPLE.values():
            self.assertTrue((ASSETS / name).is_file())


if __name__ == "__main__":
    unittest.main()
