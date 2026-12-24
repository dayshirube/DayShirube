"""tools/deps_watch.py and the status in tools/deps.py: nothing that was not looked up may look safe. No network."""
import datetime as dt
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "tools"))
import deps  # noqa: E402
import deps_watch as watch  # noqa: E402


def vuln(id_, name="x", eco="npm", fixed="2.0.0", aliases=(), severity="HIGH"):
    events = [{"introduced": "0"}] + ([{"fixed": fixed}] if fixed else [])
    return {"id": id_, "aliases": list(aliases), "summary": id_, "database_specific": {"severity": severity},
            "affected": [{"package": {"name": name, "ecosystem": eco}, "ranges": [{"type": "SEMVER", "events": events}]}]}


class Web:
    """Answers by the first matching part of the address; a function sees the request body."""
    def __init__(self, **pages):
        self.pages = pages

    def __call__(self, url, data=None, timeout=30):
        for part, page in self.pages.items():
            if part in url:
                if isinstance(page, Exception):
                    raise page
                return json.dumps(page(json.loads(data)) if callable(page) else page).encode()
        raise OSError("not found: " + url)


def advisory(range_, patched=None, **extra):
    return {"ghsa_id": "GHSA-1", "severity": "high", "summary": "s", "vulnerabilities": [{"vulnerable_version_range": range_, "patched_versions": patched}], **extra}


class Advisories(unittest.TestCase):
    def test_version_ranges(self):
        for version, text, want in (("32.7.7", "<= 32.8.2", True), ("32.8.3", "<= 32.8.2", False), ("30.2.6", "<= v30.2.6", True),
                                    ("1.5.0", ">= 1.0, < 2.0", True), ("2.0.0", ">= 1.0, < 2.0", False), ("30.2.3", "30.2.4", True),
                                    ("1.0.0", "", None), ("1.0.0", "before May", None), ("1.0.0", None, None)):
            self.assertIs(watch._in_range(version, text), want, (version, text))

    def test_repository_advisories(self):
        def found(*rows):
            return watch.repo_advisories(Web(**{"security-advisories": list(rows)}), "a/b", "32.7.7")
        self.assertEqual(found(advisory("<= 32.8.2", "32.8.3"))[0]["fixed_all"], ["32.8.3"])
        self.assertEqual(found(advisory("<= 32.6.8", None), advisory("<= 99.0", withdrawn_at="2026-01-01")), [])
        self.assertEqual(len(found(advisory("", ""))), 1)            # unreadable: affected until someone looks
        self.assertEqual(found(advisory("see text", "32.1.0")), [])    # unreadable, but fixed long ago

    def test_a_cut_off_answer_is_an_error(self):
        with self.assertRaises(ValueError):
            watch.osv(Web(query={"vulns": [], "next_page_token": "x"}), {"commit": "1"})

    def test_python_keeps_what_the_branch_has_not_fixed(self):
        def query(body):
            if "commit" in body:
                return {"vulns": [vuln("CVE-1", fixed=None, severity="")]}
            return {"vulns": [vuln(f"BIT-{n}", "python", "Bitnami", "3.16.0", [f"CVE-{n}"]) for n in (1, 2, 3, 4)]}
        web = Web(**{"git/ref/tags": {"object": {"type": "commit", "sha": "abc"}}, "v1/query": query,
                     "vulns/CVE-2": {"affected": [{"versions": ["v3.13.1", "v3.13.2"]}]},      # fixed in 3.13.3
                     "vulns/CVE-3": {"affected": [{"versions": ["v3.13.0rc1", "v3.12.1"]}]}})   # says nothing about 3.13
        rows = watch.python_vulns(web, "3.13.3")
        self.assertEqual(sorted(r["id"] for r in rows), ["CVE-1", "CVE-3", "CVE-4"])
        self.assertEqual(rows[0]["severity"], "HIGH")
        self.assertTrue(all(r["fixed"] is None for r in rows))


    def test_libraries_inside_python(self):
        web = Web(**{"git/ref/tags": {"object": {"type": "commit", "sha": "abc"}},
                     "downloads.json": {k: {"version": "3540100" if k == "sqlite" else "1.2.3"} for k in watch.PYTHON_PARTS},
                     "querybatch": lambda b: {"results": [{"vulns": [{}]} if q["package"]["name"] in ("sqlite", "expat") else {} for q in b["queries"]]},
                     "v1/query": lambda b: {"vulns": [vuln("ALPINE-CVE-9", b["package"]["name"], watch.ALPINE, "3.54.1-r1")]} if b.get("version", "").endswith("-r0") else {}})
        item = {"name": "Python", "version": "3.13.3", "release": "1"}
        watch.check_shipped(web, item)
        self.assertEqual([(v["id"], v["part"], v["part_version"], v["fixed"]) for v in item["vulns"]],
                         [("CVE-9", "sqlite", "3.54.1", None), ("CVE-9", "expat", "1.2.3", "3.54.1")])
        self.assertEqual(item["unchecked"], watch.PYTHON_UNCHECKED)


