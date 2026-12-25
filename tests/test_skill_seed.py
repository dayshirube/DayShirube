"""合うスキルが無かった依頼から新しいスキルの案を作る（tools/skill_seed.py）。AI と Claude Code にはつながない。"""
import datetime as dt
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest import mock

CORE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(CORE / "tools"))
import skill_grow as grow  # noqa: E402
import skill_import  # noqa: E402
import skill_seed as seed  # noqa: E402

TODAY = dt.date(2026, 12, 9)
SKILL = "---\nname: deploy-dev\ndescription: 開発環境への配備のとき。「dev に配備して」など\n---\n\n# 手順\n\n- テストを通してから配備する\n"
ON = {"preferences": {"skill_pick": True, "skill_seed": True}}


def answer(seeds):
    return lambda payload: json.dumps({"seeds": seeds})


class SkillSeed(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name).resolve()
        self.home, self.ws, self.work = root / "home", root / "ws", root / "work"
        for d in (self.home, self.ws / ".bridge", self.work):
            d.mkdir(parents=True)
        for p in (mock.patch.object(Path, "home", return_value=self.home),
                  mock.patch.object(skill_import, "USER_LINKS", (self.home / ".claude/skills",))):
            p.start()
            self.addCleanup(p.stop)

    def log(self, cwd, *qs, skills=()):
        with (self.ws / ".bridge/skill_picks.jsonl").open("a", encoding="utf-8") as f:
            for i, q in enumerate(qs):
                f.write(json.dumps({"at": f"2026-12-0{i % 8 + 1}T10:00:00", "agent": "claude", "cwd": str(cwd),
                                    "q": q, "skills": list(skills)}, ensure_ascii=False) + "\n")

    def test_misses_skip_acks_old_and_picked(self):
        self.log(self.work, "dev に配備して", "続けて", "はい、お願いします", "本番に配備して")
        self.log(self.work, "朝の計画", skills=[{"name": "morning", "probability": 0.9}])
        with (self.ws / ".bridge/skill_picks.jsonl").open("a") as f:
            f.write(json.dumps({"at": "2026-10-01T10:00:00", "cwd": str(self.work), "q": "古い", "skills": []}) + "\n")
        got = seed.misses(self.ws, TODAY)
        self.assertEqual([r["q"] for r in got[str(self.work)]], ["dev に配備して", "本番に配備して"])

    def test_spread(self):
        rows = [{"at": f"2026-12-{d:02d}T{h:02d}:00:00", "q": f"{d}-{h}"} for d in (1, 2) for h in range(10)] + \
               [{"at": f"2026-12-09T{h:02d}:00:00", "q": f"9-{h}"} for h in range(20)]
        got = seed.spread(rows, 12)
        self.assertEqual(len(got), 12)
        self.assertEqual({r["at"][:10] for r in got}, {"2026-12-01", "2026-12-02", "2026-12-09"})   # 古い日も残る
        self.assertEqual(got, sorted(got, key=lambda r: r["at"]))
        self.assertEqual(seed.spread(rows[:5], 12), rows[:5])

    def test_target(self):
        self.assertEqual(seed.target(self.ws, [], self.ws), "workspace")
        self.assertEqual(seed.target(self.ws, [str(self.work)], self.work), str(self.work))
        self.assertEqual(seed.target(self.ws, [], self.work), "user")   # 登録していないフォルダはユーザー共通

    def test_auto_make_adopt_dismiss(self):
        self.log(self.work, "dev に配備して", "Cloud を dev に配備", "3ファイルをコミットして dev に配備して")
        self.assertEqual(seed.auto(self.ws, [str(self.work)], {"preferences": {"skill_pick": True}}, today=TODAY), [])   # off: nothing is made
        bad = {"name": "Bad Name", "summary": "x", "skill": SKILL, "examples": [0]}
        other = {"name": "other", "summary": "名前が合わない", "skill": SKILL, "examples": []}
        made = seed.auto(self.ws, [str(self.work)], ON, today=TODAY,
                         ask=answer([bad, other, {"name": "deploy-dev", "summary": "配備の手順", "skill": SKILL, "examples": [0, 2, 9]}]))
        self.assertEqual([s["name"] for s in made], ["deploy-dev"])
        self.assertEqual(made[0]["examples"], ["dev に配備して", "3ファイルをコミットして dev に配備して"])
        self.assertEqual(made[0]["scope"], str(self.work))
        # 1週間以内はもう作らない・同じ依頼は二度送らない
        self.assertEqual(seed.auto(self.ws, [str(self.work)], ON, today=TODAY, ask=answer([])), [])
        self.assertEqual(seed.misses(self.ws, TODAY, seed._state(self.ws)["since"]), {})
        row = [r for r in grow.overview(self.ws, [str(self.work)]) if r.get("seed")][0]
        self.assertEqual(row["name"], "deploy-dev")
        grow.action(self.ws, [str(self.work)], {"action": "seed_adopt", "id": row["seed"]["id"]})
        self.assertEqual((self.work / ".claude/skills/deploy-dev/SKILL.md").read_text(), SKILL)
        self.assertTrue((self.work / ".agents/skills/deploy-dev").is_symlink())
        self.assertEqual(grow.overview(self.ws, [str(self.work)]), [])
        # 見送った名前は次から案にしない
        s = seed.make(self.ws, [], str(self.ws), [{"at": "x", "q": "週次の集計"}] * 3,
                      ask=answer([{"name": "weekly-sum", "summary": "集計", "skill": SKILL.replace("deploy-dev", "weekly-sum"), "examples": []}]))[0]
        self.assertEqual(seed.decide(self.ws, s["id"], adopt=False), "スキルの案を見送りました")
        again = seed.make(self.ws, [], str(self.ws), [{"at": "x", "q": "週次の集計"}] * 3,
                          ask=answer([{"name": "weekly-sum", "summary": "集計", "skill": SKILL.replace("deploy-dev", "weekly-sum"), "examples": []}]))
        self.assertEqual(again, [])
        with self.assertRaisesRegex(ValueError, "ID が不正"):
            seed.decide(self.ws, "../x", adopt=True)

    def test_without_the_automatic_choice_the_conversations_are_read(self):
        def user(text, day=1, **more):
            at = dt.datetime(2026, 12, day, 10).astimezone().isoformat()
            return {"type": "user", "cwd": str(self.work), "timestamp": at, "message": {"content": text}, **more}

        def tool(name):
            return {"type": "assistant", "message": {"content": [{"type": "tool_use", "name": name, "input": {}}]}}
        rows = [user("dev に配備して"), tool("Bash"), user([{"type": "tool_result", "content": "done"}]),
                user("朝の計画を作って"), tool("Skill"), user("続けて"),
                user("バックグラウンドの作業が終わりました", origin={"kind": "task-notification"}),
                user("アプリが足した説明の文", isMeta=True),
                user("Cloud を dev に配備", 3), user("[Image: source: /tmp/a.png] 検証して dev に配備", 5)]
        file = self.home / ".claude/projects/work/a.jsonl"
        file.parent.mkdir(parents=True)
        file.write_text("\n".join(json.dumps(r, separators=(",", ":"), ensure_ascii=False) for r in rows), encoding="utf-8")
        with mock.patch.dict("os.environ"):
            __import__("os").environ.pop("CLAUDE_CONFIG_DIR", None)
            want = ["dev に配備して", "Cloud を dev に配備", "検証して dev に配備"]
            self.assertEqual([r["q"] for r in seed.asked(TODAY)[str(self.work)]], want)
            off = {"bridge_ai": False, "preferences": {"skill_seed": True}}
            made = seed.auto(self.ws, [str(self.work)], off, today=TODAY,
                             ask=answer([{"name": "deploy-dev", "summary": "配備", "skill": SKILL, "examples": [0, 1, 2]}]))
            self.assertEqual(made[0]["examples"], want)
            self.assertEqual(seed.asked(TODAY, seed._state(self.ws)["since"]), {})   # sent once only

    def test_new_from_chat(self):
        draft = self.work / "draft.md"
        draft.write_text(SKILL, encoding="utf-8")
        msg = seed.new(self.ws, [], "deploy-dev", draft, self.work)   # 登録していないフォルダ → ユーザー共通
        self.assertIn("追加しました", msg)
        self.assertTrue((self.ws / "skills-user/deploy-dev/SKILL.md").is_file())
        self.assertTrue((self.home / ".claude/skills/deploy-dev").is_symlink())
        with self.assertRaisesRegex(ValueError, "すでにあります"):
            seed.new(self.ws, [], "deploy-dev", draft, self.work)
        with self.assertRaisesRegex(ValueError, "同じ name"):
            seed.new(self.ws, [], "other", draft, self.work)

    def test_guidance(self):
        self.assertEqual(grow.guidance({}), "")
        self.assertIn("skill new", grow.guidance(ON))
        self.assertNotIn("skill note", grow.guidance(ON))
        both = grow.guidance({"preferences": {"skill_grow": True}})
        self.assertIn("skill new", both)
        self.assertIn("skill note", both)


if __name__ == "__main__":
    unittest.main()
