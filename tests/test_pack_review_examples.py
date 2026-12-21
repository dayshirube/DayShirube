"""A code example is not a linked file. Its secrets are still checked."""
from pathlib import Path
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import pack_publish_review as review
import pack_release_check as release
import pack_lint


class PublicationLinks(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)

    def inspect(self, body, name="README.md"):
        (self.root / name).write_text(body)
        result = review.inspect(self.root, [name], {"network": [], "permissions": []})
        return [(line, what) for _, line, what in result["findings"]]

    def test_code_examples_and_real_links_keep_line_numbers(self):
        body = ("   ````md\n![example](demo.png)\n```\n![example](demo.png)\n   ````\n"
                "~~~html\n<img src='demo.png'>\n~~~\n"
                "`[example](mock)` and [real](missing.md)\n"
                "``[example](demo)`` [outside](../outside.md)\n"
                "[`label`](missing.png)\n")
        self.assertEqual([line for line, _ in self.inspect(body)], [9, 10, 11])
        self.assertEqual(len(self.inspect("`<img src='missing.png'>`", "index.html")), 1)

    def test_code_examples_do_not_hide_secrets_or_lint(self):
        findings = self.inspect("```\n" + "sk-" + "a"*40 + "\n```\n")
        self.assertEqual(len(findings), 1)
        self.assertIn("秘密", findings[0][1])
        (self.root / "rules.md").write_text("rm " + "-rf /example")
        self.assertEqual(pack_lint.ai_findings(self.root)[0]["level"], "error")

    def test_only_official_trend_index_is_generated(self):
        body = ('<script src="editions/index.js"></script>\n<script src="editions/extra.js"></script>\n'
                '<img src="editions/index.js">')
        self.assertEqual(len(self.inspect(body, "index.html")), 3)
        for pid, expected in (("trend-watch", 2), ("other", 3)):
            root = self.root / pid
            root.mkdir()
            (root / "pack.yaml").write_text(f"id: {pid}\nicon: M1 2h3v4z\nversion: 1.0.0\n"
                f"screens: [{{route: {pid}, title: Demo, file: index.html}}]\n")
            (root / "CHANGELOG.md").write_text("## 1.0.0 — 2026-12-21\n\n- Initial\n")
            (root / "index.html").write_text(body)
            report = {"errors": [], "review": []}
            release._static_checks(root, release._snapshot(root, [p.name for p in root.iterdir()]), report)
            self.assertEqual(len(report["errors"]), expected, report)
            self.assertIn("index.html:2", report["errors"][-2])
            self.assertIn("index.html:3", report["errors"][-1])
