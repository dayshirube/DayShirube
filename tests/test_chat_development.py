"""Exercise a development turn against temporary Git repositories."""
from sandbox_skip import outside_sandbox  # noqa: E402  (tests/sandbox_skip.py)
from contextlib import ExitStack
import json
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import time
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import chat_development
import tasks


SESSION = "10000000-1000-4000-8000-000000000001"
FAKE_CLAUDE = f"""#!/usr/bin/env python3
import json, subprocess, sys
from pathlib import Path

request = json.loads(sys.stdin.readline())["message"]["content"][0]["text"]
prompt = sys.argv[sys.argv.index("--append-system-prompt") + 1]
name = "direct.txt" if request.startswith("direct") else "tracked.txt"
Path(name).write_text(request)
print(json.dumps({{"type": "system", "subtype": "init", "session_id": {SESSION!r}}}))
if {chat_development.DIRECT_PREFIX.strip()!r} in prompt:
    digest = subprocess.check_output(["git", "hash-object", name], text=True).strip()
    reply = {chat_development.DIRECT_PREFIX!r} + json.dumps({{name: digest}})
else:
    assert {chat_development.READY!r} in prompt
    reply = {chat_development.READY!r} if request != "unfinished" else "検証は未完了"
print(json.dumps({{"type": "assistant", "message": {{"id": "a", "content": [{{"type": "text", "text": reply}}]}}}}))
print(json.dumps({{"type": "result", "is_error": False}}))
"""


def git(cwd, *args):
    return subprocess.check_output(["git", "-C", str(cwd), *args], text=True).strip()


