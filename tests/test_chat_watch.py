import json
import os
import sys
import tempfile
import time
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))

import agents
import chat_watch

JPEG = b"\xff\xd8\xff\xe0 frame"


class DescribeTest(unittest.TestCase):
    def test_app_call_names_the_app_and_the_step(self):
        apps = {}
        first = {"code": 'let guest = await cua.getApp("/Users/me/Applications/Tart.app");', "title": "窓を確認中"}
        self.assertEqual(chat_watch.describe_app_call(json.dumps(first), apps), {"app": "Tart", "doing": "窓を確認中"})
        self.assertEqual(chat_watch.describe_app_call({"code": "await guest.getScreenshot();"}, apps), {"app": "Tart"})
        self.assertEqual(chat_watch.describe_app_call({"code": 'await cua.getApp("com.example.notes")'}, {}), {"app": "Notes"})
        self.assertEqual(chat_watch.describe_app_call({"code": "await other.click();", "title": "押す"}, apps), {"doing": "押す"})
        for broken in (None, "{", [], {"code": 3, "title": 4}):
            self.assertEqual(chat_watch.describe_app_call(broken, {}), {})

    def test_claude_tools(self):
        self.assertEqual(chat_watch.describe_tool("Read", {"file_path": "/work/shot.png"}), {"file": "shot.png"})
        self.assertEqual(chat_watch.describe_tool("mcp__claude-in-chrome__computer", {}), {"app": "Chrome"})
        self.assertEqual(chat_watch.describe_tool("Bash", {"command": "ls"}), {})

    def test_codex_picture_keeps_the_description_of_its_call(self):
        agent, state = agents.Codex(), {}
        call = {"type": "mcp_tool_call", "id": "call", "server": "cua_repl", "tool": "js",
                "arguments": {"code": 'const a = await cua.getApp("/Applications/Tart.app")', "title": "確認中"}}
        about = {"app": "Tart", "doing": "確認中"}
        self.assertEqual(agent.parse({"type": "item.started", "item": call}, state),
                         [{"k": "tool", "name": "cua_repl.js", "text": "", **about}])
        blocks = [{"type": "image"}]
        done = {**call, "status": "completed", "result": {"content": blocks}}
        self.assertEqual(agent.parse({"type": "item.completed", "item": done}, state),
                         [{"k": "image", "id": "call", "blocks": blocks, **about}])


class FramesTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.gen = Path(tmp.name)
        self.dir = Path(chat_watch.prepare(self.gen, "job1")[chat_watch.ENV])

    def write(self, name, *, body=JPEG, **note):
        self.dir.mkdir(parents=True, exist_ok=True)
        (self.dir / f"{name}.jpg").write_bytes(body)
        now = time.time() * 1000
        (self.dir / f"{name}.json").write_text(json.dumps({"name": name, "page": "/#/chat", "at": now, "beat": now, "open": True, **note}))

    def test_running_browsers_come_first(self):
        self.assertEqual(chat_watch.frames(self.gen, "job1"), [])
        now = time.time() * 1000
        self.write("ended", open=False, at=now + 50)
        self.write("silent", beat=now - 60_000, at=now + 20)
        self.write("running", at=now - 500)
        (self.dir / "broken.json").write_text("{")
        rows = chat_watch.frames(self.gen, "job1")
        self.assertEqual([(r["id"], r["open"]) for r in rows], [("running", True), ("ended", False), ("silent", False)])
        self.assertEqual(chat_watch.frame_image(self.gen, "job1", "running"), JPEG)
        chat_watch.discard(self.gen, "job1")
        self.assertFalse(self.dir.exists())

    def test_only_jpeg_files_of_the_folder_are_read(self):
        self.write("text", body=b"secret")
        (self.gen / "outside.jpg").write_bytes(JPEG)
        os.symlink(self.gen / "outside.jpg", self.dir / "link.jpg")
        for job, frame in (("job1", "text"), ("job1", "link"), ("job1", "../../outside"), ("job1", "missing"), ("..", "outside")):
            with self.subTest(frame=frame, job=job), self.assertRaises(FileNotFoundError):
                chat_watch.frame_image(self.gen, job, frame)

    def test_old_folders_are_removed(self):
        self.write("left")
        old = time.time() - chat_watch.STALE_SECONDS - 60
        os.utime(self.dir, (old, old))
        chat_watch.prepare(self.gen, "job2")
        self.assertFalse(self.dir.exists())


if __name__ == "__main__":
    unittest.main()
