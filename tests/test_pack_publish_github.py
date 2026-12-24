"""配布候補の GitHub 送信をローカル Git と GitHub メタデータの代替で確かめる。"""
from contextlib import redirect_stdout
from io import StringIO
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import pack_publish
import pack_publish_approval
import pack_publish_github as github
import pack_catalog
import pack_fetch
import packs


class PackPublishGitHub(unittest.TestCase):
    def test_repository_requires_matching_scope_and_existing_default_branch(self):
        meta = {"id": "repo-id", "nameWithOwner": "Example/Packs", "visibility": "PRIVATE",
                "defaultBranchRef": {"name": "main"}, "isEmpty": False, "isArchived": False, "viewerPermission": "WRITE"}
        with patch.object(github, "_github_json", return_value=meta):
            self.assertEqual(github._repository("example/packs", "private").default_branch, "main")
            with self.assertRaisesRegex(ValueError, "公開範囲"):
                github._repository("example/packs", "public")
            meta.update(visibility="PUBLIC", viewerPermission="READ")
            self.assertEqual(github._repository("example/packs", "public", write=False).default_branch, "main")
            meta["isEmpty"] = True
            with self.assertRaisesRegex(ValueError, "既定ブランチ"):
                github._repository("example/packs", "public", write=False)

    def test_submit_preserves_raw_bytes_and_reuses_sent_commit(self):
        def git(folder, *args):
            return subprocess.check_output(["git", "-C", str(folder), *args], stderr=subprocess.PIPE)

        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            remote, seed, ws = (root / name for name in ("remote", "seed", "ws"))
            remote.mkdir()
            seed.mkdir()
            git(remote, "init", "--bare", "--initial-branch=main")
            git(seed, "init", "--initial-branch=main")
            (seed / ".gitattributes").write_text("*.md text eol=crlf\n")
            before = seed / "packs" / "reading-pack"
            before.mkdir(parents=True)
            (before / "stale.txt").write_text("older pack")
            (seed / "keep.txt").write_text("untouched")
            git(seed, "add", ".")
            git(seed, "-c", "user.name=Example", "-c", "user.email=example@example.com", "commit", "-m", "Initial")
            git(seed, "push", str(remote), "main")
            original_main = git(remote, "rev-parse", "main")

            source = packs.new_pack(ws, "reading-pack")
            manifest = source / "pack.yaml"
            icon = ("data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAAAAACPAi4CAAAAG0lE"
                    "QVR4nO3BgQAAAADDoPlT3+AEVQEAAAB8AxBAAAFGOA0dAAAAAElFTkSuQmCC")
            manifest.write_text(manifest.read_text().replace('\nicon: ""', '\nicon: "M3 3h18v18H3Z"')
                                .replace('author: ""', 'author: "Example author"')
                                .replace('author_id: ""', 'author_id: "example-dev"')
                                .replace('author_icon: ""', f'author_icon: "{icon}"'))
            exact = b"# Reading list\n\nPack text.\n"
            (source / "README.md").write_bytes(exact)
            candidate = pack_publish.preview(ws, "reading-pack")
            args = (ws, "reading-pack", candidate["id"], "example/packs", "private")
            actual = github.Repository("repo-id", "Example/Packs", "main")
            with patch.object(github, "_repository", return_value=actual) as check, \
                    patch.object(github, "_remote_url", return_value=str(remote)), \
                    patch.object(github, "_identity", return_value=("Example", "example@example.com")):
                with self.assertRaisesRegex(ValueError, "承認記録がありません"):
                    github.submit(*args)
                check.assert_not_called()
                pack_publish_approval.approve(*args)
                with patch.object(github, "_repository", side_effect=[actual, ValueError("公開範囲が一致しません")]):
                    with self.assertRaisesRegex(ValueError, "公開範囲"):
                        github.submit(*args)
                self.assertEqual(git(remote, "for-each-ref", "refs/heads/dayshirube"), b"")
                sent = github.submit(*args)
                output = StringIO()
                with redirect_stdout(output):
                    self.assertEqual(pack_publish.cli(ws, ["reading-pack", "--submit", candidate["id"], "--to",
                                                          "example/packs", "--visibility", "private"]), 0)

            self.assertEqual(git(remote, "rev-parse", "main"), original_main)
            self.assertEqual(git(remote, "show", f"{sent['commit']}:packs/reading-pack/README.md"), exact)
            self.assertEqual(git(remote, "show", f"{sent['commit']}:keep.txt"), b"untouched")
            digest = git(remote, "rev-parse", sent["branch"]).decode().strip()
            self.assertEqual(digest, sent["commit"])
            self.assertNotIn(b"stale.txt", git(remote, "ls-tree", "-r", sent["commit"]))
            self.assertFalse(sent["reused"])
            self.assertIn("送信済みのコミットを照合しました", output.getvalue())
            self.assertIn(sent["commit"], output.getvalue())

            public_args = (*args[:-1], "public")
            pack_publish_approval.approve(*public_args)
            with patch.object(github, "_repository", return_value=actual), patch.object(github, "_remote_url", return_value=str(remote)):
                with self.assertRaisesRegex(ValueError, "公開リポジトリ"):
                    github.catalog_entry(*args)
                with self.assertRaisesRegex(ValueError, "コミットの配布ファイル"):
                    github.catalog_entry(*public_args)
                # Simulate accepting the work branch on GitHub, then deleting it.
                git(remote, "update-ref", "refs/heads/main", sent["commit"])
                git(remote, "update-ref", "-d", "refs/heads/" + sent["branch"])
                output = StringIO()
                with redirect_stdout(output):
                    self.assertEqual(pack_publish.cli(ws, ["reading-pack", "--catalog-entry", candidate["id"], "--to",
                                                          "example/packs", "--visibility", "public"]), 0)
            entry = json.loads(output.getvalue())
            self.assertEqual(entry["ref"], sent["commit"])
            self.assertEqual(entry["sha256"], candidate["sha256"])
            self.assertEqual(entry["source"], f"https://github.com/Example/Packs/tree/{sent['commit']}/packs/reading-pack")
            self.assertEqual((entry["author"], entry["author_id"], entry["author_icon"], entry["version"]),
                             ("Example author", "example-dev", icon, "0.1.0"))

            # The checkout adds CRLF, and main then advances. Import must use the older raw bytes.
            git(seed, "fetch", str(remote), "main")
            git(seed, "reset", "--hard", "FETCH_HEAD")
            self.assertEqual((seed / "packs" / "reading-pack" / "README.md").read_bytes(), exact.replace(b"\n", b"\r\n"))
            (seed / "packs" / "reading-pack" / "README.md").write_bytes(b"# Next version\n")
            current_manifest = seed / "packs" / "reading-pack" / "pack.yaml"
            current_manifest.write_text(current_manifest.read_text().replace('version: "0.1.0"', 'version: "0.1.1"'))
            git(seed, "add", ".")
            git(seed, "-c", "user.name=Example", "-c", "user.email=example@example.com", "commit", "-m", "Next version")
            git(seed, "push", str(remote), "main")
            install_ws = root / "install"
            catalog = root / "catalog.json"
            catalog.write_text(json.dumps({"name": "Example", "packs": [entry]}))
            pack_catalog.set_catalogs(install_ws, [str(catalog)])
            env = {"GIT_CONFIG_COUNT": "1", "GIT_CONFIG_KEY_0": f"url.{remote.as_uri()}.insteadOf",
                   "GIT_CONFIG_VALUE_0": "https://github.com/Example/Packs.git"}
            # The stand-in repository is only reachable through Git, so this also covers the Git fallback.
            with patch.dict(os.environ, env), \
                    patch("pack_fetch.download", side_effect=pack_fetch.FetchError("offline")):
                installed = pack_catalog.add_from_catalog(install_ws, "reading-pack")
            self.assertEqual(installed["source"], entry["source"])
            self.assertEqual(installed["author_icon"], icon)
            self.assertEqual(installed["version"], "0.1.0")
            installed_folder = install_ws / "packs" / "reading-pack"
            self.assertEqual((installed_folder / "README.md").read_bytes(), exact)
            self.assertIn("source_ref: " + sent["commit"], (installed_folder / "pack.yaml").read_text())
