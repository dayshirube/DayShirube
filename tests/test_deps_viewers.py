"""Local viewer changes must survive verified package refreshes."""
import hashlib
import io
import json
import sys
import tarfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import deps  # noqa: E402


class ViewerUpdateTest(unittest.TestCase):
    def fetch(self, name, spec, members):
        archive = io.BytesIO()
        with tarfile.open(fileobj=archive, mode="w:gz") as tar:
            for member, source in members.items():
                entry = tarfile.TarInfo(member)
                entry.size = len(source)
                tar.addfile(entry, io.BytesIO(source))
        with patch.object(deps, "_npm_archive", return_value=({}, archive.getvalue())):
            return deps._fetch_files(name, spec, "test")

    def test_only_renderer_and_worker_are_changed(self):
        for name, spec, member, key, changes in [
            ("monaco-editor", {"dirs": {"monaco/vs": "package/min/vs"}},
             "package/min/vs/assets/ts.worker-next.js", "monaco/vs/assets/ts.worker-next.js",
             deps._MONACO_CHANGES),
            ("@aiden0z/pptx-renderer", {"files": {"pptx-renderer.browser.es.js": "package/main.js"}},
             "package/main.js", "pptx-renderer.browser.es.js", deps._PPTX_CHANGES),
        ]:
            with self.subTest(name=name):
                before, after = (b"\n".join(parts) for parts in zip(*changes))
                spec.setdefault("files", {})["notice.txt"] = "package/notice.txt"
                files = self.fetch(name, spec, {member: before, "package/notice.txt": before})
                self.assertEqual(files, {key: after, "notice.txt": before})
                for unknown in (before[:-1], before + before):
                    with self.assertRaises(RuntimeError):
                        self.fetch(name, spec, {member: unknown, "package/notice.txt": before})

    def test_editor_is_ours(self):
        vendor = Path(__file__).resolve().parents[1] / "app/vendor"
        name = "@toast-ui/editor"
        spec = json.loads((vendor / "VENDOR.json").read_text(encoding="utf-8"))[name]
        for key, digest in spec["sha256"].items():
            self.assertEqual(hashlib.sha256((vendor / key).read_bytes()).hexdigest(), digest, key)
        self.assertNotIn(b"google-analytics", (vendor / "toastui-editor-all.min.js").read_bytes())
        self.assertEqual(deps.pkg_meta(name, spec), {})   # never replaced by a download
        with self.assertRaisesRegex(RuntimeError, "npm run build"):
            deps.fetch([name])

    def test_worker_must_be_unique(self):
        for count in (0, 2):
            members = {f"package/vs/assets/ts.worker-{n}.js": deps._MONACO_CHANGES[0][0]
                       for n in range(count)}
            with self.assertRaisesRegex(RuntimeError, "layout"):
                self.fetch("monaco-editor", {"dirs": {"monaco/vs": "package/vs"}}, members)