class Node(unittest.TestCase):
    def test_only_this_release_line_counts(self):
        rows = {"1": {"cve": ["CVE-1"], "vulnerable": "22.x || 24.x", "patched": "^22.9.1 || ^24.22.1"},
                "2": {"cve": ["CVE-2"], "vulnerable": "22.x || 24.x", "patched": "^22.9.9 || ^24.30.0", "severity": "high"},
                "3": {"cve": ["CVE-3"], "vulnerable": "22.x", "patched": "^22.24.0"},
                "4": {"cve": ["CVE-4"], "vulnerable": "24.x", "patched": ""}}
        item = {"name": "Node.js", "version": "24.24.0", "npm": "11.0.0"}
        watch.check_shipped(Web(**{"vuln/core": rows, "querybatch": {"results": [{}]}}), item)
        self.assertEqual([(v["id"], v["fixed"], v["severity"]) for v in item["vulns"]], [("CVE-2", "24.30.0", "HIGH"), ("CVE-4", None, "")])


class Parts(unittest.TestCase):
    def test_versions_that_cannot_be_proven_are_unchecked(self):
        with tempfile.TemporaryDirectory() as tmp:
            vendor = Path(tmp)
            (vendor / "e.js").write_text("/*! @license DOMPurify 2.3.3 | x */")
            entry = {"version": "1.0.0", "files": {"e.js": "e.js"}}
            meta = {"dependencies": {"dompurify": "^2.3.3", "marked": "14.0.0", "other": "^1.0.0", "@types/node": "^1.0.0"}}
            self.assertEqual(watch.parts("editor", entry, meta, vendor), ([("dompurify", "2.3.3"), ("marked", "14.0.0")], ["other"]))
            (vendor / "e.js").write_text("no mark")
            self.assertEqual(watch.parts("editor", entry, meta, vendor)[1], ["dompurify", "other"])
            listed = vendor / "editor.DEPENDENCIES.LICENSE.txt"
            listed.write_text("editor 1.0.0 の部品（2 件）\n\n## a 1.2.3（MIT）\n\n## b （ライセンス文の取得版 0.1.2）（MIT）\n")
            self.assertEqual(watch.parts("editor", entry, meta, vendor), ([("a", "1.2.3")], ["b"]))
            self.assertEqual(watch.parts("editor", {**entry, "version": "1.1.0"}, meta, vendor), ([], ["editor 1.1.0"]))   # stale list

    def test_the_lists_in_the_repository_match_the_bundled_versions(self):
        for name in ("mermaid", "drawio", "@toast-ui/editor"):
            known, unknown = watch.parts(name, deps.load_manifest()[name], {}, deps.VENDOR)
            self.assertGreater(len(known), 3, name)
            self.assertNotIn(f"{name} {deps.load_manifest()[name]['version']}", unknown)


