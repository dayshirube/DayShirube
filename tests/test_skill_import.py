"""外のスキルの取り込み（tools/skill_import.py と /api/skills）: 探す・置き場所ごとに入れる・移す・取り直す・外す。ネットにはつながない（手元のフォルダを出どころにする）。"""
import ast
import importlib.util
import io
import json
import os
from http.server import SimpleHTTPRequestHandler
from pathlib import Path
import sys
import tempfile
import unittest
from urllib.parse import urlencode
from unittest.mock import patch

CORE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(CORE / 'tools'))
import skill_import as si  # noqa: E402


def _headers(values):
    """本物の HTTP ヘッダと同じ型（serve は get_all で Host を数える）"""
    from email.message import Message
    m = Message()
    for k, v in values.items():
        m[k] = v
    return m


def skill(d: Path, name: str, desc: str, script: bool = False):
    d.mkdir(parents=True)
    (d / 'SKILL.md').write_text(f'---\nname: {name}\ndescription: {desc}\n---\n\n# {name}\n')
    if script:
        (d / 'run.sh').write_text('echo hi\n')


class SkillImport(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        root = Path(self.tmp.name).resolve()
        self.repo, self.ws, self.work, home = root / 'repo', root / 'ws', root / 'work', root / 'home'
        skill(self.repo / 'skills/debugging', 'debugging', 'Use when a bug appears', script=True)
        skill(self.repo / 'skills/planning', 'planning', 'Use before coding')
        skill(self.repo / 'skills/draft', 'draft', 'Same name as a core skill')
        (self.repo / 'LICENSE').write_text('MIT License\n')
        (self.ws / 'data').mkdir(parents=True)
        self.work.mkdir()
        self.links = (home / '.claude/skills', home / '.agents/skills')
        self._old = si.USER_LINKS
        si.USER_LINKS = self.links

    def tearDown(self):
        si.USER_LINKS = self._old
        self.tmp.cleanup()

    def test_scan_add_move_remove(self):
        fs = [str(self.work)]
        r = si.scan(str(self.repo), self.ws, fs)
        by = {k['name']: k for k in r['skills']}
        self.assertEqual(set(by), {'debugging', 'planning', 'draft'})
        self.assertEqual([s['file'] for s in by['debugging']['scripts']], ['run.sh'])
        self.assertTrue(by['draft']['core'])
        self.assertEqual(r['license'], 'MIT License')

        # 複数あるときは一覧だけ出して入れない
        self.assertTrue(si.add(self.ws, str(self.repo / 'skills'), 'user')[0].startswith('スキルが 3 個'))
        self.assertFalse((self.ws / 'skills-user').exists())

        # ユーザー共通: 実物は skills-user/、~/.claude/skills と ~/.agents/skills にリンク。ライセンスと出どころも置く
        out = si.add(self.ws, str(self.repo), 'user', paths=['skills/debugging', 'skills/draft'])
        self.assertTrue(any(x.startswith('× draft') for x in out))
        d = self.ws / 'skills-user/debugging'
        self.assertTrue((d / 'LICENSE').exists())
        self.assertEqual(json.loads((d / '.source.json').read_text())['path'], 'skills/debugging')
        for g in self.links:
            self.assertEqual((g / 'debugging').resolve(), d)

        # 同じスキルを別の置き場所には入れない。移すとリンクも付け替える
        self.assertTrue(si.add(self.ws, str(self.repo / 'skills/debugging'), 'workspace')[0].startswith('×'))
        si.move(self.ws, 'debugging', str(self.work), fs)
        self.assertTrue((self.work / '.claude/skills/debugging/SKILL.md').exists())
        self.assertTrue((self.work / '.agents/skills/debugging/SKILL.md').exists())
        self.assertFalse(any((g / 'debugging').is_symlink() for g in self.links))
        self.assertEqual([(x['name'], x['scope']) for x in si.installed(self.ws, fs)], [('debugging', str(self.work))])

        # 取り直し（手元のフォルダはコミットが無いので、毎回写し直す）
        (self.repo / 'skills/debugging/SKILL.md').write_text('---\nname: debugging\ndescription: v2\n---\n')
        si.update(self.ws, 'debugging', fs)
        self.assertEqual(si.installed(self.ws, fs)[0]['description'], 'v2')

        si.remove(self.ws, 'debugging', fs)
        self.assertFalse((self.work / '.claude/skills/debugging').exists())
        self.assertFalse((self.work / '.agents/skills/debugging').is_symlink())
        with self.assertRaises(ValueError):
            si.remove(self.ws, 'debugging', fs)

    def test_refuses_linked_skill_dir(self):
        # .claude/skills が別の場所（DayShirube 本体の skills/ など）へのリンクなら、作業フォルダには入れない
        (self.work / '.claude').mkdir()
        (self.work / '.claude/skills').symlink_to(self.repo / 'skills', target_is_directory=True)
        with self.assertRaises(ValueError):
            si.add(self.ws, str(self.repo / 'skills/planning'), str(self.work))

    def test_parse_source(self):
        p = si.parse_source('https://github.com/acme/kit/tree/main/skills/a/SKILL.md')
        self.assertEqual((p['url'], p['ref'], p['path']), ('https://github.com/acme/kit', 'main', 'skills/a'))
        p = si.parse_source('acme/kit/skills/a')
        self.assertEqual((p['url'], p['ref'], p['path']), ('https://github.com/acme/kit', '', 'skills/a'))
        with self.assertRaises(ValueError):
            si.parse_source('not a source')

    def test_github_source_components(self):
        for source in ("acme/kit.git/", "https://github.com/acme/kit.git", "acme/kit/SKILL.md"):
            self.assertEqual(si.parse_source(source), {"url":"https://github.com/acme/kit", "kind":"git", "ref":"", "path":""})
        row = si.parse_source("https://github.com/acme/kit/blob/main/a/b/SKILL.md")
        self.assertEqual((row["ref"], row["path"]), ("main", "a/b"))
        for source in ("acme/kit/../x", "https://github.com.invalid/acme/kit",
                       "https://github.com/acme/kit/tree/", "acme/" + "a" * 16000 + "?"):
            with self.subTest(source=source[:40]), self.assertRaises(ValueError):
                si.parse_source(source)

    def test_screen_local_sources_must_be_registered(self):
        folders = [str(self.repo)]
        for source in (self.repo.parent, self.work, self.repo / ".." / "work"):
            with self.subTest(source=source), self.assertRaises(ValueError):
                si.screen_scan(self.ws, folders, str(source))
            with self.assertRaises(ValueError):
                si.screen_add(self.ws, folders, str(source), "workspace", [""])
        (self.ws / "alias").symlink_to(self.repo, target_is_directory=True)
        with self.assertRaises(ValueError):
            si.screen_scan(self.ws, folders, "./alias/skills")
        skill(self.ws / "local", "local", "workspace skill")
        self.assertEqual(si.screen_scan(self.ws, [], "./local")["skills"][0]["name"], "local")

    def test_screen_git_selection_is_scoped_to_scan(self):
        src = "https://github.com/acme/tools/tree/main/skills/planning"
        with patch.object(si, "_fetch_git", return_value=(self.repo, "abc")):
            found = si.screen_scan(self.ws, [], src)["skills"]
            self.assertEqual([item["path"] for item in found], ["skills/planning"])
            with self.assertRaises(ValueError):
                si.screen_add(self.ws, [], src, "workspace", ["skills/debugging"])
            self.assertFalse((self.ws / "skills").exists())
            si.screen_add(self.ws, [], src, "workspace", ["skills/planning"])
            self.assertTrue((self.ws / "skills/planning/SKILL.md").is_file())

    def test_api(self):
        (self.ws / 'data/profile.yaml').write_text('{}\n')
        (self.ws / 'data/projects').mkdir()
        (self.ws / 'data/folders.yaml').write_text(f'folders:\n  - role: 作業\n    path: {self.work}\n  - role: 作業\n    path: {self.repo}\n')
        old = os.environ.get('BRIDGE_HOME')
        os.environ['BRIDGE_HOME'] = str(self.ws)
        try:
            spec = importlib.util.spec_from_file_location('fixture_tasks_skills', CORE / 'tools/tasks.py')
            app = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(app)
            app.backup = lambda *a, **k: ''
            source = CORE / 'tools/parts/18_serve.py'
            serve = next(n for n in ast.parse(source.read_text()).body if isinstance(n, ast.FunctionDef) and n.name == 'serve')
            handler = next(n for n in serve.body if isinstance(n, ast.ClassDef) and n.name == 'H')
            ns = {**app.__dict__, 'SimpleHTTPRequestHandler': SimpleHTTPRequestHandler}
            exec('import json', ns)
            exec(compile(ast.Module(body=[handler], type_ignores=[]), str(source), 'exec'), ns)
            req = ns['H'].__new__(ns['H'])
            replies = []
            req._json = lambda code, value: replies.append((code, value))

            req.headers = _headers({'Host': '127.0.0.1', 'X-Focus': '1'})
            req.path = '/api/skills?' + urlencode({'src': str(self.repo.parent)})
            self.assertTrue(req._doc_api())
            self.assertIn('error', replies[-1][1])
            req.path = '/api/skills?' + urlencode({'src': str(self.repo)})
            self.assertTrue(req._doc_api())
            self.assertEqual(len(replies[-1][1]['skills']), 3)

            def post(body, focus='1'):
                raw = json.dumps(body).encode()
                req.headers = _headers({'Host': '127.0.0.1', 'X-Focus': focus, 'Content-Length': str(len(raw))})
                req.rfile, req.path = io.BytesIO(raw), '/api/skills'
                req.do_POST()
                return replies[-1]

            self.assertEqual(post({'action': 'add', 'src': str(self.repo)}, focus='')[0], 403)
            code, body = post({'action': 'add', 'src': str(self.repo), 'paths': ['skills/planning'], 'to': str(self.work)})
            self.assertEqual(code, 200, body)
            self.assertEqual([(x['name'], x['scope']) for x in body['installed']], [('planning', str(self.work))])
            code, body = post({'action': 'remove', 'name': 'planning'})
            self.assertEqual((code, body['installed']), (200, []))
        finally:
            if old is None:
                os.environ.pop('BRIDGE_HOME', None)
            else:
                os.environ['BRIDGE_HOME'] = old


if __name__ == '__main__':
    unittest.main()