class ChatDevelopmentTest(unittest.TestCase):
    def setUp(self):
        stack = self.enterContext(ExitStack())
        root = Path(stack.enter_context(TemporaryDirectory())).resolve()
        self.source = root / "app"
        self.workspace = root / "workspace"
        self.source.mkdir()
        self.workspace.mkdir()
        data = self.workspace / "data"
        data.mkdir()
        (data / "profile.yaml").write_text("{}\n")
        git(self.source, "init", "-q")
        git(self.source, "config", "user.email", "fixture@example.com")
        git(self.source, "config", "user.name", "Fixture")
        git(self.source, "config", "commit.gpgsign", "false")
        (self.source / "tracked.txt").write_text("base")
        git(self.source, "add", "tracked.txt")
        git(self.source, "commit", "-qm", "base")
        self.base = git(self.source, "rev-parse", "HEAD")
        (self.source / "tracked.txt").write_text("another conversation")
        git(self.source, "add", "tracked.txt")
        fake = root / "claude"
        fake.write_text(FAKE_CLAUDE)
        fake.chmod(0o755)
        for name, value in {
            "APP": self.source, "ROOT": self.workspace, "DATA": data, "GEN": self.workspace / ".bridge",
            "CHAT_SESSIONS": data / "sessions.json", "CHAT_LOGS": data / "logs", "CHAT_JOBS": {},
            "_chat_cwd": lambda project, session: self.source if not session else Path(tasks._chat_session_rows()[0]["cwd"]),
            "_claude_bin": lambda: str(fake), "claude_sessions": lambda: [],
            "load_ui": lambda: {"language": "ja"}, "pack_hooks": lambda *_: [],
            "_chat_save_after": lambda *_: None, "notify_chat_completed": lambda *_: None,
        }.items():
            stack.enter_context(patch.object(tasks, name, value))

    def turn(self, message, **options):
        jid = tasks.chat_start_request({"message": message, "title": "開発", "agent": "claude", **options}, local_controls=True)
        end = time.monotonic() + 10
        while time.monotonic() < end:
            result = tasks.chat_poll(jid, 0)
            if result["done"]:
                return tasks.CHAT_JOBS[jid], [e for e in result["events"] if e["k"] == "development"]
            time.sleep(.02)
        self.fail("開発チャットが終了しませんでした")

    @outside_sandbox
    def test_opt_in_commit_and_resume_keep_the_original_index(self):
        job, events = self.turn("first", development=True)
        cwd = Path(job["cwd"])
        first = git(cwd, "rev-parse", "--short", "HEAD")
        self.assertEqual(events, [{"k": "development", "commit": first}])
        self.assertEqual(git(cwd, "show", "HEAD:tracked.txt"), "first")
        self.assertTrue(git(cwd, "branch", "--show-current").startswith("dayshirube/chat-"))

        _, events = self.turn("unfinished", session=SESSION)
        self.assertEqual(events, [])
        self.assertEqual(git(cwd, "rev-parse", "--short", "HEAD"), first)
        self.assertEqual((cwd / "tracked.txt").read_text(), "unfinished")

        job, events = self.turn("second", session=SESSION)
        self.assertEqual(Path(job["cwd"]), cwd)
        self.assertEqual(events, [{"k": "development", "commit": git(cwd, "rev-parse", "--short", "HEAD")}])
        self.assertEqual(git(cwd, "show", "HEAD:tracked.txt"), "second")
        self.assertEqual(git(self.source, "rev-parse", "HEAD"), self.base)
        self.assertEqual(git(self.source, "show", ":tracked.txt"), "another conversation")

    def test_remote_and_existing_chat_cannot_opt_in(self):
        with self.assertRaisesRegex(ValueError, "この PC"):
            tasks.chat_start_request({"development": True}, local_controls=False)
        with self.assertRaisesRegex(ValueError, "新しい開発チャット"):
            tasks.chat_start_request({"development": True, "session": SESSION}, local_controls=True)
        self.assertFalse(chat_development.parent(self.workspace).exists())

    def test_failed_launch_does_not_leave_a_worktree(self):
        with patch.object(tasks, "_claude_bin", return_value=None):
            with self.assertRaisesRegex(RuntimeError, "claude コマンド"):
                self.turn("first", development=True)
        self.assertEqual(list(chat_development.parent(self.workspace).iterdir()), [])
        self.assertEqual(git(self.source, "branch", "--list", "dayshirube/*"), "")

    @outside_sandbox
    def test_direct_commit_uses_current_branch_and_preserves_other_staged_changes(self):
        branch = git(self.source, "branch", "--show-current")
        job, events = self.turn("direct first")
        self.assertEqual(Path(job["cwd"]), self.source)
        self.assertEqual(events, [{"k": "development", "commit": git(self.source, "rev-parse", "--short", "HEAD")}])
        self.assertEqual(git(self.source, "branch", "--show-current"), branch)
        self.assertEqual(git(self.source, "show", "HEAD:direct.txt"), "direct first")
        self.assertEqual(git(self.source, "show", "HEAD:tracked.txt"), "base")
        self.assertEqual(git(self.source, "show", ":tracked.txt"), "another conversation")
        self.assertFalse(chat_development.parent(self.workspace).exists())

        _, events = self.turn("direct second", session=SESSION)
        self.assertIn("commit", events[0])
        self.assertEqual(git(self.source, "show", "HEAD:direct.txt"), "direct second")

    def _released_app(self, **folder):
        """Run from a core without Git, with the checkout registered as a work folder."""
        released = self.source.with_name("released")
        released.mkdir()
        (self.source / "tools").mkdir()
        (self.source / "tools" / "chat_development.py").write_text("")
        folders = [{"path": str(self.source), "project": "core", **folder}]
        for name, value in {"APP": released, "work_folders": lambda: folders}.items():
            patcher = patch.object(tasks, name, value)
            patcher.start()
            self.addCleanup(patcher.stop)

    @outside_sandbox
    def test_released_app_commits_in_the_named_checkout(self):
        self._released_app(development=True)
        self.assertEqual(tasks._chat_development_project(), "core")
        _, events = self.turn("direct")
        self.assertEqual(events, [{"k": "development", "commit": git(self.source, "rev-parse", "--short", "HEAD")}])
        self.assertEqual(git(self.source, "show", "HEAD:direct.txt"), "direct")

    @outside_sandbox
    def test_released_app_uses_a_worktree_of_the_named_checkout(self):
        self._released_app(development=True)
        job, events = self.turn("first", development=True)
        self.assertEqual(events, [{"k": "development", "commit": git(Path(job["cwd"]), "rev-parse", "--short", "HEAD")}])
        self.assertEqual(git(self.source, "rev-parse", "HEAD"), self.base)

    @outside_sandbox
    def test_released_app_leaves_an_unnamed_checkout_alone(self):
        self._released_app()
        self.assertIsNone(tasks._chat_development_project())
        job, events = self.turn("first")
        self.assertEqual(events, [])
        self.assertFalse(job["development"])
        self.assertEqual(git(self.source, "rev-parse", "HEAD"), self.base)

    @outside_sandbox
    def test_direct_commit_leaves_existing_changes_uncommitted(self):
        _, events = self.turn("overlap")
        self.assertIn("開始前からの変更", events[0]["error"])
        self.assertEqual(git(self.source, "rev-parse", "HEAD"), self.base)
        self.assertEqual(git(self.source, "show", ":tracked.txt"), "another conversation")

    def test_direct_commit_rechecks_contents_before_committing(self):
        path = self.source / "new.txt"
        path.write_text("base")
        git(self.source, "add", path.name)
        git(self.source, "commit", "--only", "-qm", "add tracked fixture", "--", path.name)
        head = git(self.source, "rev-parse", "HEAD")
        baseline = chat_development.direct_start(self.source)
        path.write_text("reviewed")
        digest = git(self.source, "hash-object", path.name)
        path.write_text("changed later")
        events = [
            {"k": "text", "text": chat_development.DIRECT_PREFIX + json.dumps({path.name: digest})},
            {"k": "done", "ok": True},
        ]
        with self.assertRaisesRegex(ValueError, "コミット直前"):
            chat_development.finish_direct(self.source, baseline, events, stopped=False, exit_code=0)
        self.assertEqual(git(self.source, "rev-parse", "HEAD"), head)
        self.assertEqual(path.read_text(), "changed later")

    def _mixed_fixture(self):
        path = self.source / "mixed.txt"
        lines = [f"line {i}" for i in range(1, 11)]
        path.write_text("\n".join(lines) + "\n")
        git(self.source, "add", path.name)
        git(self.source, "commit", "--only", "-qm", "add mixed fixture", "--", path.name)
        lines[0] = "earlier change"   # 会話の開始前からある未コミットの変更
        path.write_text("\n".join(lines) + "\n")
        return path, lines, chat_development.direct_start(self.source)

    def _finish(self, baseline, path):
        digest = git(self.source, "hash-object", path.name)
        events = [{"k": "text", "text": chat_development.DIRECT_PREFIX + json.dumps({path.name: digest})},
                  {"k": "done", "ok": True}]
        return chat_development.finish_direct(self.source, baseline, events, stopped=False, exit_code=0)

    def test_parallel_screen_changes_commit_independently(self):
        root = Path(__file__).resolve().parents[1]
        names = ["docs/screens/today.md", "docs/screens/chat/approvals.md"]
        for name in names:
            path = self.source / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes((root / name).read_bytes())
        git(self.source, "add", *names)
        git(self.source, "commit", "--only", "-qm", "fixture", "--", *names)
        starts = [chat_development.direct_start(self.source) for _ in names]
        for name in names:
            with (self.source / name).open("a") as stream:
                stream.write("Additional details\n")
        for name, other, start in zip(names, reversed(names), starts):
            digest = git(self.source, "hash-object", name)
            line = chat_development.DIRECT_PREFIX + json.dumps({name: digest})
            events = [{"k": "text", "text": line}, {"k": "done", "ok": True}]
            chat_development.finish_direct(self.source, start, events, stopped=False, exit_code=0, overlap={other})
            self.assertEqual(git(self.source, "diff", "--name-only", "HEAD^", "HEAD"), name)

    def test_direct_commit_takes_only_this_turns_lines_from_a_mixed_file(self):
        path, lines, baseline = self._mixed_fixture()
        lines[8] = "this turn"
        path.write_text("\n".join(lines) + "\n")
        commit = self._finish(baseline, path)
        self.assertEqual(git(self.source, "rev-parse", "--short", "HEAD"), commit)
        committed = git(self.source, "show", "HEAD:mixed.txt").splitlines()
        self.assertEqual((committed[0], committed[8]), ("line 1", "this turn"))
        self.assertEqual(path.read_text().splitlines()[:1], ["earlier change"])
        self.assertEqual(git(self.source, "status", "--porcelain", "--", path.name), "M mixed.txt")
        self.assertIn("+earlier change", git(self.source, "diff", "--", path.name))
        self.assertNotIn("this turn", git(self.source, "diff", "--", path.name))
        self.assertEqual(git(self.source, "show", ":tracked.txt"), "another conversation")

    def test_direct_commit_holds_a_mixed_file_when_the_same_lines_changed(self):
        path, lines, baseline = self._mixed_fixture()
        head = git(self.source, "rev-parse", "HEAD")
        lines[0] = "rewritten by this turn"
        path.write_text("\n".join(lines) + "\n")
        with self.assertRaisesRegex(ValueError, "同じ箇所"):
            self._finish(baseline, path)
        self.assertEqual(git(self.source, "rev-parse", "HEAD"), head)
        self.assertEqual(path.read_text().splitlines()[0], "rewritten by this turn")

    def _events(self, *names):
        files = {n: git(self.source, "hash-object", n) if (self.source / n).exists() else None for n in names}
        return [{"k": "text", "text": chat_development.DIRECT_PREFIX + json.dumps(files)}, {"k": "done", "ok": True}]

    def _job(self, baseline, *names, **extra):
        job = {"cwd": str(self.source), "session": SESSION, "events": self._events(*names), "development_baseline": baseline,
               "activity_started": 1, **extra}
        tasks._chat_commit_development(job, 0)
        return job["events"][-1]

    def _held_turn(self):
        """A turn that edits one tracked file and adds one, refused because another chat edited shared.txt."""
        for name in ("own.txt", "shared.txt"):
            (self.source / name).write_text("base\n")
            git(self.source, "add", name)
            git(self.source, "commit", "--only", "-qm", "fixture", "--", name)
        baseline = chat_development.direct_start(self.source)
        for name in ("own.txt", "shared.txt", "added.txt"):
            (self.source / name).write_text("this chat\n")
        tasks.CHAT_JOBS["other"] = {"cwd": str(self.source), "activity_started": 1, "events": [
            {"k": "tool", "name": "Edit", "path": str(self.source / "shared.txt")}]}
        event = self._job(baseline, "own.txt", "shared.txt", "added.txt")
        tasks.CHAT_JOBS.clear()
        return event

    def test_next_turn_commits_what_was_held(self):
        head = git(self.source, "rev-parse", "HEAD")
        self.assertIn("shared.txt", self._held_turn()["error"])
        self.assertNotEqual(git(self.source, "rev-parse", "HEAD"), head)   # only the fixture commits
        self.assertEqual(git(self.source, "show", "HEAD:own.txt"), "base")

        held = chat_development.load_held(self.workspace, SESSION)
        baseline = chat_development.direct_start(self.source, held)
        self.assertEqual(sorted(baseline[4]), ["added.txt", "own.txt"])
        guidance = chat_development.direct_guidance(held, baseline[4])
        self.assertIn('["added.txt", "own.txt"]', guidance)
        (self.source / "own.txt").write_text("this chat\nsecond turn\n")
        self.assertIn("commit", self._job(baseline, "own.txt", "added.txt"))
        self.assertEqual(git(self.source, "show", "HEAD:own.txt"), "this chat\nsecond turn")
        self.assertEqual(git(self.source, "show", "HEAD:added.txt"), "this chat")
        self.assertEqual(git(self.source, "show", "HEAD:shared.txt"), "base")
        self.assertEqual(git(self.source, "show", ":tracked.txt"), "another conversation")
        self.assertEqual(chat_development.load_held(self.workspace, SESSION), {})

    def test_held_files_changed_by_someone_else_are_not_taken_back(self):
        self._held_turn()
        (self.source / "own.txt").write_text("this chat\nsomeone else\n")
        (self.source / "added.txt").unlink()
        baseline = chat_development.direct_start(self.source, chat_development.load_held(self.workspace, SESSION))
        self.assertEqual(baseline[4], {})
        self.assertEqual(chat_development.direct_guidance({}, baseline[4]), chat_development.DIRECT_GUIDANCE)

    def test_held_again_keeps_the_first_base(self):
        self._held_turn()
        held = chat_development.load_held(self.workspace, SESSION)
        baseline = chat_development.direct_start(self.source, held)
        (self.source / "own.txt").write_text("this chat\nsecond turn\n")
        tasks.CHAT_JOBS["other"] = {"cwd": str(self.source), "activity_started": 1, "events": [
            {"k": "edit", "path": str(self.source / "added.txt")}]}
        self.assertIn("error", self._job(baseline, "own.txt", "added.txt"))
        tasks.CHAT_JOBS.clear()
        again = chat_development.load_held(self.workspace, SESSION)
        self.assertEqual(list(again["files"]), ["own.txt"])
        self.assertEqual(again["files"]["own.txt"]["base"], held["files"]["own.txt"]["base"])
        self.assertIn("commit", self._job(chat_development.direct_start(self.source, again), "own.txt"))
        self.assertEqual(git(self.source, "show", "HEAD:own.txt"), "this chat\nsecond turn")

    def _mixed_held(self):
        path, lines, baseline = self._mixed_fixture()
        lines[8] = "this chat"
        path.write_text("\n".join(lines) + "\n")
        (self.source / "added.txt").write_text("also mine")
        self.assertIn("error", self._job(baseline, path.name, "added.txt", "tracked.txt"))
        held = chat_development.load_held(self.workspace, SESSION)
        self.assertEqual(set(held["files"]), {path.name, "added.txt"})
        return path, lines, held

    def test_repeated_hold_drops_new_conflict_and_keeps_independent_file(self):
        path, lines, held = self._mixed_held()
        baseline = chat_development.direct_start(self.source, held)
        lines[0] = "conflicts with earlier change"
        path.write_text("\n".join(lines) + "\n")
        self.assertIn("同じ箇所", self._job(baseline, path.name, "added.txt")["error"])
        again = chat_development.load_held(self.workspace, SESSION)
        self.assertEqual(list(again["files"]), ["added.txt"])
        next_turn = chat_development.direct_start(self.source, again)
        self.assertIn("commit", self._job(next_turn, "added.txt"))
        self.assertEqual(git(self.source, "show", "HEAD:mixed.txt").splitlines()[0], "line 1")
        self.assertEqual(path.read_text().splitlines()[0], lines[0])
        self.assertEqual(git(self.source, "show", ":tracked.txt"), "another conversation")

    def test_legacy_conflicts_and_empty_changes_are_not_offered(self):
        path, lines, held = self._mixed_held()
        for first in ("conflicting change", "earlier change"):
            lines[0], lines[8] = first, "line 9"
            path.write_text("\n".join(lines) + "\n")
            digest = git(self.source, "hash-object", "-w", path.name)
            held["files"][path.name]["digest"] = digest
            baseline = chat_development.direct_start(self.source, held)
            self.assertEqual(baseline[4], {"added.txt": None})
            self.assertEqual(baseline[3][path.name], digest)

    def test_mixed_success_forgets_only_the_committed_part(self):
        path, lines, held = self._mixed_held()
        self.assertIn("commit", self._job(chat_development.direct_start(self.source, held), path.name))
        self.assertIn("earlier change", git(self.source, "diff", "--", path.name))
        saved = chat_development.load_held(self.workspace, SESSION)
        self.assertEqual(list(saved["files"]), ["added.txt"])
        # Old versions kept a row here, even though applying it again produces HEAD.
        self.assertEqual(chat_development.direct_start(self.source, held)[4], {"added.txt": None})

    def test_no_change_is_not_held_when_another_file_blocks_commit(self):
        path, _, baseline = self._mixed_fixture()
        self.assertIn("error", self._job(baseline, path.name, "tracked.txt"))
        self.assertFalse(chat_development.load_held(self.workspace, SESSION))

    def test_mixed_binary_does_not_prevent_retry_of_other_files(self):
        path = self.source / "image.bin"
        path.write_bytes(b"\0original")
        git(self.source, "add", path.name)
        git(self.source, "commit", "--only", "-qm", "binary fixture", "--", path.name)
        path.write_bytes(b"\0other")
        baseline = chat_development.direct_start(self.source)
        path.write_bytes(b"\0mine")
        (self.source / "new.txt").write_text("mine")
        self.assertIn("error", self._job(baseline, path.name, "new.txt"))
        self.assertEqual(list(chat_development.load_held(self.workspace, SESSION)["files"]), ["new.txt"])

    def test_overlap_invalidates_unreported_hold_on_success(self):
        self._held_turn()
        held = chat_development.load_held(self.workspace, SESSION)
        baseline = chat_development.direct_start(self.source, held)
        tasks.CHAT_JOBS["other"] = {"cwd": str(self.source), "events": [{"k":"edit", "path":"own.txt"}]}
        self.assertIn("commit", self._job(baseline, "added.txt"))
        self.assertFalse(chat_development.load_held(self.workspace, SESSION))
        self.assertEqual(git(self.source, "show", "HEAD:own.txt"), "base")

    def test_held_deletion_requires_the_same_original(self):
        path = self.source / "remove.txt"
        path.write_text("original")
        git(self.source, "add", path.name)
        git(self.source, "commit", "--only", "-qm", "deletion fixture", "--", path.name)
        baseline = chat_development.direct_start(self.source)
        path.unlink()
        self.assertIn("error", self._job(baseline, path.name, "tracked.txt"))
        held = chat_development.load_held(self.workspace, SESSION)
        self.assertIn(path.name, chat_development.direct_start(self.source, held)[4])
        path.write_text("new original")
        git(self.source, "commit", "--only", "-qm", "other change", "--", path.name)
        path.unlink()
        self.assertFalse(chat_development.direct_start(self.source, held)[4])

    def test_change_only_seen_by_another_chats_watcher_does_not_hold(self):
        import codex_edits
        watch = codex_edits.Watch(self.source)
        baseline = chat_development.direct_start(self.source)
        (self.source / "mine.txt").write_text("written by this chat")
        (self.source / "named.txt").write_text("written by the other chat")
        seen = {Path(e["path"]).name: e for e in watch.check([str(self.source / "named.txt")])}
        self.assertTrue(seen["mine.txt"].get("guess"))
        self.assertNotIn("guess", seen["named.txt"])
        tasks.CHAT_JOBS["other"] = {"cwd": str(self.source), "activity_started": 1, "events": list(seen.values())}
        self.assertIn("named.txt", self._job(baseline, "mine.txt", "named.txt")["error"])
        self.assertIn("commit", self._job(baseline, "mine.txt"))


if __name__ == "__main__":
    unittest.main()