class Reviewed(unittest.TestCase):
    ROW = {"id": "CVE-1", "in": "lib", "package": "lib", "version": "1.0.0", "until": "2026-12-31"}

    def split(self, **item):
        item = {"name": "lib", "version": "1.0.0", "vulns": [{"id": "GHSA-1", "aliases": ["CVE-1"], "severity": ""}], **item}
        watch.split_reviewed(item, [self.ROW])
        return len(item["vulns"]), len(item["reviewed"])

    def test_only_the_reviewed_version_is_put_aside(self):
        self.assertEqual(self.split(), (0, 1))
        self.assertEqual(self.split(version="1.0.1"), (1, 0))
        self.assertEqual(self.split(name="other"), (1, 0))

    def test_an_affected_advisory_stays_open_and_is_counted(self):
        def scan():
            return {"items": [{"name": "lib", "version": "1.0.0", "vulns": [{"id": "CVE-1", "severity": ""}]}]}
        self.assertEqual(deps.apply_reviews(scan(), [])["counts"] | {"ok": 0}, {"vuln": 1, "affected": 0, "update": 0, "major": 0, "wait": 0, "unknown": 0, "ok": 0})
        saved = deps.apply_reviews(scan(), [{**self.ROW, "affected": True}])
        self.assertEqual((saved["counts"]["vuln"], saved["counts"]["affected"], saved["items"][0]["reviewed"]), (1, 1, []))
        again = deps.apply_reviews(saved, [])   # the decision was taken back: the saved mark does not stay
        self.assertEqual((again["counts"]["vuln"], again["counts"]["affected"]), (1, 0))

    def test_entries_end(self):
        with tempfile.TemporaryDirectory() as tmp, mock.patch.object(watch, "REVIEWED", Path(tmp) / "r.json"):
            watch.REVIEWED.write_text(json.dumps([self.ROW]))
            self.assertEqual(len(watch.reviewed(dt.date(2026, 12, 31))), 1)
            self.assertEqual(watch.reviewed(dt.date(2027, 1, 1)), [])

    def test_the_file_gives_a_reason_and_a_near_end(self):
        for r in json.loads(watch.REVIEWED.read_text(encoding="utf-8")):
            self.assertGreater(len(r["reason"]), 15, r["id"])
            days = (dt.date.fromisoformat(r["until"]) - dt.date.fromisoformat(r["reviewed"])).days
            self.assertTrue(0 < days <= 100, r["id"])


class Check(unittest.TestCase):
    def run_check(self, web, shipped=()):
        manifest = {"lib": {"version": "1.0.0", "files": {}}}
        with mock.patch.object(deps, "_get", web), mock.patch.object(deps, "load_manifest", lambda: manifest), \
                mock.patch.object(deps, "_python_items", lambda: []), mock.patch.object(watch, "shipped", lambda: [dict(i) for i in shipped]):
            return deps.check()

    META = {"versions": {"1.0.0": {}}, "time": {}}

    def test_a_failed_lookup_is_not_shown_as_safe(self):
        r = self.run_check(Web(osv=OSError("down"), registry=self.META))
        self.assertEqual((r["items"][0]["status"], r["counts"]["unknown"], r["counts"]["ok"]), ("unknown", 1, 0))
        self.assertTrue(r["errors"])

    def test_no_source_is_unknown_without_failing_the_daily_run(self):
        r = self.run_check(Web(osv={}, registry=self.META), [{"name": "NSIS", "kind": "windows", "version": "3"}])
        self.assertEqual([i["status"] for i in r["items"]], ["ok", "unknown"])
        self.assertEqual(r["errors"], [])
        self.assertIn("未確認 1件", deps.text(r))

    def test_a_vulnerable_part_marks_the_library(self):
        meta = {"versions": {"1.0.0": {"dependencies": {"inner": "1.1.1"}}}, "time": {}}
        web = Web(querybatch={"results": [{"vulns": [{"id": "GHSA-1"}]}]}, registry=meta,
                  query=lambda b: {"vulns": [vuln("GHSA-1", "inner")]} if b["package"]["name"] == "inner" else {})
        r = self.run_check(web)
        self.assertEqual(r["items"][0]["status"], "vuln")
        self.assertIn("［中の inner 1.1.1］GHSA-1", deps.text(r))

    def test_the_release_parts_are_read_from_the_build_files(self):
        names = {i["name"] for i in watch.shipped()}
        self.assertEqual(names, {"Python", "Node.js", "PyYAML", "truststore", "Microsoft.Web.WebView2", "@openai/codex", "NSIS"})
        self.assertNotIn("?", [i["version"] for i in watch.shipped()])

    def test_every_name_and_step_is_translated(self):
        messages = (ROOT / "app/js/locales/dev-parts.js").read_text(encoding="utf-8")
        with mock.patch("mac_app.pinned", return_value=("0", "")):   # the entry of a PyYAML that is not the shipped one
            system = deps._python_items()
        self.assertTrue(system)
        shown = [text for i in [*watch.shipped(), *system] for text in (i.get("label"), i["how"]) if text]
        shown += [*watch.PYTHON_UNCHECKED, *watch.NODE_UNCHECKED, *(f"Python（{where} の配布版）" for where in ("Mac・Windows", "Mac", "Windows"))]
        for text in shown:
            if not text.isascii():
                self.assertIn(f"  {json.dumps(text, ensure_ascii=False)}: [", messages)


if __name__ == "__main__":
    unittest.main()
