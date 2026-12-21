"""Workspace registration must not trigger the macOS developer tools installer."""
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import setup
import codeview


@unittest.skipIf(sys.platform == "win32", "POSIX paths and symlinks")
class WorkspaceGitTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.ws = Path(tmp.name)
        platform = mock.patch.object(setup.sys, "platform", "darwin")
        self.addCleanup(platform.stop)
        platform.start()

    def register(self, git, developer=None):
        calls = []

        def run(argv, **kwargs):
            if argv[0] == "/usr/bin/xcode-select":
                return subprocess.CompletedProcess(argv, int(not developer), stdout=str(developer or "") + "\n")
            calls.append(argv)
            return subprocess.CompletedProcess(argv, 0)

        with mock.patch.object(setup.shutil, "which", return_value=git), mock.patch.object(setup.subprocess, "run", run):
            changes = setup._register_workspace(self.ws, make_default=False)
        self.assertEqual(bool(changes), bool(calls))
        return calls

    def test_no_tools(self):
        self.assertEqual(self.register("/usr/bin/git"), [])

    def test_alias_without_tools(self):
        alias = self.ws / "git"
        alias.symlink_to("/usr/bin/git")
        self.assertEqual(self.register(str(alias)), [])

    def test_documents_do_not_launch_the_stub_for_a_plain_folder(self):
        unavailable = subprocess.CompletedProcess([], 1, stdout="")
        with mock.patch("shutil.which", return_value="/usr/bin/git"), mock.patch(
            "subprocess.run", return_value=unavailable
        ) as run:
            self.assertEqual(codeview.status_map(self.ws), {})
        run.assert_called_once()
        self.assertEqual(run.call_args.args[0], ["/usr/bin/xcode-select", "-p"])

    def test_missing_git_in_selected_directory(self):
        self.assertEqual(self.register("/usr/bin/git", self.ws), [])

    def test_installed_tools(self):
        git = self.ws / "usr/bin/git"
        git.parent.mkdir(parents=True)
        git.touch(mode=0o755)
        self.assertEqual(self.register("/usr/bin/git", self.ws), [[str(git.resolve()), "init", "-q", str(self.ws)]])

    def test_selected_git_linking_to_the_stub_is_unavailable(self):
        git = self.ws / "usr/bin/git"
        git.parent.mkdir(parents=True)
        git.symlink_to("/usr/bin/git")
        self.assertEqual(self.register("/usr/bin/git", self.ws), [])

    def test_independent_git(self):
        git = str(self.ws / "custom/git")
        self.assertEqual(self.register(git), [[git, "init", "-q", str(self.ws)]])

    def test_selection_timeout(self):
        with mock.patch.object(setup.shutil, "which", return_value="/usr/bin/git"), mock.patch.object(
            setup.subprocess, "run", side_effect=subprocess.TimeoutExpired("xcode-select", 5)
        ) as run:
            self.assertEqual(setup._register_workspace(self.ws, make_default=False), [])
            self.assertEqual([call.args[0] for call in run.call_args_list], [["/usr/bin/xcode-select", "-p"]])

    def test_existing_workspace_or_no_git(self):
        self.assertEqual(self.register(None), [])
        (self.ws / ".git").mkdir()
        self.assertEqual(self.register("/usr/bin/git", self.ws), [])


class BookkeepingIgnoreTest(unittest.TestCase):
    def test_new_workspace_keeps_evidence_out_of_git(self):
        # The bookkeeping pack is bundled; its evidence backup refuses to run until these paths are ignored
        with tempfile.TemporaryDirectory() as tmp:
            ws = Path(tmp)
            (ws / ".gitignore").write_text("/data/receipts/\n", encoding="utf-8")
            setup.ensure_gitignore(ws)
            setup.ensure_gitignore(ws)
            lines = (ws / ".gitignore").read_text(encoding="utf-8").splitlines()
            for path in ("/data/receipts/", "/data/docs/事業/証憑/", "/data/pack-store/bookkeeping/group-evidence/",
                         "/data/bookkeeping-intake/", "/.bookkeeping-local/"):
                self.assertEqual(lines.count(path), 1, path)
            self.assertNotIn("data/receipt-backups", "\n".join(lines))   # the encrypted backup itself stays in Git
