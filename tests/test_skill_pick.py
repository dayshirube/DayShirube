"""チャットの依頼に合うスキルの選択（tools/skill_pick.py）: 使えるスキルの集め方・確率からの選び方・オフや失敗のとき。API にはつながない。"""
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
        skill(self.ws / '.claude/skills', 'morning', '朝の計画')
        skill(self.work / '.claude/skills', 'debugging', 'このフォルダのデバッグ')
        (self.work / '.claude/skills/nodesc').mkdir()
        (self.work / '.claude/skills/nodesc/SKILL.md').write_text('# 説明なし\n')
        self.p = [mock.patch.object(Path, 'home', return_value=self.home),
                  mock.patch.object(decide, '_key', return_value='k'),
                  mock.patch.object(decide, '_record', return_value=0.0001)]
        for x in self.p:
            x.start()

    def tearDown(self):
        for x in self.p:
            x.stop()
        self.tmp.cleanup()

    def test_available(self):
        here = {s['name']: s for s in sp.available(self.ws, self.work)}
        self.assertEqual(set(here), {'debugging'})   # ワークスペースのスキルは作業フォルダでは読まない・説明の無いものは除く
        self.assertEqual(here['debugging']['description'], 'このフォルダのデバッグ')   # 近い場所が優先
        self.assertEqual({s['name'] for s in sp.available(self.ws, self.ws)}, {'debugging', 'morning'})

    def test_pick(self):
        sk = sp.available(self.ws, self.ws)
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
        """OpenAI のキーが無く Cloud につないだチャットは、どの AI でも入口の skill_pick で選ぶ（DayShirube AI の候補は AI が読めるスキル、Claude・Codex はその場所のスキル）。"""
        import cloud_link
        import codex_api
        import bridge_ai_agent
        on = {'preferences': {'skill_pick': True}}
        conf = {'url': 'https://example.invalid', 'token': 't'}
        reply = {'choice': 'morning', 'confidence': 0.9, 'probabilities': [{'value': 'morning', 'probability': 0.9}, {'value': sp.NONE, 'probability': 0.1}]}
        with mock.patch.object(codex_api, 'openai_key', return_value=(None, None)), mock.patch.object(cloud_link, 'load', return_value=conf), \
             mock.patch.object(bridge_ai_agent, 'skills_list', return_value=[('morning', '朝の計画'), ('doc-writing', '資料')]), \
             mock.patch.object(cloud_link, 'ask_ai', return_value=reply) as ask, mock.patch.object(decide, 'call') as direct:
            text, ev = sp.for_chat(self.ws, on, self.ws, '朝の計画を立てて', 'bridge-ai')
            self.assertIn('/morning', text)
            self.assertIn('DayShirube Cloud', ev['name'])
            direct.assert_not_called()
            self.assertEqual(ask.call_args[0][1], 'skill_pick')
            self.assertEqual([c['value'] for c in ask.call_args.kwargs['choices']], ['morning', 'doc-writing', sp.NONE])
            # Claude・Codex も Cloud で選ぶ。候補はその場所で使えるスキル（AI が読めるスキルの一覧ではない）
            for agent in ('claude', 'codex'):
                with mock.patch.object(sp, 'available', return_value=[{'name': 'draft', 'description': '文面', 'scope': 'app'}]):
                    sp.for_chat(self.ws, on, self.ws, '依頼', agent)
                self.assertEqual([c['value'] for c in ask.call_args.kwargs['choices']], ['draft', sp.NONE])
            self.assertEqual(ask.call_count, 3)
            direct.assert_not_called()
        # キーがあれば Cloud につないでいても、今までどおり自分のキーで選ぶ
        with mock.patch.object(codex_api, 'openai_key', return_value=('k', 'openai-api')), mock.patch.object(cloud_link, 'load', return_value=conf), \
             mock.patch.object(cloud_link, 'ask_ai') as ask, mock.patch.object(decide, 'call', return_value=(answer(sp.NONE, {sp.NONE: 1}), 0.1)) as direct, \
             mock.patch.object(decide, '_record', return_value=0):
            hint, event = sp.for_chat(self.ws, on, self.ws, '依頼', 'claude', language='en')
            self.assertEqual(hint, '')
            self.assertEqual(event['name'], 'Skill selection (Personal OpenAI API key)')
            self.assertEqual(event['text'], 'No matching skill for this request')
            ask.assert_not_called()
            direct.assert_called_once()
        with mock.patch.object(codex_api, 'openai_key', return_value=(None, None)), mock.patch.object(cloud_link, 'load', return_value=conf), \
             mock.patch.object(cloud_link, 'ask_ai', side_effect=RuntimeError('試用枠が足りません')):
            text, ev = sp.for_chat(self.ws, on, self.ws, '依頼', 'bridge-ai')
        self.assertEqual(text, '')   # 試用枠が尽きても、チャットは止めない
        self.assertIn('DayShirube Cloud', ev['name'])
        self.assertIn('自動選択ができなかった', ev['text'])

    def test_rejected_key_uses_cloud_skills_only_for_dayshirube_ai(self):
        import bridge_ai_agent
        import cloud_link
        on = {'preferences': {'skill_pick': True}}
        conf = {'url': 'https://example.invalid', 'token': 't'}
        with mock.patch.object(sp, '_cloud_conf', return_value=None), \
             mock.patch.object(decide, 'call', side_effect=decide.AuthenticationError('401')), \
             mock.patch.object(cloud_link, 'load', return_value=conf), \
             mock.patch.object(bridge_ai_agent, 'skills_list', return_value=[('sparring', '企画を一緒に考える')]), \
             mock.patch.object(cloud_link, 'ask_ai', return_value={'choice': 'sparring', 'confidence': 0.99}) as ask:
            hint, event = sp.for_chat(self.ws, on, self.ws, '新しい企画を一緒に考えたい', 'bridge-ai')
            self.assertIn('/sparring', hint)
            self.assertIn('DayShirube Cloud', event['name'])
            self.assertIn('/sparring（0.99）', event['text'])
            self.assertEqual([c['value'] for c in ask.call_args.kwargs['choices']], ['sparring', sp.NONE])
            hint, event = sp.for_chat(self.ws, on, self.ws, '新しい企画を一緒に考えたい', 'codex')
            self.assertEqual(hint, '')
            self.assertIn('個人の OpenAI API キー', event['name'])
            self.assertIn('自動選択ができなかった', event['text'])
            ask.assert_called_once()


if __name__ == '__main__':
    unittest.main()
