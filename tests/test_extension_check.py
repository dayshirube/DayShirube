"""Customizations after an app update: names that disappeared, old API versions, and files edited inside the core."""
import json
from pathlib import Path
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

CORE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(CORE / "tools"))
import core_edits  # noqa: E402
import extension_check  # noqa: E402
import extensions  # noqa: E402


def put(root: Path, files: dict[str, str]) -> None:
    for name, text in files.items():
        path = root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")


class Base(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.ws = self.root / "workspace"
        self.ws.mkdir()


class ExtensionCheckTest(Base):
    def setUp(self):
        super().setUp()
        self.old, self.new = self.root / "old", self.root / "new"
        put(self.old, {"main.js": 'const x = 1;\nfunction askOk() {}\nel.innerHTML = `<b class="cal-wrap" data-frame="1">`;', "a.css": ":root { --glow: red; }"})
        put(self.new, {"main.js": "const x = 1;", "a.css": ":root { --ink: red; }"})
        put(self.ws / "extensions/look", {
            "extension.yaml": "id: look\nname: Look\nstyles: [style.css]\n",
            "style.css": "/* .gone-long-ago */ @media (width > 1px) { .cal-wrap .my-own { color: var(--glow); } }",
            "main.js": 'function mine() {}\nmine(); askOk("x");\ndocument.querySelector("i[data-frame]"); fetch("https://example.com");',
            "api.py": 'def handle(req, ctx):\n    b = ctx["bridge"]\n    b.kept()\n    return {"x": ctx["bridge"].removed()}\n'})
        self.bridge = SimpleNamespace(kept=1, removed=1)

    def check(self, app, version, bridge=None):
        return extension_check.check(self.ws, app, version, bridge or self.bridge)

    def test_reports_only_core_names_that_disappeared_until_seen(self):
        self.assertEqual(self.check(self.old, "1.0.0"), {"from": None, "to": "1.0.0", "items": []})
        found = self.check(self.new, "1.1.0", SimpleNamespace(kept=1))
        self.assertEqual(found["from"], "1.0.0")
        self.assertEqual(found["items"], [{"id": "look", "missing": ["--glow", "askOk()", "cal-wrap", "data-frame", "removed()"]}])
        self.assertEqual(self.check(self.new, "1.1.0")["from"], "1.0.0")   # still there on the next start
        extension_check.mark_seen(self.ws, self.new, "1.1.0")
        self.assertEqual(self.check(self.new, "1.1.0"), {"from": None, "to": "1.1.0", "items": []})

    def test_a_name_the_person_already_removed_is_not_reported(self):
        self.check(self.old, "1.0.0")
        (self.ws / "extensions/look/style.css").write_text("", encoding="utf-8")
        (self.ws / "extensions/look/main.js").write_text("", encoding="utf-8")
        self.assertEqual(self.check(self.new, "1.1.0")["items"], [])

    def test_api_version_outside_the_supported_range_is_an_error(self):
        meta = self.ws / "extensions/look/extension.yaml"
        with patch.multiple(extensions, API_VERSION=3, API_MIN=2):
            self.assertIn("古い拡張 API 1", extensions.list_extensions(self.ws)[0]["error"])   # not written = 1
            meta.write_text(meta.read_text() + "api_version: 2\n")
            self.assertIsNone(extensions.list_extensions(self.ws)[0]["error"])
            meta.write_text(meta.read_text().replace("api_version: 2", "api_version: 4"))
            self.assertIn("本体を更新", extensions.list_extensions(self.ws)[0]["error"])


class CoreEditsTest(Base):
    def core(self, name, version, files):
        core = self.root / name
        put(core, {"VERSION": version + "\n", **files})
        shipped = {p.relative_to(core).as_posix(): p for p in core.rglob("*") if p.is_file()}
        (core / core_edits.HASHES).write_text(core_edits.hashes(shipped), encoding="utf-8")
        return core

    def test_edits_are_kept_and_reported_once_after_the_update(self):
        old = self.core("old", "1.0.0", {"app/a.css": "a", "app/b.js": "b", "app/vendor/lib.js": "v"})
        new = self.core("new", "1.1.0", {"app/a.css": "a2", "app/b.js": "b"})
        self.assertEqual(core_edits.save(old, self.ws), {})
        self.assertFalse((self.ws / ".bridge/core-edits").exists())
        put(old, {"app/a.css": "mine", "app/new.js": "n", "app/vendor/lib.js": "v2", "tools/__pycache__/x.pyc": "", ".claude/x": ""})
        self.assertEqual(core_edits.save(old, self.ws), {"app/a.css": "edited", "app/new.js": "added"})
        self.assertIsNone(core_edits.lost(old, self.ws))   # nothing is lost before the update
        lost = core_edits.lost(new, self.ws)
        self.assertEqual((lost["version"], lost["files"]), ("1.0.0", ["app/a.css", "app/new.js"]))
        self.assertEqual((Path(lost["path"]) / "files/app/a.css").read_text(), "mine")
        put(new, {"app/new.js": "n"})   # the ZIP update carries added files over
        self.assertEqual(core_edits.lost(new, self.ws)["files"], ["app/a.css"])
        core_edits.mark_seen(self.ws)
        self.assertIsNone(core_edits.lost(new, self.ws))
        self.assertTrue((Path(lost["path"]) / "files/app/a.css").is_file())

    def test_edits_undone_by_hand_are_not_reported(self):
        old, new = self.core("old", "1.0.0", {"app/a.css": "a"}), self.core("new", "1.1.0", {"app/a.css": "a"})
        put(old, {"app/a.css": "mine"})
        core_edits.save(old, self.ws)
        put(old, {"app/a.css": "again"})
        core_edits.save(old, self.ws)
        self.assertEqual((self.ws / ".bridge/core-edits/1.0.0/files/app/a.css").read_text(), "again")
        put(old, {"app/a.css": "a"})
        core_edits.save(old, self.ws)
        self.assertIsNone(core_edits.lost(new, self.ws))

    def test_git_checkout_and_old_releases_are_left_alone(self):
        core = self.core("core", "1.0.0", {"app/a.css": "a"})
        put(core, {"app/a.css": "mine", ".git/HEAD": ""})
        self.assertEqual(core_edits.save(core, self.ws), {})
        (core / ".git/HEAD").unlink(); (core / ".git").rmdir()
        (core / core_edits.HASHES).unlink()
        self.assertEqual(core_edits.save(core, self.ws), {})

    def test_hand_installed_app_keeps_a_copy_first(self):
        import first_run
        old, new = self.core("old", "1.0.0", {"app/a.css": "a"}), self.core("new", "1.1.0", {"app/a.css": "a2"})
        put(old, {"app/a.css": "mine"})
        put(self.ws, {"data/profile.yaml": ""})
        with patch.dict("os.environ", {"BRIDGE_HOME": str(self.ws)}):
            first_run.install_core(new, old)
        self.assertEqual((old / "VERSION").read_text().strip(), "1.1.0")
        self.assertEqual(core_edits.lost(old, self.ws)["files"], ["app/a.css"])


if __name__ == "__main__":
    unittest.main()
