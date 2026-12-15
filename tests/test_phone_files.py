"""Phone deliveries are scoped to one paired device and one completed job."""
import base64
import os
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
from threading import RLock
import unittest
from unittest.mock import Mock, patch
import zipfile

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import phone_ai
import phone_files


class DeliveryTest(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        agents = lambda: [dict(id="codex", label="Codex", ok=True, modes=[["safe", "limited"]])]
        self.poll = Mock(return_value=dict(done=False, events=[], session="thread"))
        self.start = Mock(side_effect=["job1", "job2", "job3"])
        self.pc = phone_ai.PhoneAI(agents, self.start, self.poll, Mock(), RLock(), Mock(), workspace=self.root)
        self.query = dict(kind="ai_status", request_id="b"*32, instance=self.pc.instance)
        req = dict(self.query, kind="ai_start", agent="codex", message="Prepare a report")
        self.pc.handle("phone", req)
        self.delivery = self.start.call_args.kwargs["phone_delivery"]
        self.folder = self.delivery.folder
        self.folder.mkdir(parents=True)
        self.file = self.folder / "資料 1.md"
        self.file.write_bytes(b"report")

    def finish(self):
        self.poll.return_value.update(done=True, events=[dict(k="done")])
        return self.pc.handle("phone", self.query)["files"]

    def test_only_internal_delivery_reaches_agent_instructions(self):
        import tasks
        start = Mock(return_value="mock-job")
        with patch.multiple(tasks, ROOT=self.root, DATA=self.root/"data", CHAT_JOBS={},
                            _chat_start_agent=start, _chat_start_claude=start, _chat_cwd=lambda *_: self.root,
                            load_ui=lambda: {"language": "ja"}), \
                patch("skill_pick.for_chat", return_value=("", None)), \
                patch("skill_pick.for_claude", return_value=("", None, None)):
            for agent in ("codex", "claude"):
                req = dict(agent=agent, message="Report", model="mock", phone_delivery="untrusted")
                tasks.chat_start_request(req, phone_delivery=self.delivery)
                self.assertIn(str(self.folder), start.call_args.kwargs["extra_system"])
                tasks.chat_start_request(req)
                self.assertNotIn(str(self.folder), start.call_args.kwargs["extra_system"])
                self.assertNotIn("untrusted", start.call_args.kwargs["extra_system"])

    def test_manifest_limits_and_snapshot(self):
        for n in range(10):
            (self.folder / f"{n}.txt").write_bytes(b"x")
        files = self.finish()
        self.assertEqual(len(files), 8)
        (self.folder / "0-new.txt").write_bytes(b"late")
        self.assertEqual(self.finish(), files)

    def test_request_binding_and_followup(self):
        self.assertIn(str(self.folder), self.delivery.guidance())
        self.assertNotIn("files", self.pc.handle("phone", self.query))
        self.poll.return_value.update(done=True, events=[dict(k="done", ok=False)])
        self.assertNotIn("files", self.pc.handle("phone", self.query))
        file, = self.finish()
        self.assertEqual(file["name"], self.file.name)
        self.assertEqual(file["size"], 6)
        self.assertEqual(self.finish(), [file])
        fetch = dict(self.query, kind="ai_file", file_id=file["id"])
        self.assertEqual(self.pc.handle("other", fetch), {"error":"ai_missing"})
        self.assertEqual(self.pc.handle("phone", dict(fetch, instance="old")), {"error":"ai_expired"})
        for extra in (dict(path="secret"), dict(file_id="../data"), dict(device="phone")):
            with self.assertRaises(ValueError):
                self.pc.handle("phone", dict(fetch, **extra))
        self.assertEqual(base64.b64decode(self.pc.handle("phone", fetch)["data"]), b"report")
        follow = dict(self.query, kind="ai_followup", parent_id="b"*32, request_id="a"*32, message="Revise")
        self.pc.handle("phone", follow)
        self.assertNotEqual(self.folder, self.start.call_args.kwargs["phone_delivery"].folder)
        self.assertEqual(self.pc.handle("phone", dict(fetch, request_id="a"*32)), {"error":"ai_file_missing"})
        self.poll.return_value.update(done=False)
        self.assertEqual(self.pc.handle("phone", fetch), {"error":"ai_file_missing"})

    def test_no_paths_from_messages_or_unrelated_files(self):
        private = self.root / "private.txt"
        private.write_bytes(b"secret")
        self.poll.return_value.update(done=True, events=[dict(k="text", text=f"[read]({private})")])
        for name in (".hidden.txt", "file.html", "file.exe", "a\u202eb.md", "test.svg"):
            (self.folder / name).write_bytes(b"x")
        (self.folder / "dir.txt").mkdir()
        os.link(private, self.folder / "linked.txt")
        with (self.folder / "big.csv").open("wb") as stream:
            stream.truncate(phone_files.MAX_BYTES + 1)
        self.assertEqual([f["name"] for f in self.pc.handle("phone", self.query)["files"]], [self.file.name])

    @unittest.skipIf(os.name == "nt", "requires symlinks")
    def test_reject_links_and_replacements(self):
        (self.folder / "link.txt").symlink_to(self.file)
        file, = self.finish()
        self.file.write_bytes(b"changed")
        self.assertEqual(self.delivery.fetch(file["id"]), {"error":"ai_file_missing"})
        self.file.unlink()
        self.file.symlink_to(self.root / "private.txt")
        self.assertEqual(self.delivery.fetch(file["id"]), {"error":"ai_file_missing"})
        other = phone_files.Delivery(self.root)
        other.folder.symlink_to(self.folder, target_is_directory=True)
        self.assertEqual(other.manifest(), [])

    def test_office_preview_uses_original_bytes(self):
        self.file.unlink()
        doc = self.folder / "report.docx"
        with zipfile.ZipFile(doc, "w") as archive:
            archive.writestr("word/document.xml", "<document><p><t>Agenda</t></p></document>")
        file, = self.finish()
        reply = self.delivery.fetch(file["id"])
        self.assertEqual(reply["excerpt"], "Agenda")
        self.assertEqual(base64.b64decode(reply["data"]), doc.read_bytes())

    def test_no_preview_still_allows_saving(self):
        self.file.unlink()
        (self.folder / "report.xlsx").write_bytes(b"bad zip")
        file, = self.finish()
        self.assertEqual(base64.b64decode(self.delivery.fetch(file["id"])["data"]), b"bad zip")
