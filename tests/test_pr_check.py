"""Before other people are asked to review: tools/pr_check.py against a real remote in a temporary folder."""
import contextlib
import io
import os
import shutil
import site
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
sys.path.insert(0, str(Path(__file__).resolve().parent))
import chat_outside
import pr_check


class PrCheckTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        """One remote with two clones, copied for each test. The addresses are relative, so a copy uses its own remote."""
        tmp = tempfile.TemporaryDirectory()
        cls.addClassCleanup(tmp.cleanup)
        cls.model = Path(tmp.name).resolve() / "model"
        cls.model.mkdir()
        top, other = cls.model / "infra", cls.model / "teammate"
        cls.git(cls.model, "init", "-q", "--bare", "-b", "main", "remote.git")
        cls.git(cls.model, "clone", "-q", "remote.git", "teammate")
        cls.commit(other, {"main.tf": "a\nb\nc\nd\ne\nf\ng\nh\n", "vars.tf": "one\n"}, "first", "main")
        cls.git(cls.model, "clone", "-q", "remote.git", "infra")
        for folder in (top, other):
            cls.git(folder, "remote", "set-url", "origin", "../remote.git")
        cls.git(top, "checkout", "-q", "-b", "feature")
        cls.commit(top, {"main.tf": "a changed\nb\nc\nd\ne\nf\ng\nh\n"}, "Change the first line")

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve() / "case"
        shutil.copytree(self.model, self.root)
        self.gen = self.root / "workspace" / ".bridge"
        self.top, self.other = self.root / "infra", self.root / "teammate"

    @staticmethod
    def git(folder, *args):
        return subprocess.run(["git", "-C", str(folder), "-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false",
                               *args], check=True, capture_output=True, text=True).stdout.strip()

    @classmethod
    def commit(cls, folder, files, subject, push=None):
        for name, text in files.items():
            (folder / name).parent.mkdir(parents=True, exist_ok=True)
            (folder / name).write_text(text)
        cls.git(folder, "add", ".")
        cls.git(folder, "commit", "-q", "-m", subject)
        if push:
            cls.git(folder, "push", "-q", "origin", f"HEAD:{push}")

    def kinds(self, **kw):
        return [p["k"] for p in pr_check.check(self.top, **kw)["problems"]]

    def cli(self, *args):
        with contextlib.redirect_stdout(io.StringIO()) as out:
            code = pr_check.cli(self.gen, [str(self.top), *args])
        return code, out.getvalue()

    # ---- check ----
    def test_a_finished_branch_has_no_problems(self):
        res = pr_check.check(self.top)
        self.assertTrue(res["ok"], res["problems"])
        self.assertEqual((res["base"], res["branch"], res["ahead"], res["behind"]), ("main", "feature", 1, 0))
        self.assertEqual(res["files"], [{"rel": "main.tf", "st": "M", "add": 1, "del": 1}])

    def test_new_commits_in_the_base_branch_are_fetched_and_named(self):
        self.commit(self.other, {"vars.tf": "two\n"}, "Teammate change", "main")
        res = pr_check.check(self.top)
        self.assertEqual([p["k"] for p in res["problems"]], ["behind"])
        self.assertIn("Teammate change", res["missing"][0])
        self.assertEqual([f["rel"] for f in res["files"]], ["main.tf"])   # the teammate's file is not part of the pull request

    def test_conflicts_and_shared_files(self):
        self.commit(self.other, {"main.tf": "a\nb\nc\nd\ne\nf\ng\nh changed\n"}, "Other end of the file", "main")
        res = pr_check.check(self.top)
        self.assertEqual([p["k"] for p in res["problems"]], ["behind"])
        self.assertTrue(any("main.tf" in n for n in res["notes"]))
        self.commit(self.other, {"main.tf": "a by a teammate\nb\nc\nd\ne\nf\ng\nh\n"}, "Same line", "main")
        res = pr_check.check(self.top)
        self.assertEqual([p["k"] for p in res["problems"]], ["conflict", "behind"])
        self.assertEqual(res["problems"][0]["files"], ["main.tf"])
        self.assertEqual(self.git(self.top, "status", "--porcelain"), "")   # looking changes nothing

    def test_an_old_git_says_that_conflicts_are_unknown(self):
        self.commit(self.other, {"vars.tf": "two\n"}, "Teammate change", "main")
        with patch.object(pr_check, "_conflicts", return_value=None):
            res = pr_check.check(self.top)
        self.assertEqual([p["k"] for p in res["problems"]], ["behind"])
        self.assertTrue(any("2.38" in n for n in res["notes"]))

    def test_left_out_changes(self):
        (self.top / "vars.tf").write_text("edited\n")
        (self.top / "new.tf").write_text("x\n")
        res = pr_check.check(self.top)
        self.assertEqual([(p["k"], p["files"]) for p in res["problems"]], [("uncommitted", ["vars.tf"])])
        self.assertTrue(any("new.tf" in n for n in res["notes"]))

    def test_markers_and_new_secret_files(self):
        self.commit(self.top, {"notes.tf": "<<<<<<< HEAD\na\n=======\nb\n>>>>>>> main\n", "env/dev.tfvars": "size = 1\n",
                               "server.pem": "x\n", ".env.example": "A=\n"}, "More")
        res = pr_check.check(self.top)
        self.assertEqual({p["k"]: p["files"] for p in res["problems"]}, {"marker": ["notes.tf"], "secret": ["server.pem"]})
        self.assertTrue(any("env/dev.tfvars" in n for n in res["notes"]))

    def test_changing_a_variable_file_that_is_already_shared_is_fine(self):
        self.commit(self.other, {"dev.tfvars": "size = 1\n"}, "Variables", "main")
        self.git(self.top, "pull", "-q", "--no-rebase", "origin", "main")
        self.commit(self.top, {"dev.tfvars": "size = 2\n"}, "Bigger")
        res = pr_check.check(self.top)
        self.assertEqual((res["problems"], res["notes"]), ([], []))

    def test_wrong_branch_and_nothing_to_send(self):
        self.git(self.top, "checkout", "-q", "main")
        self.assertEqual(self.kinds(), ["branch"])
        self.git(self.top, "checkout", "-q", "-b", "empty")
        self.assertEqual(self.kinds(), ["empty"])
        self.git(self.top, "checkout", "-q", "--detach")
        self.assertEqual(self.kinds(), ["branch"])

    def test_another_base_branch(self):
        self.git(self.other, "checkout", "-q", "-b", "develop")
        self.commit(self.other, {"vars.tf": "develop\n"}, "Only in develop", "develop")
        self.assertEqual(self.kinds(), [])
        self.assertEqual(self.kinds(base="develop"), ["behind"])
        for bad in ("--upload-pack=x", "a..b", "no-such-branch"):
            with self.subTest(bad), self.assertRaises(ValueError):
                pr_check.check(self.top, bad)

    def test_an_unreachable_remote_is_a_problem_because_the_rest_may_be_old(self):
        self.git(self.top, "remote", "set-url", "origin", str(self.root / "gone.git"))
        self.assertEqual(self.kinds(), ["stale"])

    def test_the_address_in_a_fetch_error_loses_its_password(self):
        failed = subprocess.CompletedProcess([], 128, b"", b"fatal: unable to access 'https://user:hidden@git.example/x.git/'\n")
        with patch.object(pr_check.subprocess, "run", return_value=failed):
            self.assertNotIn("hidden", pr_check._fetch(self.top, "origin", "main"))

    # ---- gate ----
    def test_the_gate_waits_for_a_check_of_this_commit(self):
        ask = lambda command="gh pr create --fill", cwd=None: pr_check.gate(self.gen, command, str(cwd or self.top))
        self.assertIn("pr-check", ask())
        self.assertEqual(self.cli()[0], 0)
        self.assertIsNone(ask())
        self.assertIsNone(ask(f'cd "{self.top}" && gh pr create --fill', self.root))
        self.assertIn("--base develop", ask("gh pr create --base develop"))      # checked against another branch
        self.commit(self.top, {"vars.tf": "later\n"}, "One more")
        self.assertIn("pr-check", ask())
        self.cli()
        with patch.object(pr_check.time, "time", return_value=time.time() + pr_check.VALID_SECONDS + 60):
            self.assertIn("pr-check", ask())

    def test_the_gate_names_what_is_left_until_the_person_accepts_it(self):
        self.commit(self.other, {"vars.tf": "two\n"}, "Teammate change", "main")
        code, text = self.cli()
        self.assertEqual(code, 1)
        self.assertIn("✗", text)
        self.assertIn("取り込んでいません", pr_check.gate(self.gen, "gh pr ready 12", str(self.top)))
        self.assertEqual(self.cli("--accept", "Release window")[0], 0)
        self.assertIsNone(pr_check.gate(self.gen, "gh pr ready 12", str(self.top)))

    def test_the_gate_leaves_everything_else_alone(self):
        for command in ("gh pr view 12", "gh pr create --help", "gh pr create --draft --fill", "gh pr list", "git push origin feature",
                        "echo 'gh pr create'", "grep -rn 'gh pr create' docs", "ls"):
            with self.subTest(command):
                self.assertIsNone(pr_check.gate(self.gen, command, str(self.top)))
        self.assertIsNone(pr_check.gate(self.gen, "gh pr create", str(self.root)))    # not a repository
        self.assertIsNotNone(pr_check.gate(self.gen, "gh pr create --draft --fill && gh pr ready", str(self.top)))

    def test_a_commit_in_the_same_command_would_slip_past_the_check(self):
        self.cli()
        self.assertIn("別のコマンド", pr_check.gate(self.gen, "git commit -am x && git push && gh pr create --fill", str(self.top)))
        self.assertIsNone(pr_check.gate(self.gen, "git push -u origin feature && gh pr create --fill", str(self.top)))

    def test_the_gate_runs_no_git(self):
        with patch.object(pr_check.subprocess, "run", side_effect=AssertionError("Git was started")):
            self.assertIn("pr-check", pr_check.gate(self.gen, "gh pr create", str(self.top)))

    def test_a_failure_in_the_gate_does_not_block(self):
        with patch.object(pr_check, "_request", side_effect=RuntimeError):
            self.assertIsNone(pr_check.gate(self.gen, "gh pr create", str(self.top)))

    def test_head_is_read_from_files(self):
        head = self.git(self.top, "rev-parse", "HEAD")
        self.assertEqual(pr_check.head_of(self.top), (self.top, head))
        self.git(self.top, "pack-refs", "--all")
        (self.top / "sub").mkdir()
        self.assertEqual(pr_check.head_of(self.top / "sub"), (self.top, head))
        tree = self.root / "tree"
        self.git(self.top, "worktree", "add", "-q", "-b", "side", str(tree))
        self.commit(tree, {"side.tf": "x\n"}, "Side")
        self.assertEqual(pr_check.head_of(tree), (tree, self.git(tree, "rev-parse", "HEAD")))
        self.git(tree, "checkout", "-q", "--detach")
        self.assertEqual(pr_check.head_of(tree), (tree, self.git(tree, "rev-parse", "HEAD")))
        self.assertIsNone(pr_check.head_of(self.root))

    def test_a_chat_is_stopped_before_it_creates_the_pull_request(self):
        guard = chat_outside.Guard(self.gen.parent, lambda: "t1", lambda _: None, can_allow=True, outside=False)
        event = {"session_id": "native", "cwd": str(self.top), "tool_name": "Bash", "tool_input": {"command": "gh pr create --fill"}}
        out = guard.hook(event)["hookSpecificOutput"]
        self.assertEqual(out["permissionDecision"], "deny")
        self.assertIn("pr-check", out["permissionDecisionReason"])
        self.cli()
        self.assertEqual(guard.hook(event), {})

    @unittest.skipUnless(os.environ.get("DAYSHIRUBE_CLAUDE_E2E") and shutil.which("claude"), "set DAYSHIRUBE_CLAUDE_E2E")
    def test_installed_claude(self):
        """The installed Claude Code, a stand-in for the API and a stand-in for gh: stopped, checked, then let through."""
        import json
        import chat_approve
        import claude_stdio
        from test_journal_owner_claude import api
        marker, fake = self.root / "created", self.root / "bin"
        fake.mkdir()
        (fake / "gh").write_text(f"#!/bin/sh\necho \"$@\" >> '{marker}'\n")
        (fake / "gh").chmod(0o755)
        tool = Path(pr_check.__file__).with_name("tasks.py")
        run = lambda command: ("Bash", {"command": command, "description": "x"})
        calls = [run("gh pr create --title early"), run(f"{sys.executable} {tool} pr-check {self.top}"), run("gh pr create --title checked")]
        results = []
        server = api(calls, results)
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        shutil.copytree(tool.parents[1] / "template" / "workspace", self.gen.parent, dirs_exist_ok=True)
        guard = chat_outside.Guard(self.gen.parent, lambda: "t1", lambda _: None, can_allow=True, outside=False)
        approvals = chat_approve.Approvals(lambda _: None)
        approvals.outside = guard
        token, env = chat_approve.watch_outside(guard)
        self.addCleanup(chat_approve.unwatch_outside, token)
        args, more = approvals.launch_options()
        self.addCleanup(approvals.close)
        env = {"HOME": str(self.root), "PATH": f"{fake}:{os.environ['PATH']}", "TMPDIR": str(self.root), "ANTHROPIC_API_KEY": "sk-fake",
               "BRIDGE_HOME": str(self.gen.parent), "PYTHONUSERBASE": site.getuserbase(), "CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC": "1",
               "ANTHROPIC_BASE_URL": f"http://127.0.0.1:{server.server_port}", **env, **more}
        done = claude_stdio.run([shutil.which("claude"), "-p", "--model", os.environ.get("DAYSHIRUBE_CLAUDE_E2E_MODEL", "claude-sonnet-5-5"),
                                 "--permission-mode", "default", "--allowedTools", "Bash", "--settings", json.dumps(chat_outside.settings(self.gen.parent)),
                                 *args], approvals, cwd=self.top, env=env, timeout=120)
        detail = done.stdout[-1500:] + done.stderr[-1500:] + json.dumps(results, ensure_ascii=False)[:4000]
        self.assertEqual(len(results), len(calls), detail)
        self.assertIn("pr-check", str(results[0].get("content")), detail)
        self.assertTrue(results[0].get("is_error"), detail)
        self.assertEqual(marker.read_text().splitlines(), ["pr create --title checked"], detail)

    # ---- code screen ----
    def test_the_screen_shows_every_commit_of_the_branch_without_fetching(self):
        self.commit(self.top, {"vars.tf": "two\n"}, "Second commit")
        self.git(self.top, "mv", "main.tf", "network.tf")
        self.git(self.top, "commit", "-q", "-m", "Rename")
        self.commit(self.other, {"vars.tf": "teammate\n"}, "Teammate change", "main")
        res = pr_check.view(self.top / "vars.tf")
        self.assertEqual((res["base"], res["branch"], res["ahead"], res["behind"], res["fetched"]), ("main", "feature", 3, 0, None))
        self.assertEqual([(f["rel"], f["st"], f["old_rel"]) for f in res["files"]], [("network.tf", "R", "main.tf"), ("vars.tf", "M", None)])
        file = pr_check.file_between(self.top, res["from"], res["to"], "network.tf", "main.tf")
        self.assertEqual((file["old"].splitlines()[0], file["new"].splitlines()[0]), ("a", "a changed"))
        pr_check.check(self.top)
        res = pr_check.view(self.top)
        self.assertEqual((res["behind"], res["conflicts"]), (1, ["vars.tf"]))
        self.assertTrue(res["fetched"])

    def test_the_screen_outside_a_repository_and_without_a_base(self):
        self.assertIsNone(pr_check.view(self.root)["repo"])
        lone = self.root / "lone"
        lone.mkdir()
        self.git(lone, "init", "-q", "-b", "work")
        self.assertIsNone(pr_check.view(lone)["base"])
        self.commit(lone, {"a.tf": "x\n"}, "first")
        self.assertIsNone(pr_check.view(lone)["base"])


if __name__ == "__main__":
    unittest.main()
