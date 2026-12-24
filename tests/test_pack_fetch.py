"""Fetching one pack folder from GitHub without Git (tools/pack_fetch.py)."""
import hashlib
import io
import json
from pathlib import Path
import sys
import tarfile
import tempfile
import unittest
from unittest import mock
import urllib.error
import urllib.parse

CORE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(CORE / "tools"))
import pack_fetch  # noqa: E402
import packs  # noqa: E402

REF = "a" * 40
FILES = {"pack.yaml": b"id: sample-pack\nname: Sample\nversion: 1\n", "docs/a b#1.txt": b"one\r\ntwo\n", "run.sh": b"#!/bin/sh\n"}
SOURCE = f"https://github.com/owner/repo/tree/{REF}/packs/sample-pack"


def blob_id(body):
    return hashlib.sha1(b"blob %d\0" % len(body) + body).hexdigest()


class GitHub:
    """Stands in for urlopen: serves one repository and records the URLs."""
    def __init__(self, files=FILES, api=200, archive=200, damage=0, extra=(), link=False):
        self.files, self.api, self.archive, self.damage, self.link = files, api, archive, damage, link
        self.extra, self.urls = list(extra), []

    def __call__(self, request, timeout):
        url = request.full_url
        self.urls.append(url)
        host = urllib.parse.urlsplit(url).hostname
        if host == "api.github.com":
            self.fail(url, self.api)
            rows = [{"path": "docs", "mode": "040000", "type": "tree", "sha": "0" * 40}]
            rows += [{"path": k, "mode": "100755" if k == "run.sh" else "100644", "type": "blob", "sha": blob_id(v), "size": len(v)}
                     for k, v in self.files.items()]
            return io.BytesIO(json.dumps({"tree": rows + self.extra, "truncated": False}).encode())
        if host == "raw.githubusercontent.com":
            body = self.files[urllib.parse.unquote(urllib.parse.urlsplit(url).path).split("/packs/sample-pack/")[1]]
            if self.damage:
                self.damage -= 1
                body = body[:-1]
            return io.BytesIO(body)
        self.fail(url, self.archive)
        out = io.BytesIO()
        with tarfile.open(fileobj=out, mode="w:gz") as tar:
            for name, body in {**{f"packs/sample-pack/{k}": v for k, v in self.files.items()}, "packs/other/pack.yaml": b"id: other\n"}.items():
                item = tarfile.TarInfo(f"repo-{REF}/{name}")
                item.size, item.mode = len(body), 0o755 if name.endswith("run.sh") else 0o644
                tar.addfile(item, io.BytesIO(body))
            if self.link:
                item = tarfile.TarInfo(f"repo-{REF}/packs/sample-pack/link")
                item.type, item.linkname = tarfile.SYMTYPE, "/etc/hosts"
                tar.addfile(item)
        return io.BytesIO(out.getvalue())

    @staticmethod
    def fail(url, code):
        if code != 200:
            raise urllib.error.HTTPError(url, code, "", {}, None)

    def hosts(self):
        return {urllib.parse.urlsplit(u).hostname for u in self.urls}


class PackFetch(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        good = self.root / "good"
        for name, body in FILES.items():
            (good / name).parent.mkdir(parents=True, exist_ok=True)
            (good / name).write_bytes(body)
        self.sha = packs.tree_hash(good)

    def fetch(self, server, *, git=None, sha=None):
        """Install path as the catalog uses it; any subprocess would mean Git was started."""
        with mock.patch("urllib.request.urlopen", server), mock.patch("git_runtime.find", return_value=git), \
                mock.patch("subprocess.run", side_effect=AssertionError("Git was started")):
            with packs.Fetched(SOURCE, REF, sha or self.sha) as fx:
                self.assertEqual(fx.id, "sample-pack")
                self.assertEqual(fx.src, SOURCE)
                self.assertTrue((fx.base / "run.sh").stat().st_mode & 0o100)
                self.assertFalse((fx.base / "pack.yaml").stat().st_mode & 0o100)
                return {p.relative_to(fx.base).as_posix(): p.read_bytes() for p in fx.base.rglob("*") if p.is_file()}

    def test_reads_only_the_chosen_folder_without_git(self):
        server = GitHub()
        self.assertEqual(self.fetch(server), FILES)
        self.assertEqual(server.hosts(), {"api.github.com", "raw.githubusercontent.com"})
        self.assertEqual(len(server.urls), 1 + len(FILES))

    def test_uses_the_archive_when_the_api_refuses(self):
        for code in (403, 429, 503):
            server = GitHub(api=code)
            self.assertEqual(self.fetch(server), FILES)
            self.assertEqual(server.hosts(), {"api.github.com", "codeload.github.com"})

    def test_damaged_file_is_read_again_then_replaced_by_the_archive(self):
        once = GitHub(damage=1)
        self.assertEqual(self.fetch(once), FILES)
        self.assertNotIn("codeload.github.com", once.hosts())
        always = GitHub(damage=1000)
        self.assertEqual(self.fetch(always), FILES)
        self.assertIn("codeload.github.com", always.hosts())

    def test_catalog_hash_still_decides(self):
        for server in (GitHub(), GitHub(api=403)):
            with self.assertRaisesRegex(ValueError, "ハッシュ"):
                self.fetch(server, sha="0" * 64)

    def test_links_and_outside_names_are_refused(self):
        blob = {"mode": "100644", "type": "blob", "sha": blob_id(b"x"), "size": 1}
        with self.assertRaises(ValueError):
            self.fetch(GitHub(extra=[{**blob, "mode": "120000", "path": "link"}]))
        with self.assertRaises(ValueError):
            self.fetch(GitHub(api=403, link=True))
        for name in ("../out.txt", "a/../../out.txt", ".git/config", "/out.txt"):
            with self.subTest(name), self.assertRaises(ValueError):
                pack_fetch._write(self.root / "dest", name, b"x", False)
        self.assertFalse((self.root / "out.txt").exists())

    def test_explains_when_nothing_can_be_read_and_git_is_missing(self):
        with self.assertRaisesRegex(ValueError, "見つかりません"):
            self.fetch(GitHub(api=404))
        with self.assertRaisesRegex(ValueError, "取得できませんでした"):
            self.fetch(GitHub(api=403, archive=503))

    def test_private_repository_falls_back_to_git(self):
        with mock.patch.object(packs.Fetched, "_clone", side_effect=ValueError("cloned")) as clone, \
                self.assertRaisesRegex(ValueError, "cloned"):
            self.fetch(GitHub(api=404), git="/opt/git")
        self.assertEqual(clone.call_args.args, ("/opt/git", "owner", "repo", "packs/sample-pack", True))


if __name__ == "__main__":
    unittest.main()
