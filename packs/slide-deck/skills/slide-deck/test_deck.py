"""Offline regression cases for the slide pack. Run with python3 -B test_deck.py."""
import contextlib
import io
import os
import shutil
import tempfile
import unittest
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path
from unittest.mock import patch

import deck
import thumbs


def record(kind, body):
    slide = dict(id="s1", kind=kind, title="Example", message="Conclusion", body=body)
    return {"deck": {"title": "Trial", "slides": [slide]}}


class ExportTests(unittest.TestCase):
    def test_photos_and_logos_do_not_publish_source_paths(self):
        modules = deck.CACHE / "node_modules"
        if not shutil.which("node") or not all((modules / dep).is_dir() for dep in ("pptxgenjs", "jszip", "sharp", "lucide-static")):
            self.skipTest("Local export dependencies are not installed")
        with tempfile.TemporaryDirectory(prefix="private-source-") as tmp:
            image = Path(tmp) / "private-image.jpg"
            shutil.copyfile(deck.HERE.parents[1] / "docs/kind-photo.jpg", image)
            rec = record("title", {"image": str(image)})
            rec["brand"] = {"logo": str(image), "logo_dark": str(image)}
            rec["deck"]["slides"].extend([
                dict(id="s2", kind="image", title="Fit", body={"path": str(image), "layout": "fit"}),
                dict(id="s3", kind="image", title="Missing", body={"image": str(image.with_suffix(".missing"))}),
            ])
            output = Path(tmp) / "trial.pptx"
            with patch.object(deck, "ensure_node_modules", return_value=modules):
                deck.build_pptx(rec, str(output), "Meiryo UI")
            descriptions = []
            with zipfile.ZipFile(output) as archive:
                for name in archive.namelist():
                    if name.endswith((".xml", ".rels")):
                        data = archive.read(name)
                        self.assertFalse(b"private-source-" in data or b"private-image" in data, name)
                        descriptions.extend(item.get("descr") for item in ET.fromstring(data).findall(".//{*}pic/{*}nvPicPr/{*}cNvPr"))
            self.assertEqual(descriptions.count("Photo"), 2)
            self.assertGreaterEqual(descriptions.count("Logo"), 2)

    def test_editable_groups_keep_coordinates_and_independent_ids(self):
        modules = deck.CACHE / "node_modules"
        if not shutil.which("node") or not all((modules / dep).is_dir() for dep in ("pptxgenjs", "jszip", "sharp", "lucide-static")):
            self.skipTest("Local export dependencies are not installed")
        rec = record("title", {})
        rec["deck"]["slides"][0]["canvas"] = {
            "kind": "title", "edits": {"text-1": {"group": "a"}},
            "added": [
                dict(type="rect", group="b", id="1", x=1, y=2, w=2, h=1),
                dict(type="ellipse", group="a", id="2", x=6, y=4, w=1, h=1),
                dict(type="text", group="b", id="3", x=3, y=2, w=3, h=1, text="Copy"),
            ],
        }
        with tempfile.TemporaryDirectory() as tmp, patch.object(deck, "ensure_node_modules", return_value=modules):
            output = Path(tmp) / "groups.pptx"
            picture = "media/clipboard/" + "a" * 64 + ".png"
            file = Path(tmp) / picture
            file.parent.mkdir(parents=True)
            shutil.copyfile(deck.HERE.parents[1] / "docs/direct.png", file)
            rec["deck"]["slides"][0]["canvas"]["added"].append(
                dict(type="picture", id="4", image=picture, x=2, y=2, w=1, h=1, group="b",
                     crop=dict(x=0.5, y=0.25, zoom=2)))
            with patch.object(deck, "FILES", Path(tmp)):
                deck.build_pptx(rec, str(output), "Meiryo UI")
            with zipfile.ZipFile(output) as archive:
                xml = ET.fromstring(archive.read("ppt/slides/slide1.xml"))
        ids = [n.get("id") for n in xml.findall(".//{*}cNvPr")]
        self.assertEqual(len(ids), len(set(ids)))
        groups = xml.findall(".//{*}grpSp")
        self.assertEqual([len(g.findall("{*}sp")) for g in groups], [2, 2])
        group = next(g for g in groups if "Copy" in g.itertext())
        self.assertEqual(len(group.findall("{*}pic")), 1)
        crop = group.find("{*}pic/{*}blipFill/{*}srcRect")
        self.assertEqual((crop.get("t"), crop.get("b")), ("12500", "37500"))
        self.assertEqual(crop.get("l"), crop.get("r"))
        transform = group.find("{*}grpSpPr/{*}xfrm")
        self.assertEqual(transform[0].attrib, transform[2].attrib)
        self.assertEqual(transform[1].attrib, transform[3].attrib)
        self.assertEqual(transform[0].attrib, {"x": "914400", "y": "1828800"})
        self.assertEqual(transform[1].attrib, {"cx": "4572000", "cy": "914400"})

    def test_windows_node_and_npm_in_program_files(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp) / "Program Files 日本語"
            folder = root / "nodejs"
            folder.mkdir(parents=True)
            for name in ("node.exe", "npm.cmd"):
                (folder / name).touch(mode=0o755)
            with patch.object(deck.sys, "platform", "win32"), patch.dict(os.environ, PATH="", ProgramFiles=str(root)):
                exe = deck.find_tool("node")
                self.assertEqual(exe, str(folder / "node.exe"))
                self.assertEqual(deck.npm_command(exe), [str(folder / "npm.cmd")])
                cli = folder / "node_modules/npm/bin/npm-cli.js"
                cli.parent.mkdir(parents=True)
                cli.touch()
                self.assertEqual(deck.npm_command(exe), [exe, str(cli)])

    def test_export_version_and_missing_node_guidance(self):
        with patch.object(deck, "find_tool", return_value=None), self.assertRaisesRegex(SystemExit, "Windows"):
            deck.node_path()
        with patch.object(deck, "find_tool", return_value="node"), patch.object(deck.subprocess, "run") as run:
            run.return_value.stdout = "v20.8.1"
            with self.assertRaisesRegex(SystemExit, "20.9.0"):
                deck.node_path()
            run.return_value.stdout = "v20.9.0"
            self.assertEqual(deck.node_path(), "node")

    def test_wsl_browser_url_escapes_spaces_and_hash(self):
        with patch.object(thumbs.sys, "platform", "linux"), patch.object(thumbs.subprocess, "run") as run:
            run.return_value.stdout = "C:\\Folder #1\\page.html\n"
            self.assertEqual(thumbs._for_browser("/mnt/c/msedge.exe", Path("/tmp/page.html")),
                             ("C:\\Folder #1\\page.html", "file:///C:/Folder%20%231/page.html"))

    def test_sheet_checks_completion_and_preserves_page_numbers(self):
        with tempfile.TemporaryDirectory() as tmp, patch.multiple(thumbs, W=1, H=1, STRIP=1):
            folder = Path(tmp)
            shot = folder / "shot.png"
            pixels = [b"\xff\x00\xff", b"\x01\x02\x03", b"\x04\x05\x06"]
            shot.write_bytes(thumbs._png_write(1, 3, 3, pixels))
            with self.assertRaises(thumbs.Unavailable):
                thumbs.split(shot, folder, [0, 6])
            self.assertFalse(list(folder.glob("slide-*.png")))
            pixels[0] = b"\x00\xff\x00"
            shot.write_bytes(thumbs._png_write(1, 3, 3, pixels))
            thumbs.split(shot, folder, [0, 6])
            for name, expected in zip(("slide-1.png", "slide-7.png"), pixels[1:]):
                self.assertEqual(thumbs._png_read((folder / name).read_bytes())[3][0], expected)

    def test_font_name_cannot_end_the_local_style_block(self):
        self.assertNotIn("<", thumbs.faces("</style><script>"))


class PreflightTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        for attr in ("STORE", "CACHE"):
            swap = patch.object(deck, attr, Path(tmp.name) / attr)
            swap.start()
            self.addCleanup(swap.stop)

    def test_thumbnail_failure_keeps_last_revision_without_node(self):
        archive = deck.CACHE / "example.pptx"
        old = deck.CACHE / "thumbs/example/r1"
        old.mkdir(parents=True)
        with zipfile.ZipFile(archive, "w") as output:
            output.writestr("ppt/presentation.xml", "<presentation><sldIdLst><sldId/><sldId/></sldIdLst></presentation>")
        rec = record("title", {})
        rec["deck"].update(file=str(archive), built_ids=["s1", "s2"], thumb_ids=["s1", "s2"], thumbs="thumbs/example/r1")
        deck.save("example", rec)
        (old / "slide-1.png").write_bytes(b"cover")
        with patch.object(deck, "node_path", side_effect=AssertionError), patch.object(thumbs, "draw") as draw:
            draw.side_effect = thumbs.Unavailable("no browser")
            with contextlib.redirect_stderr(io.StringIO()):
                self.assertEqual(deck.cmd_thumbs(["example", "2"]), 1)
            self.assertEqual(draw.call_args.args[1], [1])
            self.assertEqual(deck.load("example"), rec)
            self.assertEqual(list(old.parent.iterdir()), [old])
            self.assertEqual((old / "slide-1.png").read_bytes(), b"cover")
            rec["deck"]["built_ids"].reverse()
            deck.save("example", rec)
            with contextlib.redirect_stderr(io.StringIO()):
                self.assertEqual(deck.cmd_thumbs(["example", "2"]), 1)
            self.assertEqual(draw.call_args.args[1], [0, 1])

    def test_derived_claims_across_slides_and_qa(self):
        r = record("summary", {"items": [{"head":"A", "text":"B"}]})
        d = r["deck"]
        d.update(model=[dict(id="visits", value=1240, source="records"),
                        dict(id="share", value=62, source="records"),
                        dict(id="num", op="*", args=["visits", "share"]),
                        dict(id="count", op="/", args=["num", 100]),
                        dict(id="twice", op="*", args=["count", 2])],
                 qa=[dict(a="1,537.6 cases")], goal="1,240 visits",
                 facts=[dict(ref="count", format="# cases", at=["s1.notes"]),
                        dict(ref="twice", format="# cases", digits=1, group=True, at=["$qa.0.a"]),
                        dict(ref="visits", format="# visits", group=True, at=["$deck.goal"])])
        d["slides"][0]["notes"] = "About 769 cases"
        self.assertFalse(deck.problems(r))
        d["model"][1]["value"] = 61
        self.assertEqual(len(deck.problems(r)), 2)

    def test_consistent_sum_cannot_override_assumptions(self):
        r = record("chart", dict(type="waterfall", categories=["now","saved","extra","new"],
                                 values=[480,-90,30,420]))
        d = r["deck"]
        d.update(model=[dict(id="saved", value=90, source="assumption"),
                        dict(id="delta", op="-", args=[0,"saved"])],
                 facts=[dict(ref="delta", at=["s1.body.values.1"])])
        self.assertFalse(deck.problems(r))
        d["slides"][0]["body"]["values"] = [480,-100,30,410]
        self.assertIn("s1.body.values.1", str(deck.problems(r)))

    def test_model_validation(self):
        r = record("summary", {"items":[{"head":"Title","text":"OK"}]})
        row = dict(id="x", value=2, source="test")
        for invalid in [None, [row, row], [dict(row, value=True)], [dict(row, value=float("inf"))],
                        [dict(row, source="")], [dict(row, op="+")],
                        [dict(id="y", op="/", args=[2,0])], [dict(id="y", op="+", args=["y",0])],
                        [dict(id="y", op="eval", args=[1,2])]]:
            r["deck"]["model"] = invalid
            self.assertTrue(deck.problems(r), invalid)
        r["deck"]["model"] = [row]
        for props in [dict(ref="missing"), dict(ref="x", value=2), dict(ref="x", format="##"),
                      dict(ref="x", digits=1), dict(ref="x", format="#", digits=99)]:
            r["deck"]["facts"] = [dict(props, at=["s1.notes"])]
            self.assertTrue(deck.problems(r))

    def test_arguments_are_optional_but_complete(self):
        r = record("summary", {})
        slide = r["deck"]["slides"][0]
        slide.update(question="Why?", argument=dict(evidence="records", objection="bias"))
        self.assertIn("criterion", str(deck.problems(r, draft=True)))
        slide["argument"]["criterion"] = "same population"
        self.assertFalse(deck.problems(r, draft=True))
        slide.update(kind="title", argument="incomplete")
        self.assertIn("criterion", str(deck.problems(r, draft=True)))

    def test_outline_and_export(self):
        for kind in ("chart", "panels", "table", "summary", "image", "tree", "causal", "options", "sensitivity", "gates"):
            with self.subTest(kind=kind):
                rec = record(kind, {})
                self.assertEqual(deck.problems(rec, draft=True), [])
                self.assertTrue(deck.problems(rec))
        self.assertTrue(deck.problems({"deck": {"title": "Empty"}}))

    def test_renderer_limits(self):
        for kind, limit in (("closing", 5), ("flow", 6), ("stats", 4), ("cards", 6), ("panels", 4)):
            with self.subTest(kind=kind):
                key = {"flow": "steps", "panels": "panels"}.get(kind, "items")
                item = {"kind": "text", "body": {"text": "X"}} if kind == "panels" else {"text": "X"}
                rec = record(kind, {key: [item] * limit})
                self.assertEqual(deck.problems(rec), [])
                rec["deck"]["slides"][0]["body"][key].append(item)
                for draft in (True, False):
                    self.assertIn("slide 1:", deck.problems(rec, draft=draft)[0])

    def test_reading_panel_has_a_smaller_limit(self):
        body = {"items": [{"value": 10, "label": "X"}] * 3}
        rec = record("panels", {"panels": [{"kind": "stats", "body": body}]})
        self.assertEqual(deck.problems(rec), [])
        body["items"].append({"value": 20, "label": "Y"})
        self.assertIn("slide 1 panel 1:", deck.problems(rec)[0])

    def test_unknown_is_not_zero(self):
        for values in ([0, None], [1, "?"], [4, True], [float("nan"), 5], [5]):
            self.assertTrue(deck.problems(record("chart", {"categories": ["A", "B"], "values": values})))
        self.assertEqual(deck.problems(record("chart", {"categories": ["A", "B"], "values": [0, 2]})), [])

    def test_single_series_renderers(self):
        body = {"categories": ["A"], "series": [{"values": [1]}, {"values": [2]}]}
        for kind in ("bar", "waterfall"):
            self.assertTrue(deck.problems(record("chart", dict(body, type=kind))))
        self.assertEqual(deck.problems(record("chart", dict(body, type="column"))), [])

    def test_change_arithmetic(self):
        def check(values, **opts):
            body = dict(type="waterfall", categories=list(map(str, range(len(values)))), values=values,
                        unit="hours", netChange=True, **opts)
            return deck.problems(record("chart", body))
        for vals in ([480, -90, 25, 5, 420], [0, 4, 4], [5, -7, -2], [0.1, 0.2, 0.3], [2, -2, 2, 2]):
            self.assertEqual(check(vals, forecast=True), [])
        self.assertIn("start plus changes", check([480, -90, 25, 5, 450])[0])
        self.assertTrue(check([9, 9]))
        self.assertTrue(check([4, 2, 6], totals=[0, 2]))
        self.assertTrue(check([3, None, 3]))

    def test_change_requires_full_waterfall_and_units(self):
        b = dict(categories=["A", "B", "C"], values=[2, 1, 3], forecast=True)
        self.assertTrue(deck.problems(record("chart", b)))
        b["type"] = "waterfall"
        self.assertTrue(deck.problems(record("chart", b)))
        b["unit"] = "hours"
        self.assertEqual(deck.problems(record("chart", b)), [])
        self.assertTrue(deck.problems(record("panels", {"panels": [{"kind": "chart", "body": b}]})))
        # Existing data with custom subtotals keeps the previous behaviour.
        self.assertEqual(deck.problems(record("chart", dict(b, forecast=False, totals=[0, 1, 2]))), [])

    def test_flow_measure_labels_and_evidence(self):
        item = {"label": "Target", "value": "30 min"}
        b = dict(steps=[{"head": "Check"}], measures=[item, item])
        rec = record("flow", b)
        self.assertEqual(deck.problems(rec), [])
        self.assertTrue(any("source" in msg for msg in deck.warnings(rec)))
        rec["deck"]["slides"][0]["source"] = "Example"
        self.assertEqual(deck.warnings(rec), [])
        for measures in ([item], [item] * 4, [item, {}], [item, {"label": "Raw", "value": " "}]):
            b["measures"] = measures
            self.assertTrue(deck.problems(rec))

    def test_review_prompts_only_when_questions_are_used(self):
        rec = record("closing", {"items": ["A"]})
        rec["deck"]["slides"].insert(0, dict(id="cover", title="Topic", kind="title"))
        for question in ("", "Why?"):
            rec["deck"]["slides"][0]["question"] = question
            deck.save("trial", rec)
            with contextlib.redirect_stdout(io.StringIO()) as buf:
                self.assertEqual(deck.cmd_review(["trial"]), 0)
            self.assertEqual("slide 2: missing reader question" in buf.getvalue(), bool(question))

    def test_signed_tree_checks_each_level(self):
        branches = [dict(label="saved", value=90, detail="drafting"),
                    dict(label="added", value=-30, leaves=[
                        dict(label="review", value=-25), dict(label="update", value=-5)])]
        body = dict(root="capacity", total=60, unit="h", branches=branches)
        rec = record("tree", body)
        self.assertEqual(deck.problems(rec), [])
        self.assertIn("source", str(deck.warnings(rec)))
        for invalid in [dict(total=61), dict(unit=""), dict(total=True), dict(total=10**500),
                        dict(total=float("inf")), dict(headers=["one", "two"])]:
            self.assertTrue(deck.problems(record("tree", {**body, **invalid})))
        branches[0]["unit"] = "minutes"
        self.assertIn("same unit", str(deck.problems(rec)))
        del branches[0]["unit"]
        branches[1]["leaves"][0]["value"] = 25
        self.assertIn("branch 2", str(deck.problems(rec)))
        del branches[1]["leaves"][0]["value"]
        self.assertTrue(deck.problems(rec))
        self.assertTrue(deck.problems(record("tree", dict(root="capacity", branches=branches))))

    def test_tree_qualitative_and_row_budget(self):
        branch = dict(label="dimension", leaves=[dict(label=str(n)) for n in range(3)])
        body = dict(root="decision", branches=[branch, branch])
        self.assertEqual(deck.problems(record("tree", body)), [])
        for extra in [dict(label="other", detail="7th"), None, dict(label="empty", leaves=[None, {}])]:
            self.assertTrue(deck.problems(record("tree", dict(root="decision", branches=[branch, branch, extra]))))
        self.assertTrue(deck.problems(record("tree", dict(root="one", branches=[branch]))))

    def test_causal_requires_observable_paths(self):
        path = dict(via="review", effect="queue", measure="wait time")
        for n in (2, 3):
            rec = record("causal", dict(trigger="AI", paths=[path]*(n-1)+[dict(path, risk=True)]))
            self.assertEqual(deck.problems(rec), [])
        for paths in [[path], [path]*4, [path, None], [path, dict(path, risk="false")],
                      [path, dict(path, measure=" ")], [path, dict(path, via="a\nb\nc")]]:
            self.assertTrue(deck.problems(record("causal", dict(trigger="AI", paths=paths))))

    def test_options_support_deferral_and_require_reconsideration(self):
        a = dict(name="current", cost="none", benefit="stable", constraint="slow")
        b = dict(a, name="pilot", cost="unknown")
        body = dict(options=[a, b], switchIf="need estimate")
        for valid in [body, dict(body, recommend="pilot")]:
            self.assertEqual(deck.problems(record("options", valid)), [])
        for changes in [dict(recommend="other"), dict(options=[a, a]), dict(switchIf=" "),
                        dict(options=[a, dict(b, cost="")]), dict(options=[None, a])]:
            self.assertTrue(deck.problems(record("options", {**body, **changes})))

    def test_sensitivity_cases_and_multiple(self):
        a = dict(label="base", saved=90, added=30)
        b = dict(label="half", saved=45, added=30)
        body = dict(saved=[30, 45, 90], added=[30, 45], cases=[a, b], budgetYen=600000, months=3)
        self.assertEqual(deck.problems(record("sensitivity", dict(body, unitCostMultiple=4))), [])
        zero = dict(body, cases=[a, dict(b, saved=30)])
        self.assertEqual(deck.problems(record("sensitivity", zero)), [])
        self.assertTrue(deck.problems(record("sensitivity", dict(zero, unitCostMultiple=4))))
        for changes in [dict(unitCostMultiple=2), dict(months=False), dict(budgetYen=0),
                        dict(added=[30, 30]), dict(saved=[90, 45]), dict(added=[-1, 30]),
                        dict(cases=[a, dict(b, saved=60)]), dict(cases=[a, dict(b, saved=90)]),
                        dict(cases=[a, None]), dict(saved=[45, 90, 2**53]), dict(months=0)]:
            self.assertTrue(deck.problems(record("sensitivity", {**body, **changes})))

    def test_gates_require_owner_and_both_outcomes(self):
        a = dict(when="before", owner="board", test="ready?", go="start", hold="wait")
        b = dict(a, when="after")
        self.assertEqual(deck.problems(record("gates", dict(stages=[a, b]))), [])
        for changes in [dict(hold=""), dict(go=None), dict(when="before"), dict(owner="")]:
            self.assertTrue(deck.problems(record("gates", dict(stages=[a, {**b, **changes}]))))

    def test_repeated_facts_are_bound_to_slide_ids(self):
        rec = record("summary", {"items": [dict(head="scope", text="予算６０万円")]})
        d = rec["deck"]
        d["slides"].append(dict(id="s2", kind="chart", title="budget", body=dict(categories=["A"], values=[60])))
        d["facts"] = [dict(value="60万円", at=["s1.body.items.0.text"]), dict(value=60, at=["s2.body.values.0"])]
        d["slides"].reverse()
        self.assertEqual(deck.problems(rec), [])
        for bad in ["160万円", "0.60万円", "60時間", "−60万円"]:
            d["slides"][1]["body"]["items"][0]["text"] = bad
            self.assertIn("s1.body.items.0.text", str(deck.problems(rec)))
        d["slides"][0]["body"]["values"][0] = 61
        self.assertIn("s2.body.values.0", str(deck.problems(rec)))
        d["facts"] = [dict(value="X", at=["missing.title"])]
        self.assertIn("missing.title", str(deck.problems(rec)))

    def test_supporting_slides_have_one_main_parent_and_separate_time(self):
        rec = record("summary", dict(items=["intro"]))
        d = rec["deck"]
        d["minutes"] = 1
        slides = d["slides"]
        slides[0]["notes"] = "a"*300
        slides.append(dict(slides[0], id="s2", appendixFor="s1"))
        self.assertEqual(deck.problems(rec), [])
        deck.save("pair", rec)
        with contextlib.redirect_stdout(io.StringIO()) as buf:
            self.assertEqual(deck.cmd_review(["pair"]), 0)
        self.assertIn("300 chars", buf.getvalue())
        self.assertNotIn("exceed the time budget", buf.getvalue())
        for parent in ("missing", "s2", True, ""):
            slides[1]["appendixFor"] = parent
            self.assertTrue(deck.problems(rec))
        slides[1]["appendixFor"] = "s1"
        slides.reverse()
        self.assertTrue(deck.problems(rec))
        slides.reverse()
        slides.append(dict(slides[1], id="s3"))
        self.assertTrue(deck.problems(rec))

    def test_summary_focus_capacity(self):
        item = dict(head="decision", text="choose one")
        body = dict(items=[item]*3, focus=dict(label="budget", value="60", caption="period"))
        self.assertEqual(deck.problems(record("summary", body)), [])
        for change in [dict(focus={}), dict(items=[item]*4), dict(items=["plain", "text"])]:
            self.assertTrue(deck.problems(record("summary", {**body, **change})))

    def test_failed_build_leaves_previous_file_and_record_intact(self):
        deck.save("trial", record("closing", {"items": ["X"] * 6}))
        before = deck.rec_path("trial").read_bytes()
        out = deck.STORE / "prior.pptx"
        out.write_bytes(b"prior")
        with patch.object(deck, "build_pptx") as build, contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(deck.cmd_build(["trial", "--out", str(out)]), 1)
            build.assert_not_called()
        self.assertEqual(out.read_bytes(), b"prior")
        self.assertEqual(deck.rec_path("trial").read_bytes(), before)

    def test_review_preserves_record_and_reports_follow_up(self):
        rec = record("closing", {"items": ["X"]})
        rec["handoff"] = {"keep": "Keep the chart"}
        rec["deck"]["minutes"] = 1
        rec["deck"]["slides"][0].update(notes="A" * 301, comments=[
            dict(id="c1", text="Please clarify"), dict(id="c2", text="Done", done=True)])
        deck.save("trial", rec)
        before = deck.rec_path("trial").read_bytes()
        with contextlib.redirect_stdout(io.StringIO()) as buf:
            self.assertEqual(deck.cmd_review(["trial"]), 0)
        self.assertEqual(deck.rec_path("trial").read_bytes(), before)
        for text in ("Keep the chart", "open comment c1", "exceed the time budget"):
            self.assertIn(text, buf.getvalue())
        self.assertNotIn("open comment c2", buf.getvalue())


if __name__ == "__main__":
    unittest.main()
