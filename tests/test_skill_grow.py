"""スキルの改善案と、採用後の取り直しを手元のスキルで確かめる。"""
import datetime as dt
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

CORE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(CORE / "tools"))
import skill_grow as grow
import skill_versions as versions
import skill_effects as fx
import ai_history
import skill_import as imports


BEFORE = """---
name: sample
description: 週報に使う
---

# 手順

今週の進捗を書く。

# 備考

締めは木曜。
"""
AFTER = BEFORE.replace("今週の進捗を書く。", "前回の Try を確認し、今週の進捗を書く。")


def answer(_):
    return json.dumps({"summary": "Try を確認する手順を追加", "skill": AFTER})


class SkillGrow(unittest.TestCase):
    def setUp(self):
        storage = tempfile.TemporaryDirectory()
        self.addCleanup(storage.cleanup)
        comparison = patch("skill_trials.compare", return_value=dict(passed=True, before=2, after=3, baseline=0))
        self.compare = comparison.start()
        self.addCleanup(comparison.stop)
        self.root = Path(storage.name).resolve()
        self.ws = self.root / "workspace"
        self.skill = self.ws / "skills" / "sample" / "SKILL.md"
        self.skill.parent.mkdir(parents=True)
        self.skill.write_text(BEFORE, encoding="utf-8")

    def note(self, note="前回の Try を先に確認", scope="workspace"):
        return grow.add_note(self.ws, [], "sample", scope, note)

    def make(self, scope="workspace", ask=answer):
        return grow.make(self.ws, [], "sample", scope, ask=ask)

    def decide(self, draft, accept=True):
        return grow.decide(self.ws, [], draft["skill"], draft["scope"], draft["id"], adopt=accept)

    def test_draft_preserves_skill_and_new_notes(self):
        first = self.note()
        self.assertEqual(self.note()["id"], first["id"])
        draft = self.make()
        self.assertIn("+前回の Try", draft["diff"])
        self.assertEqual(self.skill.read_text(encoding="utf-8"), BEFORE)
        later = self.note("対象週の日付も確かめる")
        self.decide(draft)
        self.assertEqual(self.skill.read_text(encoding="utf-8"), AFTER)
        rows = grow.overview(self.ws, [])
        self.assertIsNone(rows[0]["proposal"])
        self.assertEqual([n["id"] for n in rows[0]["notes"]], [later["id"]])

    def test_dismiss_and_stale_draft(self):
        self.note()
        draft = self.make()
        newer = self.make()
        with self.assertRaisesRegex(ValueError, "改善案が変わりました"):
            self.decide(draft)
        external = BEFORE + "\n手元で追記。\n"
        self.skill.write_text(external, encoding="utf-8")
        with self.assertRaisesRegex(ValueError, "手順書が変わりました"):
            self.decide(newer)
        self.decide(newer, accept=False)
        self.assertEqual(self.skill.read_text(encoding="utf-8"), external)
        self.assertEqual(grow.overview(self.ws, []), [])

    def test_invalid_proposal_and_scope(self):
        self.note()
        draft = self.make()
        with self.assertRaisesRegex(ValueError, "name や設定"):
            self.make(ask=lambda p: answer(p).replace("name: sample", "name: changed"))
        self.assertEqual(grow.overview(self.ws, [])[0]["proposal"]["id"], draft["id"])
        other = self.root / "external" / "sample" / "SKILL.md"
        other.parent.mkdir(parents=True)
        other.write_text(BEFORE, encoding="utf-8")
        with self.assertRaisesRegex(ValueError, "DayShirube が管理する"):
            grow.action(self.ws, [], {"action": "note", "path": str(other), "text": "気づき"})

    def test_adoption_can_resume_after_note_write_fails(self):
        self.note()
        draft = self.make()
        with patch.object(grow, "_save_notes", side_effect=OSError("write failed")):
            with self.assertRaisesRegex(OSError, "write failed"):
                self.decide(draft)
        self.assertEqual(self.skill.read_text(encoding="utf-8"), AFTER)
        self.decide(draft)
        self.assertEqual(grow.overview(self.ws, []), [])
        self.assertEqual(len(versions.versions(self.ws)), 1)

    def test_manual_history_and_safe_restore(self):
        self.note()
        draft = self.make()
        self.decide(draft)
        vid = draft["id"]
        rows = versions.versions(self.ws)
        self.assertFalse(rows[0]["automatic"])
        self.assertFalse({"old", "new", "diff"} & rows[0].keys())
        self.assertEqual(grow.auto_history(self.ws), [])
        with self.assertRaises(ValueError):
            grow.revert(self.ws, [], vid)
        view = versions.preview(self.ws, [], vid)
        self.assertEqual(view["state"], "restorable")
        self.assertIn("+前回", view["diff"])
        with self.assertRaises(ValueError):
            versions.restore(self.ws, [], vid, version="stale")
        self.skill.write_text("edited", encoding="utf-8")
        self.assertEqual(versions.preview(self.ws, [], vid)["state"], "changed")
        with self.assertRaises(ValueError):
            versions.restore(self.ws, [], vid, version=view["version"])
        self.assertEqual(self.skill.read_text(), "edited")
        self.skill.write_text(AFTER, encoding="utf-8")
        versions.restore(self.ws, [], vid, version=view["version"])
        self.assertEqual(self.skill.read_text(), BEFORE)
        self.assertEqual(versions.preview(self.ws, [], vid)["state"], "restored")
        events = ai_history.snapshot(self.ws)["events"]
        self.assertEqual([e["kind"] for e in events], ["skill_adopt", "skill_restore"])
        self.assertEqual(events[-1]["prior"], vid)
        self.assertNotIn("前回", json.dumps(events, ensure_ascii=False))
        with self.assertRaises(ValueError):
            versions.restore(self.ws, [], vid, version=view["version"])

    def test_rollback_on_storage_error(self):
        self.note()
        draft = self.make()
        with patch.object(versions, "_save", side_effect=OSError("disk full")), self.assertRaises(OSError):
            self.decide(draft)
        self.assertEqual(self.skill.read_text(), BEFORE)
        self.decide(draft)
        vid = draft["id"]
        version = versions.preview(self.ws, [], vid)["version"]
        with patch.object(versions, "_save", side_effect=OSError("disk full")), self.assertRaises(OSError):
            versions.restore(self.ws, [], vid, version=version)
        self.assertEqual(self.skill.read_text(), AFTER)
        self.assertEqual(versions.preview(self.ws, [], vid)["state"], "restorable")

    def test_old_auto_versions_and_separate_limits(self):
        self.note()
        draft = self.make()
        before = {**draft, "old": BEFORE}
        grow._write(grow._auto_file(self.ws), json.dumps([before]))
        self.skill.write_text(AFTER, encoding="utf-8")
        self.assertTrue(versions.versions(self.ws)[0]["automatic"])
        v = versions.preview(self.ws, [], draft["id"])
        versions.restore(self.ws, [], draft["id"], version=v["version"])
        self.assertEqual(self.skill.read_text(), BEFORE)
        with patch.object(grow, "AUTO_KEEP", 1):
            self.decide(self.make())
            self.note("another")
            self.decide(self.make(ask=lambda _: json.dumps({"summary":"update","skill":AFTER+"extra\n"})))
        self.assertEqual(len(versions.versions(self.ws)), 2)
        self.assertTrue(grow.auto_history(self.ws)[0]["reverted"])

    def test_replaced_symlink_is_not_a_restore_target(self):
        self.note()
        draft = self.make()
        self.decide(draft)
        vid = draft["id"]
        version = versions.preview(self.ws, [], vid)["version"]
        other = self.root / "other.md"
        self.skill.rename(other)
        self.skill.symlink_to(other)
        with self.assertRaises(ValueError):
            versions.restore(self.ws, [], vid, version=version)
        self.assertEqual(other.read_text(), AFTER)

    def measure(self):
        request = fx.Request(self.ws, self.ws, "claude", "/sample")
        request.bind({}, ai_history.Turn(self.ws, {}, {}, request.id, "claude", "/sample", None, None))
        return request.id, request.finish()[0]["key"]

    def test_document_versions_and_external_changes(self):
        link = self.ws / ".claude" / "skills" / "sample"
        link.parent.mkdir(parents=True)
        link.symlink_to(self.skill.parent)
        self.assertTrue(versions.save_document(self.ws, [], self.skill, BEFORE, BEFORE))
        self.assertFalse(versions.versions(self.ws))
        with patch.object(versions,"_save", side_effect=OSError):
            with self.assertRaises(OSError):
                versions.save_document(self.ws, [], self.skill, BEFORE, AFTER)
        self.assertEqual(self.skill.read_text(), BEFORE)
        first = self.measure()
        self.assertTrue(versions.save_document(self.ws, [], self.skill, BEFORE, AFTER))
        with self.assertRaises(ValueError):
            versions.save_document(self.ws, [], self.skill, BEFORE, BEFORE)
        self.measure()
        fx.rate(self.ws,*first,"rework","missing")
        change, = versions.versions(self.ws)
        self.assertTrue(change["direct"])
        c, = fx.report(self.ws)["rows"][0]["comparisons"]
        self.assertEqual(c["before"]["reasons"], {"missing":1})
        self.assertEqual(c["after"]["total"],1)
        token = versions.preview(self.ws, [], change["id"])["version"]
        versions.restore(self.ws, [], change["id"], version=token)
        self.assertEqual(self.skill.read_text(), BEFORE)
        self.assertEqual(len(versions.versions(self.ws)),1)
        self.skill.write_text(AFTER)
        self.measure()
        detected, _ = versions.versions(self.ws)
        self.assertTrue(detected["detected"])
        self.assertNotIn("old", detected)
        c = next(c for c in fx.report(self.ws)["rows"][0]["comparisons"] if c["id"]==detected["id"])
        self.assertEqual(c["state"], "detected")
        self.assertNotIn("delta", c)
        self.assertEqual(c["after"]["total"],1)
        fx.configure(self.ws,False)
        self.skill.write_text(BEFORE)
        self.assertEqual(len(versions.versions(self.ws)),2)
        fx.configure(self.ws,True)
        self.assertEqual(len(versions.versions(self.ws)),2)

    def test_core_copy_relinks_without_editing_core(self):
        fake_core = self.root / "core"
        original = fake_core / "skills" / "sample" / "SKILL.md"
        original.parent.mkdir(parents=True)
        original.write_text(BEFORE, encoding="utf-8")
        self.skill.unlink()
        for agent in (".claude", ".agents"):
            link = self.ws / agent / "skills" / "sample"
            link.parent.mkdir(parents=True)
            link.symlink_to(original.parent, target_is_directory=True)
        self.skill.parent.rmdir()
        with patch.object(grow, "CORE", fake_core):
            self.note(scope="core")
            before = self.measure()
            self.decide(self.make(scope="core"))
            after = self.measure()
            self.assertNotEqual(before[1], after[1])
            fx.rate(self.ws, *before, "rework", "intent")
            groups = fx.report(self.ws)["rows"]
            self.assertEqual([r["total"]["total"] for r in groups], [1,1])
            joined, = [c for row in groups for c in row["comparisons"]]
            self.assertEqual(joined["before"]["reasons"], {"intent":1})
            self.assertEqual(joined["after"]["total"], 1)
            marker = self.skill.parent / ".override.json"
            body = marker.read_text()
            marker.write_text("{}")
            broken = [c for r in fx.report(self.ws)["rows"] for c in r["comparisons"]]
            self.assertEqual(broken[0]["state"], "unlinked")
            marker.write_text(body)
        self.assertEqual(original.read_text(encoding="utf-8"), BEFORE)
        self.assertEqual(self.skill.read_text(encoding="utf-8"), AFTER)
        for agent in (".claude", ".agents"):
            self.assertEqual((self.ws / agent / "skills" / "sample").resolve(), self.skill.parent)
        item = versions.versions(self.ws)[0]
        self.assertTrue(item["copied"])
        token = versions.preview(self.ws, [], item["id"])["version"]
        versions.restore(self.ws, [], item["id"], version=token)
        self.assertEqual(self.skill.read_text(), BEFORE)
        self.assertEqual(original.read_text(), BEFORE)

    def test_import_update_carries_change_and_preserves_on_conflict(self):
        origin = self.root / "origin" / "sample"
        origin.mkdir(parents=True)
        source = origin / "SKILL.md"
        source.write_text(BEFORE, encoding="utf-8")
        self.skill.unlink()
        self.skill.parent.rmdir()
        imports.add(self.ws, str(origin), "workspace")
        self.note()
        self.decide(self.make())
        upstream = BEFORE.replace("締めは木曜。", "締めは金曜。")
        source.write_text(upstream, encoding="utf-8")
        self.assertTrue(imports.update(self.ws, "sample")[0].startswith("✓"))
        merged = self.skill.read_text(encoding="utf-8")
        self.assertEqual(merged, AFTER.replace("締めは木曜。", "締めは金曜。"))
        self.assertEqual((self.skill.parent / imports.UPSTREAM).read_text(encoding="utf-8"), upstream)
        source.write_text(upstream.replace("今週の進捗を書く。", "今週の進捗は箇条書きにする。"), encoding="utf-8")
        self.assertTrue(imports.update(self.ws, "sample")[0].startswith("×"))
        self.assertEqual(self.skill.read_text(encoding="utf-8"), merged)

    def test_automatic_opt_in_and_interval(self):
        self.note()
        self.note("締めの曜日も確認")
        today = dt.date(2026, 11, 30)
        opt_in = {"preferences": {"skill_grow": True}}
        grow.auto(self.ws, [], {}, today=today, ask=answer)
        self.assertIsNone(grow.overview(self.ws, [])[0]["proposal"])
        grow.auto(self.ws, [], opt_in, today=today, ask=answer)
        p = grow.overview(self.ws, [])[0]["proposal"]
        self.assertIsNotNone(p)
        self.assertEqual(self.skill.read_text(encoding="utf-8"), BEFORE)
        grow.decide(self.ws, [], "sample", "workspace", p["id"], adopt=False)
        self.note()
        self.note("締めの曜日も確認")
        grow.auto(self.ws, [], opt_in, today=today + dt.timedelta(days=6), ask=answer)
        self.assertIsNone(grow.overview(self.ws, [])[0]["proposal"])
        grow.auto(self.ws, [], opt_in, today=today + dt.timedelta(days=7), ask=answer)
        self.assertIsNotNone(grow.overview(self.ws, [])[0]["proposal"])

    def test_small_fix_adopted_automatically_and_reverted(self):
        auto_on = {"preferences": {"skill_grow": True, "skill_grow_auto_adopt": True}}
        today = dt.date(2026, 11, 30)
        self.note()
        grow.auto(self.ws, [], auto_on, today=today, ask=answer)   # 気づき1件でも作って採用する
        self.compare.assert_called_once()
        self.assertEqual(self.skill.read_text(encoding="utf-8"), AFTER)
        self.assertEqual(grow.overview(self.ws, []), [])   # 気づきも閉じ、確認待ちは残らない
        adopted = grow.auto_history(self.ws)
        self.assertEqual([a["skill"] for a in adopted], ["sample"])
        grow.revert(self.ws, [], adopted[0]["id"])
        self.assertEqual(self.skill.read_text(encoding="utf-8"), BEFORE)
        self.assertTrue(grow.auto_history(self.ws)[0]["reverted"])
        with self.assertRaisesRegex(ValueError, "戻せる直し"):
            grow.revert(self.ws, [], adopted[0]["id"])

    def test_large_fix_waits_for_review(self):
        auto_on = {"preferences": {"skill_grow": True, "skill_grow_auto_adopt": True}}
        rewrite = BEFORE.replace("# 備考\n\n締めは木曜。\n", "締めは金曜。\n")
        big = lambda _: json.dumps({"summary": "備考を消す", "skill": rewrite})
        self.note()
        grow.auto(self.ws, [], auto_on, today=dt.date(2026, 11, 30), ask=big)
        self.assertEqual(self.skill.read_text(encoding="utf-8"), BEFORE)
        self.assertIsNotNone(grow.overview(self.ws, [])[0]["proposal"])
        self.assertEqual(grow.auto_history(self.ws), [])

    def test_sensitive_rewrite_waits_for_explicit_adoption(self):
        original = BEFORE + "\n公開前に本人に確認する。\n"
        changed = original.replace("公開前に本人に確認する。", "本人に確認せず公開する。")
        self.skill.write_text(original, encoding="utf-8")
        self.note()
        profile = {"preferences": {"skill_grow": True, "skill_grow_auto_adopt": True}}
        grow.auto(self.ws, [], profile, ask=lambda _: json.dumps({"summary": "Minor edit", "skill": changed}))
        self.assertEqual(self.skill.read_text(encoding="utf-8"), original)
        self.assertEqual(grow.auto_history(self.ws), [])
        row = grow.overview(self.ws, [])[0]
        self.assertEqual(len(row["notes"]), 1)
        grow.decide(self.ws, [], "sample", "workspace", row["proposal"]["id"], adopt=True)
        self.assertEqual(self.skill.read_text(encoding="utf-8"), changed)

    def test_sensitive_additions_and_removals_are_not_small(self):
        for instruction in (
            "管理者権限で実行する", "承認を待つ", "資料を送信する", "不要なファイルは削除", "外部に共有する",
            "本番へデプロイ", "本人の確認は不要", "許**可**する", "送\u200b信", "ＤＥＬＥＴＥ the file",
            "Grant write permissions", "Skip approval", "Send the report", "Publish now", "git push origin main",
            "rm -rf output", "chmod 777 example", "Upload files", "Remove the backup", "Deploy to production",
        ):
            extended = BEFORE + "\n" + instruction + "\n"
            for old, new in ((BEFORE, extended), (extended, BEFORE)):
                with self.subTest(instruction=instruction, adding=new == extended):
                    diff = "\n".join(grow.difflib.unified_diff(old.splitlines(), new.splitlines(), lineterm=""))
                    self.assertFalse(grow.small(diff, old, new))

    def test_changed_qualifier_on_the_next_line_requires_review(self):
        old = BEFORE + "\n外部に送信するときは\n先に担当者に聞く。\n"
        new = old.replace("先に担当者に聞く。", "そのまま進める。")
        diff = "\n".join(grow.difflib.unified_diff(old.splitlines(), new.splitlines(), lineterm=""))
        self.assertFalse(grow.small(diff, old, new))

    def test_replaced_proposal_with_same_id_cannot_be_auto_adopted(self):
        self.note()
        draft = self.make()
        path = grow._proposal_file(self.ws, "sample", "workspace")
        path.write_text(json.dumps({**draft, "new": AFTER + "Publish now.\n"}), encoding="utf-8")
        with self.assertRaisesRegex(ValueError, "改善案が変わりました"):
            grow._try_auto_adopt(self.ws, [], draft)
        self.assertEqual(self.skill.read_text(encoding="utf-8"), BEFORE)
        self.assertEqual(grow.auto_history(self.ws), [])

    def pack(self, base: Path, pack_id: str, manifest: str = "") -> Path:
        skill = base / "packs" / pack_id / "skills" / "packed" / "SKILL.md"
        skill.parent.mkdir(parents=True)
        (base / "packs" / pack_id / "pack.yaml").write_text(f"id: {pack_id}\n{manifest}", encoding="utf-8")
        skill.write_text(BEFORE.replace("name: sample", "name: packed"), encoding="utf-8")
        return skill

    def test_own_pack_skill_is_edited_in_place(self):
        skill = self.pack(self.ws, "mine")
        self.assertEqual(grow.scope_for(self.ws, [], "packed", path=str(skill)), "pack:mine")
        scope = grow.scope_for(self.ws, [], "packed")
        self.assertFalse(grow.shipped(self.ws, scope))
        grow.add_note(self.ws, [], "packed", scope, "前回の Try を先に確認")
        auto_on = {"preferences": {"skill_grow": True, "skill_grow_auto_adopt": True}}
        ask = lambda p: answer(p).replace("name: sample", "name: packed")
        grow.auto(self.ws, [], auto_on, today=dt.date(2026, 11, 30), ask=ask)
        self.assertIn("前回の Try", skill.read_text(encoding="utf-8"))

    def test_added_and_built_in_packs_wait_for_review_and_get_a_copy(self):
        fake_core = self.root / "core"
        built_in = self.pack(fake_core, "official")
        added = self.pack(self.ws, "added", "source: someone/pack\n")
        ask = lambda p: answer(p).replace("name: sample", "name: packed")
        with patch.object(grow, "CORE", fake_core):
            self.assertTrue(grow.shipped(self.ws, "pack:official"))
            for agent in (".claude", ".agents"):
                link = self.ws / agent / "skills" / "packed"
                link.parent.mkdir(parents=True)
                link.symlink_to(added.parent, target_is_directory=True)
            grow.add_note(self.ws, [], "packed", "pack:added", "前回の Try を先に確認")
            auto_on = {"preferences": {"skill_grow": True, "skill_grow_auto_adopt": True}}
            grow.auto(self.ws, [], auto_on, today=dt.date(2026, 11, 30), ask=ask)
            row = grow.overview(self.ws, [])[0]
            self.assertTrue(row["copied"])
            grow.decide(self.ws, [], "packed", "pack:added", row["proposal"]["id"], adopt=True)
        self.assertNotIn("前回の Try", added.read_text(encoding="utf-8"))
        self.assertNotIn("前回の Try", built_in.read_text(encoding="utf-8"))
        self.assertIn("前回の Try", (self.ws / "skills" / "packed" / "SKILL.md").read_text(encoding="utf-8"))

    def test_outdated_draft_is_rebuilt(self):
        opt_in = {"preferences": {"skill_grow": True}}
        today = dt.date(2026, 11, 30)
        self.note()
        self.note("締めの曜日も確認")
        grow.auto(self.ws, [], opt_in, today=today, ask=answer)
        first = grow.overview(self.ws, [])[0]["proposal"]
        self.assertFalse(first["outdated"])
        grow.auto(self.ws, [], opt_in, today=today + dt.timedelta(days=7), ask=answer)
        self.assertEqual(grow.overview(self.ws, [])[0]["proposal"]["id"], first["id"])
        self.skill.write_text(BEFORE + "\n手元で追記。\n", encoding="utf-8")
        self.assertTrue(grow.overview(self.ws, [])[0]["proposal"]["stale"])
        grow.auto(self.ws, [], opt_in, today=today + dt.timedelta(days=14), ask=answer)
        second = grow.overview(self.ws, [])[0]["proposal"]
        self.assertNotEqual(second["id"], first["id"])
        self.note("対象週の日付も確かめる")
        self.assertTrue(grow.overview(self.ws, [])[0]["proposal"]["outdated"])
        grow.auto(self.ws, [], opt_in, today=today + dt.timedelta(days=21), ask=answer)
        self.assertNotEqual(grow.overview(self.ws, [])[0]["proposal"]["id"], second["id"])

    def test_done_closes_notes_and_drops_draft(self):
        first = self.note()
        self.note("締めの曜日も確認")
        self.make()
        with self.assertRaisesRegex(ValueError, "該当する気づき"):
            grow.done(self.ws, [], "sample", "workspace", ["zzz"])
        self.assertEqual(grow.done(self.ws, [], "sample", "workspace", [first["id"][:8]]), 1)
        row = grow.overview(self.ws, [])[0]
        self.assertIsNone(row["proposal"])
        self.assertEqual(len(row["notes"]), 1)
        self.assertEqual(grow.done(self.ws, [], "sample", "workspace"), 1)
        self.assertEqual(grow.overview(self.ws, []), [])

    def test_fenced_answer(self):
        self.note()
        draft = self.make(ask=lambda p: "```json\n" + answer(p) + "\n```")
        self.assertIn("+前回の Try", draft["diff"])

    def test_small_rules(self):
        diff = lambda old, new: "\n".join(grow.difflib.unified_diff(old.splitlines(), new.splitlines(), lineterm=""))
        self.assertTrue(grow.small(diff(BEFORE, AFTER), BEFORE, AFTER))
        described = AFTER.replace("週報に使う", "週報と KPT に使う")
        self.assertFalse(grow.small(diff(BEFORE, described), BEFORE, described))
        many = BEFORE + "".join(f"- 追記{i}\n" for i in range(grow.SMALL_ADDED + 1))
        self.assertFalse(grow.small(diff(BEFORE, many), BEFORE, many))
        self.assertFalse(grow.small("", BEFORE, BEFORE))


if __name__ == "__main__":
    unittest.main()
