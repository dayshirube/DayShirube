"""追加したコード形式も既存の読み取り制限を通ることを検証する。"""
import ast
from http.server import SimpleHTTPRequestHandler
import importlib.util
import os
from pathlib import Path
import sys
import tempfile
import unittest
from urllib.parse import urlencode
from unittest.mock import patch


def _headers(values):
    """本物の HTTP ヘッダと同じ型（serve は get_all で Host を数える）"""
    from email.message import Message
    m = Message()
    for k, v in values.items():
        m[k] = v
    return m

CORE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(CORE / 'tools'))


class CodeDocuments(unittest.TestCase):
    def test_listing_and_real_read_handler(self):
        with tempfile.TemporaryDirectory() as scratch:
            root = Path(scratch).resolve()
            workspace = root / 'workspace'
            docs = root / 'documents'
            work = root / 'work'
            (workspace / 'data/projects').mkdir(parents=True)
            docs.mkdir()
            work.mkdir()
            nested = work / 'docs' / 'guides'
            nested.mkdir(parents=True)
            for name in ('refs', 'archive', 'src'):
                (work / name).mkdir()
            (work / 'tools').symlink_to(work / 'refs', target_is_directory=True)
            (nested / 'tip.md').write_text('# Nested guides\n')
            (work / 'README.md').write_text('# Work folder\n')
            (work / 'STATUS.yaml').write_text('summary: Work in progress\n')
            (workspace / 'data/profile.yaml').write_text('{}\n')
            (workspace / 'data/folders.yaml').write_text(
                f'folders:\n  - role: 資料\n    path: {docs}\n    allow: [large.ts]\n'
                f'  - role: 作業\n    path: {work}\n    exclude: [src]\n    read_only: [docs]\n  - role: 資料\n    path: {nested}\n'
            )
            for name, body in {'main.ts': 'const x = "<script>";\n', 'view.tsx': 'const view = <p>hello</p>;\n', 'README.md': '# Example\n', '.env': 'secret=fixture', 'large.ts': 'x' * 2_000_001, 'node_modules/generated.ts': 'ignored', '.hidden/file.ts': 'ignored'}.items():
                path = docs / name
                path.parent.mkdir(exist_ok=True)
                path.write_text(body)
            original = os.environ.get('BRIDGE_HOME')
            os.environ['BRIDGE_HOME'] = str(workspace)
            try:
                spec = importlib.util.spec_from_file_location('fixture_tasks', CORE / 'tools/tasks.py')
                app = importlib.util.module_from_spec(spec)
                spec.loader.exec_module(app)
                health = {Path(item['path']): item for item in app.folder_health()}
                self.assertEqual(len(health), 3)
                self.assertEqual(health[docs]['loose'], ['main.ts', 'view.tsx'])
                self.assertEqual(health[docs]['role'], '資料')
                self.assertEqual(health[nested]['within'], 'docs')
                self.assertEqual(health[nested]['loose'], [])
                self.assertEqual(
                    {Path(x['path']) for x in app.list_docs(limit=3)},
                    {docs / 'README.md', work / 'README.md', work / 'STATUS.yaml'},
                )
                libraries = {Path(item['path']): item for item in app.doc_libraries()}
                self.assertEqual(libraries[work]['common_dirs'], ['docs', 'refs'])
                readonly_doc = work / 'docs' / 'diagram.md'
                readonly_doc.write_text('```mermaid\ngraph TD\n```\n')
                self.assertTrue(app.doc_editable(work / 'STATUS.yaml'))
                self.assertFalse(app.doc_editable(readonly_doc))
                with self.assertRaises(PermissionError):
                    app.doc_save_mermaid(str(readonly_doc), 0, 'graph TD', 'graph LR')
                items = {Path(x['path']).relative_to(docs).as_posix(): x for x in app.list_docs() if docs in Path(x['path']).parents}
                self.assertEqual(items['main.ts']['kind'], 'code')
                self.assertEqual(items['view.tsx']['kind'], 'code')
                self.assertIn('README.md', items)
                self.assertTrue({'.env', 'node_modules/generated.ts', '.hidden/file.ts'}.isdisjoint(items))
                with patch.object(app, '_DOCS_OVERVIEW_LIMIT', 3):
                    self.assertNotIn(str(readonly_doc), {d['path'] for d in app.docs_api()['docs']})
                    catalog = app.docs_catalog()
                    self.assertNotIn(str(readonly_doc), {d['path'] for d in catalog['docs']})
                    self.assertTrue(app.docs_catalog(catalog['rev'])['same'])
                    root_view = app.docs_browse(str(work))
                    self.assertEqual({d['name']: d['count'] for d in root_view['dirs']}, {'docs': 2, 'refs': 0})
                    branch = app.docs_browse(str(work), 'docs')
                    self.assertEqual([d['rel'] for d in branch['docs']], ['docs/diagram.md'])
                    self.assertEqual(branch['dirs'][0]['count'], 1)
                    self.assertEqual(app.docs_browse(str(docs), limit=1)['total'], 3)
                    self.assertEqual(len(app.docs_browse(str(docs), limit=2)['docs']), 2)
                    self.assertIn(str(readonly_doc), {d['path'] for d in app.docs_api(limit=10)['docs']})
                    self.assertIn(str(readonly_doc), {h['path'] for h in app.docs_search('diagram', meta=True)['hits']})
                (work / 'docs' / 'new.md').write_text('# New document\n')
                app.docs_invalidate()
                self.assertEqual(app.docs_browse(str(work), 'docs', rev=branch['rev'])['total'], 2)
                with self.assertRaises(FileNotFoundError):
                    app.docs_browse(str(root))
                with self.assertRaises(FileNotFoundError):
                    app.docs_browse(str(work), '../documents')
                source = CORE / 'tools/parts/18_serve.py'
                serve = next(node for node in ast.parse(source.read_text()).body if isinstance(node, ast.FunctionDef) and node.name == 'serve')
                handler = next(node for node in serve.body if isinstance(node, ast.ClassDef) and node.name == 'H')
                namespace = {**app.__dict__, 'SimpleHTTPRequestHandler': SimpleHTTPRequestHandler}
                exec('import json', namespace)
                exec(compile(ast.Module(body=[handler], type_ignores=[]), str(source), 'exec'), namespace)
                request = namespace['H'].__new__(namespace['H'])
                request.headers = _headers({'Host': '127.0.0.1', 'X-Focus': '1'})
                replies = []
                # この PC の会話記録で AI が直したファイル（ai_made）を読める例外を切る（テストが実際の会話に左右されないように）
                self.enterContext(patch.object(app, '_ai_made', return_value=False))
                request._json = lambda code, value: replies.append((code, value))
                def read(path):
                    request.path = '/api/md?' + urlencode({'path': str(path)})
                    self.assertTrue(request._doc_api())
                    return replies[-1]
                status, body = read(docs / 'main.ts')
                self.assertEqual(status, 200)
                self.assertFalse(body['editable'])
                self.assertEqual(body['text'], 'const x = "<script>";\n')
                self.assertNotEqual(read(docs / 'large.ts')[0], 200)
                self.assertNotEqual(read(docs / '.env')[0], 200)
                self.assertEqual(read(docs / '.hidden/file.ts')[0], 403)
                home = root / 'home'
                self.enterContext(patch.object(Path, 'home', return_value=home))
                self.assertEqual(read(CORE / 'app/js/features/docs.js')[0], 403)

                # A git worktree inside a registered folder follows the rules of the place it copies
                def write(path, text='# Fixture\n'):
                    path.parent.mkdir(parents=True, exist_ok=True)
                    path.write_text(text)
                    return path
                for base in (work / '.worktrees/fix', work / '.claude/worktrees/fix'):
                    status, copy = read(write(base / 'out/report.md'))
                    self.assertEqual((status, copy['editable']), (200, True))
                    status, copy = read(write(base / 'docs/guide.md'))
                    self.assertEqual((status, copy['editable']), (200, False))
                    self.assertEqual(app.doc_safe_any(str(base / 'out')), base / 'out')
                    status, refused = read(write(base / '.cache/report.md'))
                    self.assertEqual(status, 403)
                    self.assertIn('隠しフォルダ', refused['error'])
                self.assertEqual(read(write(work / '.worktrees/loose.md'))[0], 403)

                # Outside the registered folders: read-only, and only on the screen of this PC
                note = write(home / 'other/note.md')
                status, outside = read(note)
                self.assertEqual((status, outside['editable']), (200, False))
                with self.assertRaises(PermissionError):
                    app.doc_save_text(str(note), outside['text'], 'changed')
                for name in ('.hidden/note.md', 'Library/App/note.md', 'other/.hidden/note.md', 'other/private-list.txt'):
                    self.assertEqual(read(write(home / name))[0], 403, name)
                self.assertEqual(read(write(root / 'elsewhere/note.md'))[0], 403)
                (home / 'other/link.md').symlink_to(root / 'elsewhere/note.md')
                self.assertEqual(read(home / 'other/link.md')[0], 403)
                for remote in ('1', 'limited'):
                    request.headers = _headers({'Host': '127.0.0.1', 'X-Focus': '1', 'X-Bridge-Remote': remote})
                    self.assertEqual(read(note)[0], 403)
                request.headers = _headers({'Host': '127.0.0.1', 'X-Focus': '1'})
                app.CLAUDE_HOME = root / '.claude'
                skill = app.CLAUDE_HOME / 'skills' / 'repeatable' / 'SKILL.md'
                skill.parent.mkdir(parents=True)
                skill.write_text('# Repeatable work\n')
                status, shared = read(skill)
                self.assertEqual(status, 200)
                self.assertEqual(shared['text'], skill.read_text())
                self.assertFalse(shared['editable'])
                with self.assertRaises(PermissionError):
                    app.doc_save_text(str(skill), shared['text'], 'changed')
                sibling = skill.with_name('notes.md')
                sibling.write_text('other document')
                self.assertEqual(read(sibling)[0], 403)
                with self.assertRaises(PermissionError):
                    app.doc_save_text(str(docs / 'main.ts'), body['text'], 'changed')
            finally:
                if original is None:
                    os.environ.pop('BRIDGE_HOME', None)
                else:
                    os.environ['BRIDGE_HOME'] = original


if __name__ == '__main__':
    unittest.main()
