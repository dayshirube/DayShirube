"""All-bundle checks use isolated Git files and local distribution fixtures only."""
import contextlib
import io
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import core_edits
import pack_release_check as check
import pack_release_trial as trial
import packs
import release


class Bundle(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.app = Path(tmp.name).resolve()
        subprocess.run(["git", "init", "-q", str(self.app)], check=True)
        (self.app / "VERSION").write_text("1.2.0")
        self.feature = self.pack("board", 9, "kind: feature\nroutes: [board]")
        self.kit = self.pack("kit", "0.9.9", "features: [board]")
        self.old = self.dist("previous")

    def pack(self, pid, version, fields=""):
        p = self.app / "packs" / pid
        p.mkdir(exist_ok=True, parents=True)
        (p / "pack.yaml").write_text(f"id: {pid}\nicon: M1 2h3v4z\nversion: {version}\n{fields}\n")
        (p / "CHANGELOG.md").write_text(f"## {version} — 2026-12-21\n\n- Notes\n")
        return p

    def dist(self, name):
        target = self.app / name
        shutil.copytree(self.app / "packs", target / "packs")
        (target / "VERSION").write_text("1.2.0")
        (target / "BUILD.json").write_text('{"version":"1.2.0"}')
        files = {f.relative_to(target).as_posix(): f for f in target.rglob("*") if f.is_file()}
        (target / "MANIFEST.txt").write_text("\n".join([*files, "HASHES.json", "MANIFEST.txt"]))
        (target / "HASHES.json").write_text(core_edits.hashes(files))
        return target

    def run_check(self, **kw):
        return check.check_all(self.app, self.old, **kw)

    def legacy(self, version="1.11.1"):
        # Import a small release into the isolated test repository, without a checkout.
        (self.old / "VERSION").write_text(version)
        (self.old / "HASHES.json").unlink()
        manifest = self.old / "MANIFEST.txt"
        manifest.write_text(manifest.read_text().replace("HASHES.json\n", ""))
        ref = "refs/tags/v" + version
        stream = (f"commit {ref}\ncommitter Test <test@example.org> 1000000000 +0000\n"
                  "data 3\nold\n").encode()
        for name in manifest.read_text().splitlines():
            if name == "VERSION" or name.startswith("packs/"):
                data = (self.old / name).read_bytes()
                stream += f"M 100644 inline {name}\ndata {len(data)}\n".encode() + data + b"\n"
        subprocess.run(["git", "fast-import", "--quiet"], cwd=self.app, input=stream + b"\n", check=True)
        commit = subprocess.check_output(["git", "rev-parse", ref], cwd=self.app, text=True).strip()
        (self.old / "BUILD.json").write_text(json.dumps(dict(version=version, commit=commit[:8])))
        return commit

    def test_verified_legacy_tag_is_read_only_and_shared_by_both_checks(self):
        commit = self.legacy()
        self.assertEqual(self.run_check()["unchanged"], ["board", "kit"])
        self.pack("board", 10, "kind: feature\nroutes: [board, tasks]")
        bundle = self.run_check()
        single = check.check(self.app, self.old, pid="board")
        self.assertEqual(bundle["changed"], ["board"])
        self.assertEqual(single["comparison"], "changed")
        self.assertEqual(single["previous_commit"], commit)
        self.assertEqual(bundle["previous_commit"], commit)
        self.assertFalse((self.old / "HASHES.json").exists())
        self.assertFalse(self.run_check(built=self.old)["built_match"])
        self.pack("new", "1.0.0")
        self.assertEqual(self.run_check()["blocked"], ["new"])
        self.assertEqual(self.run_check(first=["new"])["blocked"], [])

    @unittest.skipIf(os.name == "nt", "requires POSIX executable bits")
    def test_legacy_executable_mode_and_post_validation_change(self):
        self.legacy()
        old = check._distribution(self.old, app=self.app)
        path = self.old / "packs/board/CHANGELOG.md"
        path.chmod(0o755)
        self.assertTrue(self.run_check()["errors"])
        with self.assertRaises(ValueError):
            old.read("board", check._snapshot)
        path.chmod(0o644)
        path.write_text("replacement")
        with self.assertRaises(ValueError):
            old.read("board", check._snapshot)

    def test_legacy_tag_rejects_wrong_commit_and_damaged_tree_even_for_first_release(self):
        commit = self.legacy()
        self.pack("new", "1.0.0")
        root = self.old / "packs/kit"
        def rejected():
            result = self.run_check(first=["new"])
            self.assertTrue(result["errors"])
            self.assertFalse(result["added"])
            self.assertEqual(check.check(self.app, self.old, pid="new", first_release=True)["comparison"], "unknown")
        build = self.old / "BUILD.json"
        original = build.read_text()
        for bad in ("", commit[:8] + "+dirty", "12345678"):
            build.write_text(original.replace(commit[:8], bad))
            rejected()
        build.write_text(original)
        extra = root / "extra"
        extra.touch()
        rejected()
        extra.unlink()
        note = root / "CHANGELOG.md"
        note.write_text("changed")
        rejected()
        note.unlink()
        manifest = self.old / "MANIFEST.txt"
        manifest.write_text(manifest.read_text().replace("packs/kit/CHANGELOG.md\n", ""))
        rejected()

    def test_legacy_requires_a_tag_and_never_replaces_expected_hashes(self):
        self.legacy()
        (self.old / "HASHES.json").write_text("{}")
        self.assertTrue(self.run_check()["errors"])
        (self.old / "HASHES.json").unlink()
        manifest = self.old / "MANIFEST.txt"
        original = manifest.read_text()
        manifest.write_text(original + "\nHASHES.json\n")
        self.assertTrue(self.run_check()["errors"])
        manifest.write_text(original)
        subprocess.run(["git", "update-ref", "-d", "refs/tags/v1.11.1"], cwd=self.app, check=True)
        self.assertTrue(self.run_check()["errors"])

    def test_newer_build_cannot_drop_hashes_even_with_matching_tag(self):
        self.legacy("1.11.2")
        self.assertTrue(self.run_check()["errors"])

    def test_readonly_and_changed_only(self):
        self.assertEqual(self.run_check()["unchanged"], ["board", "kit"])
        self.pack("board", 10, "kind: feature\nroutes: [board, tasks]")
        result = self.run_check(built=self.dist("built"))
        self.assertEqual(result["status"], "review", result)
        self.assertEqual(result["changed"], ["board"])
        self.assertEqual(result["packs"]["board"]["suggested_version"], "10")
        self.assertTrue(result["built_match"])
        self.assertFalse(result["publishable"])
        with patch.object(packs, "APP", self.app), contextlib.redirect_stdout(io.StringIO()) as output:
            self.assertEqual(release.main(["check-packs", "--previous", str(self.old)]), 0)
        self.assertIn("board", output.getvalue())
        self.assertNotIn("kit", output.getvalue())

    def test_only_known_host_modules_are_reviewable(self):
        host = self.pack("browser", "1.0.0", "kind: feature")
        documents = self.pack("documents", "1", "kind: feature")
        for folder in (self.feature, host, documents):
            (folder / "server.py").write_text("raise AssertionError('never run')")
        r = self.run_check(first=["browser", "documents"])["packs"]
        self.assertIn("server.py", " ".join(r["board"]["errors"]))
        self.assertFalse(r["browser"]["errors"])
        self.assertIn("server.py", " ".join(r["browser"]["review"]))
        self.assertFalse(r["documents"]["errors"])
        self.assertIn("server.py", " ".join(r["documents"]["review"]))

    def test_individual_impact_and_cli(self):
        (self.feature / "notes.txt").write_text("changes")
        self.pack("board", 10, "kind: feature\nroutes: [board]")
        self.pack("kit", "0.10.0", "features: [board]\npermissions: [tasks]")
        self.assertEqual(self.run_check()["blocked"], ["board", "kit"])
        args = ["--release", "--previous", str(self.old), "--json"]
        with patch.object(packs, "APP", self.app):
            with contextlib.redirect_stdout(io.StringIO()) as out:
                self.assertEqual(check.cli(["all", *args, "--impact", "kit=feature", "--impact", "board=fix"]), 0)
            result = json.loads(out.getvalue())
            self.assertEqual(result["packs"]["kit"]["changed_fields"], ["permissions"])
            self.assertEqual(result["packs"]["kit"]["suggested_version"], "0.10.0")
            with contextlib.redirect_stdout(io.StringIO()) as out:
                self.assertEqual(check.cli(["board", *args, "--impact", "fix"]), 0)
            self.assertEqual(json.loads(out.getvalue())["pack"], "board")
            with contextlib.redirect_stderr(io.StringIO()), self.assertRaises(SystemExit):
                check.cli(["--all", *args, "--first-release"])

    def test_missing_and_removed_feature(self):
        shutil.rmtree(self.feature)
        result = self.run_check()
        self.assertEqual(result["removed"], ["board"])
        self.assertEqual(set(result["blocked"]), {"board", "kit"})
        self.assertEqual(result["packs"]["board"]["previous_version"], "9")
        self.assertIn("同梱機能", result["packs"]["kit"]["errors"][0])

    def test_new_and_tampered_baseline(self):
        self.pack("new", "0.1.0", "routes: [demo]")
        self.assertEqual(self.run_check()["blocked"], ["new"])
        self.assertEqual(self.run_check(first=["new"])["added"], ["new"])
        self.assertEqual(self.run_check(first=["new"])["blocked"], [])
        self.assertEqual(self.run_check(first=["board", "new"])["blocked"], ["board"])
        (self.old / "packs/board/pack.yaml").write_text("id: board\nversion: 1")
        r = self.run_check(first=["new"])
        self.assertEqual(r["blocked"], ["board"])
        self.assertEqual(r["unchanged"], ["kit"])
        (self.old / "HASHES.json").unlink()
        self.assertEqual(self.run_check(first=["new"])["status"], "blocked")

    def test_skin_and_files(self):
        source = Path(__file__).resolve().parents[1] / "packs/skin-amber/theme.yaml"
        skin = self.pack("paint", "1.0.0", "kind: skin")
        self.assertEqual(self.run_check(first=["paint"])["blocked"], ["paint"])
        shutil.copyfile(source, skin / "theme.yaml")
        self.assertEqual(self.run_check(first=["paint"])["blocked"], [])
        (self.kit / "server.py").write_text("import nonexistent_package")
        (self.kit / "private.key").write_text("local")
        r = self.run_check(impacts={"kit": "fix"}, first=["paint"])
        self.assertTrue(any("private.key" in e for e in r["packs"]["kit"]["errors"]))

    def test_built_replacement_or_extra(self):
        swapped = self.dist("swapped")
        (swapped / "packs/board/pack.yaml").write_text("id: board\nversion: 10")
        self.assertFalse(self.run_check(built=swapped)["built_match"])
        (swapped / "packs/extra").mkdir()
        (swapped / "packs/extra/pack.yaml").write_text("id: extra")
        self.assertEqual(self.run_check(built=swapped)["status"], "blocked")
        self.pack("extra", 1, "routes: [extra]")
        extra = self.dist("extra")
        shutil.rmtree(self.app / "packs/extra")
        r = self.run_check(built=extra)
        self.assertFalse(r["built_match"])
        self.assertEqual(r["status"], "blocked")

    def test_simulated_receipts_and_ambiguous_retry(self):
        r = self.run_check(rehearse=True)
        self.assertEqual(len(r["delivery_trial"]["passed"]), 4)
        with patch.object(trial.TrialDestination, "submit", return_value="received"):
            r = self.run_check(rehearse=True)
        self.assertEqual(r["status"], "blocked")
        self.assertIn("unknown", r["delivery_trial"]["failed"])
