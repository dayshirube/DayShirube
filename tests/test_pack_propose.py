"""Proposing a pack to the official catalog: checks before sending, and the push to the fork plus the pull request,
with local bare Git repositories standing in for GitHub."""
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import yaml
import pack_propose as propose
import pack_publish
import pack_publish_github as github
import packs

ICON = ("data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAAAAACPAi4CAAAAG0lE"
        "QVR4nO3BgQAAAADDoPlT3+AEVQEAAAB8AxBAAAFGOA0dAAAAAElFTkSuQmCC")


def git(folder, *args):
    return subprocess.check_output(["git", "-C", str(folder), *args], stderr=subprocess.PIPE)


class PackPropose(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.ws = self.root / "ws"
        self.source = packs.new_pack(self.ws, "reading-pack")
        manifest = self.source / "pack.yaml"
        manifest.write_text(manifest.read_text().replace('\nicon: ""', '\nicon: "M3 3h18v18H3Z"')
                            .replace('author: ""', 'author: "Example author"')
                            .replace('author_id: ""', 'author_id: "example-dev"\nsharing: open')
                            .replace('author_icon: ""', f'author_icon: "{ICON}"'))

    def test_problems_are_found_before_sending(self):
        candidate = pack_publish.preview(self.ws, "reading-pack")
        manifest = {"version": "9", "listed": False, "scripts": ["a.js"]}
        (candidate["path"] / "tool.py").write_text("print(1)")
        found = "\n".join(propose.problems(candidate["path"], manifest))
        for part in ("listed: false", "scripts", "画面（screens）", "今の版（9）", "Python"):
            self.assertIn(part, found)

    def test_python_is_only_for_the_tools_of_a_skill(self):
        candidate = pack_publish.preview(self.ws, "reading-pack")["path"]
        for rel, refused in (("skills/reading-pack/tool.py", False), ("server.py", True), ("docs/tool.py", True)):
            target = candidate / rel
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text("print(1)")
            found = "\n".join(propose.problems(candidate, {}))
            self.assertEqual(rel in found, refused, rel)
            target.unlink()

    def test_a_line_the_catalog_reviewed_is_let_through_until_it_changes(self):
        candidate = pack_publish.preview(self.ws, "reading-pack")["path"]
        tool = candidate / "skills/reading-pack/tool.py"
        tool.parent.mkdir(parents=True, exist_ok=True)
        entry = {"target": "reading-pack", "file": "skills/reading-pack/tool.py", "what": "秘密を読ませる", "line": 'NAMES = [".env"]', "reason": "names only"}
        refused = lambda pid="reading-pack": "使えない書き方" in "\n".join(propose.problems(candidate, {}, pid))
        for line, items, expected in (('  NAMES = [".env"]', [entry], False), ('NAMES = [".env", ".ssh/"]', [entry], True),
                                      ('NAMES = [".env"]', [{**entry, "target": "other"}], True), ('NAMES = [".env"]', [{**entry, "reason": ""}], True)):
            tool.write_text("x = 1\n" + line + "\n")
            with patch.object(propose, "_upstream_file", return_value=yaml.safe_dump(items).encode()):
                self.assertEqual(refused(), expected, line)
        tool.write_text('NAMES = [".env"]')
        with patch.object(propose, "_upstream_file", side_effect=ValueError("offline")):
            self.assertTrue(refused(), "nothing is let through without the list")
        with patch.object(propose, "_upstream_file", side_effect=AssertionError("not asked")):
            self.assertTrue(refused(""))

    def test_author_icon_must_be_the_64px_one(self):
        candidate = pack_publish.preview(self.ws, "reading-pack")
        for icon, refused in ((ICON, False), ("", False), ("data:image/png;base64,AAAA", True)):
            found = "\n".join(propose.problems(candidate["path"], {"author_icon": icon}))
            self.assertEqual("author_icon" in found, refused, icon[:30])

    def test_previews_carry_the_images_that_will_be_sent(self):
        folder = self.root / "candidate"
        folder.mkdir()
        (folder / "a.png").write_bytes(b"png")
        (folder / "big.png").write_bytes(b"0" * (propose.MAX_FILE + 1))
        (folder / "note.md").write_text("x")
        found = propose.previews(folder, ["a.png", "big.png", "note.md", "missing.png"])
        self.assertEqual(found, {"a.png": "data:image/png;base64,cG5n"})

    def test_only_the_author_in_the_developer_profile_can_propose(self):
        with patch.object(propose.developer_profile, "read", return_value={}):
            self.assertIn("開発者 ID", propose.identity_problems(self.ws, {"author_id": "example-dev"})[0])
        with patch.object(propose.developer_profile, "read", return_value={"id": "example-dev"}):
            self.assertEqual(propose.identity_problems(self.ws, {"author_id": "example-dev"}), [])
            self.assertIn("author_id: example-dev", propose.identity_problems(self.ws, {})[0])
            self.assertIn("受け取った", propose.identity_problems(self.ws, {"author_id": "other-dev"})[0])

    def test_official_name_needs_both_fields_and_a_maintainer(self):
        official = {"author": "DayShirube", "author_id": "dayshirube"}
        with patch.object(propose.developer_profile, "read", return_value={"id": "example-dev"}):
            self.assertEqual(propose.identity_problems(self.ws, official), [])
            self.assertIn("author_id: dayshirube", propose.identity_problems(self.ws, {"author": "DayShirube"})[0])
            self.assertIn("公式の名義", propose.identity_problems(self.ws, {"author": "Day Shirube", "author_id": "example-dev"})[0])
        with patch.object(propose, "_gh", return_value=b""):
            self.assertEqual(propose.official_problems(official, "example"), [])
        with patch.object(propose, "_gh", side_effect=ValueError("404")):
            self.assertIn("管理者", propose.official_problems(official, "example")[0])
            self.assertEqual(propose.official_problems({"author_id": "example-dev"}, "example"), [])

    def test_official_pack_matches_an_older_entry_without_author_id(self):
        with patch.object(propose, "_upstream_file", return_value=b"id: hello\nversion: '1'\nauthor: DayShirube\n"):
            found = propose.conflicts("hello", {"version": "2", "author": "DayShirube", "author_id": "dayshirube"}, "example")
        self.assertEqual(found, [])

    def test_personal_profile_cannot_take_the_official_name(self):
        for req in ({"author": "DayShirube"}, {"author": "x", "id": "dayshirube"}):
            with self.assertRaises(ValueError):
                propose.developer_profile.save(self.ws, req)

    def test_same_id_by_someone_else_or_same_version_is_refused(self):
        there = b"id: reading-pack\nversion: '1'\nauthor_id: other-dev\n"
        with patch.object(propose, "_upstream_file", return_value=there):
            self.assertIn("別の作者", propose.conflicts("reading-pack", {"version": "1", "author_id": "example-dev"}, "example")[0])
            self.assertIn("公開済み", propose.conflicts("reading-pack", {"version": "1", "author_id": "other-dev"}, "example")[0])
            self.assertEqual(propose.conflicts("reading-pack", {"version": "2", "author_id": "other-dev"}, "example"), [])

    def test_propose_pushes_to_the_fork_and_opens_one_pull_request(self):
        upstream, fork, seed = (self.root / name for name in ("upstream", "fork", "seed"))
        for bare in (upstream, fork):
            bare.mkdir()
            git(bare, "init", "--bare", "--initial-branch=main")
        seed.mkdir()
        git(seed, "init", "--initial-branch=main")
        (seed / "README.md").write_text("catalog\n")
        git(seed, "add", ".")
        git(seed, "-c", "user.name=Example", "-c", "user.email=example@example.com", "commit", "-m", "Initial")
        git(seed, "push", str(upstream), "main")
        main = git(upstream, "rev-parse", "main")

        candidate = pack_publish.preview(self.ws, "reading-pack")
        repo = github.Repository("repo-id", propose.OFFICIAL, "main")
        calls = []

        def gh(args, message, *, data=None):
            calls.append((args, data))
            if args[:2] == ["pr", "list"]:
                return json.dumps([{"url": "https://github.com/dayshirube/packs/pull/7", "number": 7,
                                    "headRepositoryOwner": {"login": "example"}}] if len(calls) > 2 else []).encode()
            if args[:2] == ["pr", "create"]:
                return b"https://github.com/dayshirube/packs/pull/7\n"
            raise AssertionError(args)

        profile = {"id": "example-dev", "author": "Example author", "public_icon": ICON, "bio": "", "links": []}
        with patch.object(github, "_repository", return_value=repo), \
                patch.object(github, "_remote_url", return_value=str(upstream)), \
                patch.object(github, "_identity", return_value=("example", "example@example.com")), \
                patch.object(propose, "_upstream_file", return_value=None), \
                patch.object(propose, "_fork", return_value="example/packs"), \
                patch.object(propose, "_fork_url", return_value=str(fork)), \
                patch.object(propose.developer_profile, "read", return_value=profile), \
                patch.object(propose, "_gh", side_effect=gh):
            first = propose.propose(self.ws, "reading-pack", candidate["id"])
            again = propose.propose(self.ws, "reading-pack", candidate["id"])

        self.assertEqual(first["url"], "https://github.com/dayshirube/packs/pull/7")
        self.assertFalse(first["reused"])
        self.assertTrue(again["reused"])
        self.assertEqual(again["commit"], first["commit"], "the same candidate reuses the pushed commit")
        self.assertEqual(git(upstream, "rev-parse", "main"), main, "nothing is pushed to the official catalog")
        branch = "refs/heads/dayshirube/publish/" + candidate["id"]
        files = git(fork, "ls-tree", "-r", "--name-only", branch).decode().split()
        self.assertIn("packs/reading-pack/pack.yaml", files)
        self.assertIn("developers/example-dev.json", files, "the developer page comes with the first proposal")
        created = [c for c in calls if c[0][:2] == ["pr", "create"]]
        self.assertEqual(len(created), 1)
        self.assertIn("example:dayshirube/publish/", " ".join(created[0][0]))
        self.assertIn("reading-pack", created[0][1].decode())
        self.assertEqual(propose.last_proposal(self.ws, "reading-pack")["number"], 7)


if __name__ == "__main__":
    unittest.main()
