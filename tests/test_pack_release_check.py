"""Exercise release comparisons without loading a workspace or publishing anything."""
import contextlib
import io
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import core_edits
import pack_release_check as release
import packs


class ReleaseCheck(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.app = Path(tmp.name).resolve()
        subprocess.run(["git", "init", "-q", str(self.app)], check=True)
        self.pack = self.app / release.PREFIX
        self.pack.mkdir(parents=True)
        (self.app / ".gitignore").write_text("__pycache__/\n")
        (self.pack / "index.html").write_text("<p>Demo</p>")
        self.write_version("0.9.9")
        self.baseline = self.app / "old"
        self.baseline.mkdir()
        (self.baseline / "VERSION").write_text("1.2.3")
        (self.baseline / "BUILD.json").write_text('{"version":"1.2.3"}')
        shutil.copytree(self.pack, self.baseline / release.PREFIX)
        self.seal()

    def write_version(self, version, extra=""):
        (self.pack / "pack.yaml").write_text(
            f'id: bookkeeping\nversion: "{version}"\nicon: M1 2h3v4z\n'
            'screens:\n  - {route: bookkeeping, title: Books, file: index.html}\n' + extra)
        (self.pack / "CHANGELOG.md").write_text(f"## {version} — 2026-12-20\n\n- Update\n")

    def seal(self):
        files = {f.relative_to(self.baseline).as_posix(): f for f in self.baseline.rglob("*")
                 if f.is_file() and f.name not in {"HASHES.json", "MANIFEST.txt"}}
        (self.baseline / "HASHES.json").write_text(core_edits.hashes(files))
        (self.baseline / "MANIFEST.txt").write_text("\n".join([*files, "HASHES.json", "BUILD.json"]))

    def check(self, **kwargs):
        r = release.check(self.app, self.baseline, **kwargs)
        self.assertFalse(r["publishable"])
        self.assertEqual(r["runtime_tests"], "not_run")
        return r

    def test_unchanged_repeated_read_only_and_ignored_files(self):
        cache = self.pack / "__pycache__"
        cache.mkdir()
        (cache / "example.pyc").write_bytes(b"\x00")
        def contents():
            return {p: (p.read_bytes(), p.stat().st_mtime_ns) for p in self.app.rglob("*")
                    if p.is_file() and ".git" not in p.parts}
        before = contents()
        r = self.check()
        self.assertEqual(r["errors"], [])
        self.assertEqual(r["comparison"], "unchanged")
        self.assertEqual(r["file_count"], 3)
        self.assertEqual(r["sha256"], r["previous_sha256"])
        self.assertEqual(self.check(), r)
        self.assertEqual(contents(), before)

    def test_same_version_and_unknown_impact(self):
        (self.pack / "index.html").write_text("changed")
        r = self.check()
        self.assertEqual(r["status"], "blocked")
        self.assertIsNone(r["suggested_version"])
        self.assertIn("--impact", " ".join(r["errors"]))
        r = self.check(impact="fix")
        self.assertEqual(r["suggested_version"], "0.9.10")
        self.assertEqual(r["status"], "blocked")
        self.assertEqual(r["changes"]["modified"], ["index.html"])

    def test_missing_history_empty_note_and_bad_date(self):
        self.write_version("0.9.10")
        (self.pack / "index.html").write_text("changed")
        history = self.pack / "CHANGELOG.md"
        for text in ["", "## 0.9.9\n- Old", "## 0.9.10 — 2026-10-10", "## 0.9.10 — 2026-02-30\n- Fix"]:
            with self.subTest(text=text):
                history.write_text(text)
                self.assertIn("CHANGELOG.md", " ".join(self.check(impact="fix")["errors"]))

    def test_added_screen_is_feature_and_compares_numerically(self):
        self.write_version("0.10.0", "  - {route: assets, title: Assets, file: index.html}\n")
        r = self.check(impact="fix")
        self.assertEqual(r["errors"], [])
        self.assertEqual(r["suggested_version"], "0.10.0")
        self.assertEqual(r["impact"], "feature")

    def test_removed_screen_requires_breaking_change(self):
        self.write_version("0.10.0")
        path = self.pack / "pack.yaml"
        path.write_text(path.read_text().replace("route: bookkeeping", "route: replacement"))
        r = self.check(impact="feature")
        self.assertEqual(r["suggested_version"], "1.0.0")
        self.assertEqual(r["status"], "blocked")

    def test_docs_and_exec_bits(self):
        (self.pack / "README.md").write_text("New help")
        self.assertEqual(self.check()["suggested_version"], "0.9.10")
        self.write_version("0.9.10")
        self.assertEqual(self.check()["errors"], [])
        (self.pack / "index.html").chmod(0o755)
        self.assertIn("index.html", self.check()["changes"]["modified"])

    def test_version_only_downgrade_and_invalid_version(self):
        self.write_version("0.9.10")
        self.assertEqual(self.check()["comparison"], "metadata_only")
        self.write_version("0.8.0")
        (self.pack / "index.html").write_text("changed")
        self.assertEqual(self.check(impact="feature")["status"], "blocked")
        self.write_version("0.9.9-beta")
        self.assertEqual(self.check()["status"], "blocked")

    def test_absence_is_not_proof_of_first_release(self):
        self.assertEqual(release.check(self.app, first_release=True)["status"], "blocked")
        self.assertEqual(self.check(first_release=True)["status"], "blocked")
        (self.baseline / release.PREFIX).rename(self.baseline / "packs/other")
        self.seal()
        self.assertEqual(self.check()["comparison"], "unknown")
        r = self.check(first_release=True)
        self.assertEqual(r["comparison"], "first_release")
        self.assertEqual(r["suggested_version"], "0.9.9")
        self.assertFalse(r["errors"])

    def test_damaged_or_wrong_baseline(self):
        old = self.baseline / release.PREFIX / "pack.yaml"
        old.write_text(old.read_text() + "# changed")
        self.assertEqual(self.check()["comparison"], "unknown")
        old.write_text("id: different\nversion: 0.9.9\n")
        self.seal()
        self.assertEqual(self.check()["comparison"], "unknown")
        (self.baseline / "MANIFEST.txt").unlink()
        self.assertEqual(self.check(first_release=True)["status"], "blocked")

    def test_unsafe_candidate_and_redaction(self):
        fake = "sk-" + "z" * 40
        (self.pack / "notes.md").write_text(fake)
        r = self.check(impact="fix")
        self.assertIn("notes.md", " ".join(r["errors"]))
        self.assertNotIn(fake, json.dumps(r))
        (self.pack / "notes.md").unlink()
        (self.pack / "outside.txt").symlink_to(self.baseline / "VERSION")
        self.assertEqual(self.check(impact="fix")["status"], "blocked")

    def test_changes_require_review(self):
        self.write_version("0.10.0", "permissions: [tasks]\n")
        (self.pack / "rules.md").write_text("Bookkeeping assistant")
        r = self.check(impact="feature")
        self.assertEqual(r["status"], "review")
        self.assertIn("permissions", " ".join(r["review"]))
        self.assertIn("AI", " ".join(r["review"]))

    def test_missing_screen_and_private_files(self):
        (self.pack / "index.html").unlink()
        self.assertEqual(self.check(impact="fix")["status"], "blocked")
        (self.pack / "index.html").write_text("Books")
        (self.pack / "data").mkdir()
        (self.pack / "data/private.json").write_text("{}")
        self.assertIn("private.json", " ".join(self.check(impact="fix")["errors"]))

    def test_cli_does_not_run_candidate_server_or_touch_workspace(self):
        import os
        shutil.copytree(Path(release.__file__).parent, self.app / "tools",
                        ignore=shutil.ignore_patterns("__pycache__"))
        (self.pack / "server.py").write_text("raise SystemExit(99)")
        home = self.app / "unused"
        run = subprocess.run([sys.executable, "-B", str(self.app / "tools/tasks.py"), "pack", "check",
                              "bookkeeping", "--release", "--json", "--previous", str(self.baseline)],
                             env=dict(os.environ, BRIDGE_HOME=str(home)), capture_output=True, text=True)
        self.assertEqual(run.returncode, 1, run.stderr)
        self.assertIn("server.py", " ".join(json.loads(run.stdout)["errors"]))
        self.assertFalse(home.exists())

    def test_cli_json_and_exit_status(self):
        args = ["bookkeeping", "--release", "--json"]
        with patch.object(packs, "APP", self.app):
            for extra, code in [([], 1), (["--previous", str(self.baseline)], 0)]:
                with contextlib.redirect_stdout(io.StringIO()) as out:
                    self.assertEqual(release.cli(args + extra), code)
                self.assertFalse(json.loads(out.getvalue())["publishable"])

    def test_built_files_must_match_and_static_errors_prevent_execution(self):
        self.assertTrue(self.check(built=self.baseline)["built_match"])
        extra = self.baseline / release.PREFIX / "unexpected.txt"
        extra.write_text("unlisted")
        self.assertEqual(self.check(built=self.baseline)["status"], "blocked")
        extra.unlink()
        (self.pack / "index.html").write_text("changed")
        with patch("bookkeeping_rehearsal.run") as run:
            result = self.check(built=self.baseline, rehearse=True)
            self.assertFalse(result["built_match"])
            self.assertEqual(result["runtime_tests"], "not_run")
            self.assertEqual(result["status"], "blocked")
            (self.pack / "index.html").unlink()
            self.assertEqual(self.check(rehearse=True)["runtime_tests"], "not_run")
            run.assert_not_called()


if __name__ == "__main__":
    unittest.main()
