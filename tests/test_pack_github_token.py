"""GitHub pulse reads GitHub with the person's token from the vault, and the pack never sees the token."""
import json
from pathlib import Path
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import pack_github_token as gt  # noqa: E402

FINE = "github_pat_" + "A1" * 30
CLASSIC = "ghp_" + "b2" * 18


class Headers(dict):
    def get(self, key, default=None):
        return super().get(key.lower(), default)


class Fake:
    """Stands in for GitHub: records each call and answers from `pages` (path prefix -> (status, body))."""

    def __init__(self, pages, scopes=""):
        self.pages, self.scopes, self.calls = pages, scopes, []

    def __call__(self, path, token):
        self.calls.append((path, token))
        headers = Headers({"x-ratelimit-limit": "5000" if token else "60", "x-ratelimit-remaining": "4999" if token else "59",
                           "x-ratelimit-reset": "1767300000", "x-ratelimit-resource": "core"})
        if token and self.scopes:
            headers["x-oauth-scopes"] = self.scopes
        for prefix, (code, body) in self.pages.items():
            if path.startswith(prefix):
                return code, headers, json.loads(json.dumps(body))
        return 404, headers, None


class PackGitHubTokenTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.ws = Path(tmp.name)
        pack = self.ws / "packs/github-pulse"
        pack.mkdir(parents=True)
        (pack / "pack.yaml").write_text("id: github-pulse\nname: t\ndescription: t\nversion: '1'\npermissions: [network]\n"
                                        "optional_permissions: [github-token]\nnetwork: [https://api.github.com]\n")
        (self.ws / "data").mkdir()
        (self.ws / "data/packs.yaml").write_text("enabled: [github-pulse]\n")
        gt._public.clear()

    def test_the_token_is_kept_in_the_vault_and_never_returned(self):
        self.assertEqual(gt.handle(self.ws, {"id": gt.PACK, "action": "status"}), {"set": False, "kind": ""})
        answer = gt.handle(self.ws, {"id": gt.PACK, "action": "set", "value": FINE})
        self.assertEqual(answer, {"set": True, "kind": "fine-grained"})
        self.assertNotIn(FINE, json.dumps(answer))
        self.assertFalse((self.ws / "data/pack-store").exists() and FINE in "".join(
            p.read_text(encoding="utf-8", errors="ignore") for p in (self.ws / "data/pack-store").rglob("*") if p.is_file()))
        self.assertEqual(gt.handle(self.ws, {"id": gt.PACK, "action": "delete"}), {"set": False, "kind": ""})

    def test_only_tokens_are_accepted(self):
        for bad in ("", "hello", "sk-" + "x" * 40, FINE + "\nmore"):
            with self.assertRaises(gt.Refused):
                gt.save(self.ws, bad)

    def test_other_packs_and_packs_without_the_permission_cannot_use_it(self):
        with self.assertRaises(gt.Refused):
            gt.handle(self.ws, {"id": "someone-else", "action": "status"})
        (self.ws / "packs/github-pulse/pack.yaml").write_text(
            "id: github-pulse\nname: t\ndescription: t\nversion: '1'\npermissions: [network]\nnetwork: [https://api.github.com]\n")
        with self.assertRaises(gt.Refused):
            gt.handle(self.ws, {"id": gt.PACK, "action": "status"})

    def test_only_the_reads_of_the_pack_are_sent(self):
        for path in ("/user", "/repos/a/b", "/repos/a/b/contents/x", "/search/code?q=secret", "https://evil.example/x",
                     "//evil.example/search/repositories", "/search/repositories?q=x&access_token=y",
                     "/search/issues?q=is:issue", "/search/issues?q=repo:a/b%20org:c", "/search/issues?q=repo:a/b%20repo:c/d",
                     "/repos/../b/releases", "/search/repositories#x"):
            with self.subTest(path=path), self.assertRaises(gt.Refused):
                gt.get(self.ws, path, send=Fake({}))

    def test_without_a_token_it_reads_like_the_frame_did(self):
        fake = Fake({"/search/repositories": (200, {"total_count": 1, "items": [{"full_name": "a/b", "private": False}]})})
        got = gt.get(self.ws, "/search/repositories?q=stars:>10&per_page=5", send=fake)
        self.assertEqual(got["status"], 200)
        self.assertEqual(got["rate"]["limit"], 60)
        self.assertFalse(got["token"])
        self.assertEqual(fake.calls[0][1], "")

    def test_with_a_token_private_results_are_dropped(self):
        gt.save(self.ws, FINE)
        fake = Fake({
            "/search/repositories": (200, {"items": [{"full_name": "a/b", "private": False}, {"full_name": "me/secret", "private": True}]}),
            "/repos/me/secret": (200, {"private": True, "visibility": "private"}),
            "/repos/a/b/releases": (200, [{"tag_name": "v1"}]),
            "/repos/a/b": (200, {"private": False, "visibility": "public"}),
            "/search/issues": (200, {"items": [{"repository_url": "https://api.github.com/repos/a/b"},
                                               {"repository_url": "https://api.github.com/repos/me/secret"}]}),
        })
        got = gt.get(self.ws, "/search/repositories?q=created:>2026-12-01", send=fake)
        self.assertEqual([x["full_name"] for x in got["body"]["items"]], ["a/b"])
        self.assertTrue(got["token"])
        self.assertEqual(got["rate"]["limit"], 5000)
        self.assertEqual(gt.get(self.ws, "/repos/me/secret/releases?per_page=3", send=fake)["body"], None)
        self.assertNotIn(("/repos/me/secret/releases?per_page=3", FINE), fake.calls)
        self.assertEqual(gt.get(self.ws, "/repos/a/b/releases?per_page=3", send=fake)["body"], [{"tag_name": "v1"}])
        issues = gt.get(self.ws, "/search/issues?q=repo:a/b%20created:>2026-12-01&per_page=4", send=fake)
        self.assertEqual(len(issues["body"]["items"]), 1)
        before = len(fake.calls)
        gt.get(self.ws, "/repos/a/b/releases?per_page=3", send=fake)
        self.assertEqual(len(fake.calls), before + 1, "a repository known to be public is not checked again within the hour")

    def test_a_classic_token_that_reads_private_repositories_is_refused(self):
        gt.save(self.ws, CLASSIC)
        with self.assertRaises(gt.Refused):
            gt.get(self.ws, "/search/repositories?q=x", send=Fake({"/search/repositories": (200, {"items": []})}, scopes="repo, gist"))
        got = gt.get(self.ws, "/search/repositories?q=x", send=Fake({"/search/repositories": (200, {"items": []})}, scopes="gist"))
        self.assertEqual(got["status"], 200)

    def test_a_rejected_token_says_so(self):
        gt.save(self.ws, FINE)
        with self.assertRaises(gt.Refused):
            gt.get(self.ws, "/search/repositories?q=x", send=Fake({"/search/repositories": (401, {"message": "Bad credentials"})}))


if __name__ == "__main__":
    unittest.main()
