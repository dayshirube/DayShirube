"""チャットの依頼に合うスキルの選択（tools/skill_pick.py）: 使えるスキルの集め方・確率からの選び方・オフや失敗のとき。API にはつながない。"""
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest import mock

CORE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(CORE / 'tools'))
import decide  # noqa: E402
import skill_pick as sp  # noqa: E402


def skill(d: Path, name: str, desc: str):
    (d / name).mkdir(parents=True)
    (d / name / 'SKILL.md').write_text(f'---\nname: {name}\ndescription: {desc}\n---\n')


def answer(choice, probs):
    return {'answers': [{'type': 'choice', 'choice': choice, 'confidence': max(probs.values()),
                         'probabilities': [{'value': k, 'probability': v} for k, v in probs.items()]}]}


class SkillPick(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        root = Path(self.tmp.name).resolve()
        self.home, self.ws, self.work = root / 'home', root / 'ws', root / 'work'
        skill(self.home / '.claude/skills', 'debugging', 'バグのとき')
        skill(self.home / '.agents/skills', 'shared', 'shared')
        skill(self.ws / '.claude/skills', 'morning', '朝の計画')
        skill(self.work / '.claude/skills', 'debugging', 'このフォルダのデバッグ')
        (self.work / '.claude/skills/nodesc').mkdir()
        (self.work / '.claude/skills/nodesc/SKILL.md').write_text('# 説明なし\n')
        self.p = [mock.patch.dict(os.environ, CODEX_HOME='', CLAUDE_CONFIG_DIR=''),
                  mock.patch.object(Path, 'home', return_value=self.home),
                  mock.patch.object(decide, '_key', return_value='k'),
                  mock.patch.object(decide, '_record', return_value=0.0001)]
        for x in self.p:
            x.start()

    def tearDown(self):
        for x in self.p:
            x.stop()
        self.tmp.cleanup()

    def test_core_catalog_and_delivery(self):
        import skill_effects
        bundled = list((CORE / "skills").glob("*/SKILL.md"))
        self.assertTrue(bundled)
        for agent in ("claude", "codex", "codex-api"):
            here = {s["name"]: s for s in sp.available(self.ws, CORE, agent)}
            for path in bundled:
                name = path.parent.name
                self.assertEqual(here[name]["scope"], "folder")
                self.assertEqual(sp.document(self.ws, CORE, agent, name).resolve(), path)
                self.assertEqual(skill_effects._identify(self.ws, CORE, name, agent),
                                 skill_effects._identify(self.ws, CORE, name, "claude"))

    def test_core_boundaries(self):
        skill(self.work / "skills", "shared", "bundled")
        skill(self.work / "skills", "only", "bundled")
        with mock.patch.object(sp, "CORE", self.work):
            def catalog(cwd):
                return {s["name"]: s["description"] for s in sp.available(self.ws, cwd, "codex")}
            self.assertEqual(catalog(self.work)["shared"], "bundled")
            self.assertNotIn("debugging", catalog(self.work))
            self.assertNotIn("only", catalog(self.ws))
            skill(self.work / ".agents/skills", "shared", "override")
            self.assertEqual(catalog(self.work)["shared"], "override")

    def test_available(self):
        here = {s['name']: s for s in sp.available(self.ws, self.work, 'claude')}
        self.assertEqual(set(here), {'debugging'})   # ワークスペースのスキルは作業フォルダでは読まない・説明の無いものは除く
        self.assertEqual(here['debugging']['description'], 'このフォルダのデバッグ')   # 近い場所が優先
        self.assertEqual({s['name'] for s in sp.available(self.ws, self.ws, 'claude')}, {'debugging', 'morning'})

    def test_agent_scoped_selection_and_version(self):
        import skill_effects
        skill(self.home / '.codex/skills', 'legacy', 'user skill')
        work = self.work / "with spaces"
        skill(work / '.agents/skills', 'shared', 'local override')
        path = work / '.agents/skills/shared/SKILL.md'
        for agent in ('codex', 'codex-api', 'codex-' + 'b'*32, 'antigravity'):
            with self.subTest(agent=agent):
                candidates = {x['name']:x['description'] for x in sp.available(self.ws, work, agent)}
                self.assertEqual(candidates.pop('shared'), 'local override')
                self.assertEqual(candidates, {'legacy':'user skill'} if agent == 'codex' else {})
                self.assertEqual(skill_effects._identify(self.ws, work, 'shared', agent)[1],
                                 skill_effects._hash(path.read_text()))
        on = {'preferences': {'skill_pick': True}}
        with mock.patch.object(decide, 'call', return_value=(answer('shared', {'shared':.99}), .1)) as call:
            text, event = sp.for_chat(self.ws, on, work, 'choose a skill', 'codex')
        self.assertIn(str(path), text)
        self.assertNotIn(str(work), repr(call.call_args))
        self.assertNotIn(str(work), repr(event))
        self.assertNotIn('SKILL.md', (self.ws / '.bridge/skill_picks.jsonl').read_text())
        self.assertIsNone(skill_effects._identify(self.ws, self.ws, 'morning', 'codex'))

    def test_disappearing_document_is_not_suggested(self):
        def disappear(*args, **kwargs):
            (self.ws / '.claude/skills/morning/SKILL.md').unlink()
            return answer('morning', {'morning':.99}), .1
        measured = {}
        with mock.patch.object(decide, 'call', side_effect=disappear):
            text, event = sp.for_chat(self.ws, {'preferences': {'skill_pick': True}}, self.ws,
                                      'choose a skill', 'claude', measurement=measured)
        self.assertEqual(text, '')
        self.assertEqual(measured['state'], 'failed')
        self.assertNotIn('morning', str(event))

    def test_unlisted_suggestion_is_never_delivered(self):
        with mock.patch.object(decide, 'call', return_value=(answer('morning', {'morning':.99}), .1)):
            text, event = sp.for_chat(self.ws, {'preferences': {'skill_pick': True}}, self.ws, 'choose a skill', 'codex')
        self.assertEqual(text, '')
        self.assertNotIn('morning', str(event))

    def test_pick(self):
        sk = sp.available(self.ws, self.ws, 'claude')
        cases = [
            (answer('debugging', {'debugging': 0.7, 'morning': 0.3, sp.NONE: 0.0}), ['debugging', 'morning']),
            (answer('debugging', {'debugging': 0.6, sp.NONE: 0.3, 'morning': 0.1}), ['debugging']),   # 「なし」より下は渡さない
            (answer(sp.NONE, {sp.NONE: 0.9, 'debugging': 0.1}), []),
            (answer('debugging', {'debugging': 0.3, 'morning': 0.29}), []),   # 1つ目も自信が低いなら渡さない
        ]
        for d, want in cases:
            with mock.patch.object(decide, 'call', return_value=(d, 0.2)) as call:
                self.assertEqual([x['name'] for x in sp.pick(self.ws, '依頼', sk)['skills']], want)
            choices = call.call_args[0][1][0]['choices']
            self.assertEqual([c['value'] for c in choices], ['debugging', 'morning', sp.NONE])

    def test_for_chat(self):
        on = {'preferences': {'skill_pick': True}}
        with mock.patch.object(decide, 'call') as call:
            self.assertEqual(sp.for_chat(self.ws, {}, self.ws, '依頼', 'claude'), ('', None))   # 既定はオフ
            self.assertEqual(sp.for_chat(self.ws, {**on, 'bridge_ai': False}, self.ws, '依頼', 'claude'), ('', None))
            for ack in ('続けて', 'はい、お願いします', 'OK！', 'うん', ' '):   # 相づちは選ばない
                self.assertEqual(sp.for_chat(self.ws, on, self.ws, ack, 'claude'), ('', None))
            call.assert_not_called()
        with mock.patch.object(decide, 'call', return_value=(answer('morning', {'morning': 0.9, sp.NONE: 0.1}), 0.2)):
            text, ev = sp.for_chat(self.ws, on, self.ws, '朝の計画を立てて', 'claude')
        self.assertIn('/morning', text)
        self.assertEqual(ev['k'], 'skill_pick')
        self.assertIn('個人の OpenAI API キー', ev['name'])
        self.assertIn('/morning（0.90）', ev['text'])
        self.assertIn('"morning"', (self.ws / '.bridge/skill_picks.jsonl').read_text())
        with mock.patch.object(decide, 'call', side_effect=RuntimeError('つながりません')):
            text, ev = sp.for_chat(self.ws, on, self.ws, '依頼', 'codex')
        self.assertEqual(text, '')   # 失敗してもチャットは止めない
        self.assertIn('自動選択ができなかった', ev['text'])
        self.assertNotIn('つながりません', ev['text'])
        with mock.patch.object(decide, 'call', return_value=({'answers': []}, 0.2)):
            hint, event = sp.for_chat(self.ws, on, self.ws, '依頼', 'codex')
        self.assertEqual(hint, '')
        self.assertIn('自動選択ができなかった', event['text'])

    def test_cloud(self):
        """Cloud につないだチャットは、個人キーがあってもどの AI でも入口の skill_pick で選ぶ（DayShirube AI の候補は AI が読めるスキル、Claude・Codex はその場所のスキル）。"""
        import cloud_link
        import codex_api
        import bridge_ai_agent
        on = {'preferences': {'skill_pick': True}}
        conf = {'url': 'https://example.invalid', 'token': 't'}
        reply = {'choice': 'morning', 'confidence': 0.9, 'probabilities': [{'value': 'morning', 'probability': 0.9}, {'value': sp.NONE, 'probability': 0.1}]}
        with mock.patch.object(codex_api, 'openai_key', return_value=('k', 'openai-api')), mock.patch.object(cloud_link, 'load', return_value=conf), \
             mock.patch.object(bridge_ai_agent, 'skills_list', return_value=[('morning', '朝の計画'), ('doc-writing', '資料')]), \
             mock.patch.object(cloud_link, 'ask_ai', return_value=reply) as ask, mock.patch.object(decide, 'call') as direct:
            text, ev = sp.for_chat(self.ws, on, self.ws, '朝の計画を立てて', 'bridge-ai')
            self.assertIn('/morning', text)
            self.assertIn('DayShirube Cloud', ev['name'])
            direct.assert_not_called()
            self.assertEqual(ask.call_args[0][1], 'skill_pick')
            self.assertEqual([c['value'] for c in ask.call_args.kwargs['choices']], ['morning', 'doc-writing', sp.NONE])
            # Claude・Codex も Cloud で選ぶ。候補はその場所で使えるスキル（AI が読めるスキルの一覧ではない）
            ask.return_value = {'choice': 'draft', 'confidence': .9}
            for agent, folder in [('claude', '.claude'), ('codex', '.agents')]:
                skill(self.work / folder / 'skills', 'draft', 'sample')
                text, event = sp.for_chat(self.ws, on, self.work, '依頼', agent)
                self.assertIn(str(self.work / folder / 'skills/draft/SKILL.md'), text)
                self.assertNotIn(str(self.work), repr(ask.call_args))
                self.assertIn('DayShirube Cloud', event['name'])
                self.assertIn('draft', [c['value'] for c in ask.call_args.kwargs['choices']])
            self.assertEqual(ask.call_count, 3)
            direct.assert_not_called()
        # Cloud が未接続なら個人キーで選ぶ
        with mock.patch.object(cloud_link, 'load', return_value=None), \
             mock.patch.object(cloud_link, 'ask_ai') as ask, mock.patch.object(decide, 'call', return_value=(answer(sp.NONE, {sp.NONE: 1}), 0.1)) as direct, \
             mock.patch.object(decide, '_record', return_value=0):
            hint, event = sp.for_chat(self.ws, on, self.ws, '依頼', 'claude', language='en')
            self.assertEqual((hint, event), ('', None))   # 合うものが無いときはチャットに出さない（記録は残す）
            self.assertIn('"q": "依頼", "skills": []', (self.ws / '.bridge/skill_picks.jsonl').read_text())
            ask.assert_not_called()
            direct.assert_called_once()
        with mock.patch.object(cloud_link, 'load', return_value=conf), \
             mock.patch.object(cloud_link, 'ask_ai', side_effect=RuntimeError('試用枠が足りません')), \
             mock.patch.object(decide, 'call') as direct:
            text, ev = sp.for_chat(self.ws, on, self.ws, '依頼', 'bridge-ai')
        self.assertEqual(text, '')   # 試用枠が尽きても、チャットは止めない
        self.assertIn('DayShirube Cloud', ev['name'])
        self.assertIn('自動選択ができなかった', ev['text'])
        direct.assert_not_called()

    @unittest.skipIf(os.name == "nt", "POSIX file modes")
    def test_append_secures_existing_log_before_writing(self):
        with tempfile.TemporaryDirectory() as folder:
            ws = Path(folder)
            log = ws / ".bridge" / "skill_picks.jsonl"
            log.parent.mkdir()
            log.write_text("{}\n", encoding="utf-8")
            log.chmod(0o644)
            with mock.patch.object(os, "fchmod", side_effect=PermissionError):
                sp.record(ws, ws, "must not leak", {}, "claude")
            self.assertEqual(log.read_text(encoding="utf-8"), "{}\n")
            sp.record(ws, ws, "second", {}, "claude")
            self.assertEqual(log.stat().st_mode & 0o777, 0o600)
            rows = [json.loads(line) for line in log.read_text(encoding="utf-8").splitlines()]
            self.assertEqual((rows[0], rows[1]["q"]), ({}, "second"))

    @unittest.skipIf(os.name == "nt", "POSIX links")
    def test_log_does_not_write_or_chmod_link_targets(self):
        with tempfile.TemporaryDirectory() as folder:
            ws = Path(folder)
            target = ws / "other"
            target.write_text("{}\n", encoding="utf-8")
            target.chmod(0o644)
            for link in (os.symlink, os.link):
                with self.subTest(link=link):
                    root = ws / link.__name__
                    log = root / ".bridge" / "skill_picks.jsonl"
                    log.parent.mkdir(parents=True)
                    link(target, log)
                    sp.record(root, root, "private", {}, "claude")
                    self.assertEqual(sp.prune(root), 0)
                    self.assertEqual(target.stat().st_mode & 0o777, 0o644)
                    self.assertEqual(target.read_text(encoding="utf-8"), "{}\n")

    def test_old_requests_are_pruned(self):
        import datetime as dt
        with tempfile.TemporaryDirectory() as d:
            ws = Path(d)
            self.assertEqual(sp.prune(ws), 0)
            log = ws / ".bridge" / "skill_picks.jsonl"
            sp.record(ws, ws, "new\u2028request", {}, "claude")
            if os.name != "nt":
                self.assertEqual(log.stat().st_mode & 0o777, 0o600)
            new = log.read_text(encoding="utf-8")
            today = dt.date.today()
            row = lambda days: json.dumps({"at": f"{today - dt.timedelta(days=days)}T10:00:00", "q": f"day {days}"}) + "\n"
            log.write_text(row(31) + "broken private text\n" + row(30) + new, encoding="utf-8")
            log.chmod(0o644)
            self.assertEqual(sp.prune(ws, today), 2)
            self.assertEqual(log.read_text(encoding="utf-8"), row(30) + new)
            self.assertEqual(sp.prune(ws, today), 0)
            if os.name != "nt":
                self.assertEqual(log.stat().st_mode & 0o777, 0o600)
            self.assertEqual([x.name for x in log.parent.iterdir()], [log.name])

    def test_pruning_runs_with_the_features_off(self):
        import skill_grow
        with mock.patch.object(sp, "prune") as prune, mock.patch("time.sleep", side_effect=KeyboardInterrupt), \
                self.assertRaises(KeyboardInterrupt):
            skill_grow.loop(Path("/nowhere"), lambda: [], lambda: {})
        prune.assert_called_once()


if __name__ == '__main__':
    unittest.main()
