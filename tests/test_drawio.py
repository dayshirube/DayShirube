"""draw.io の図（.drawio・.drawio.svg）が、資料の一覧・/api/md の読み出し・保存を、既存の読み取り制限のまま通ることを検証する。"""
import ast
from html import escape
from http.server import SimpleHTTPRequestHandler
import importlib.util
import os
from pathlib import Path
import sys
import tempfile
import unittest
from urllib.parse import urlencode


def _headers(values):
    """本物の HTTP ヘッダと同じ型（serve は get_all で Host を数える）"""
    from email.message import Message
    m = Message()
    for k, v in values.items():
        m[k] = v
    return m

CORE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(CORE / 'tools'))

XML = ('<mxfile><diagram name="P1"><mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>'
       '<mxCell id="2" value="申請の受付" vertex="1" parent="1"><mxGeometry width="80" height="40" as="geometry"/></mxCell>'
       '</root></mxGraphModel></diagram></mxfile>')


class DrawioDocuments(unittest.TestCase):
    def test_list_read_save(self):
        with tempfile.TemporaryDirectory() as scratch:
            root = Path(scratch).resolve()
            workspace, docs, work = root / 'workspace', root / 'documents', root / 'work'
            (workspace / 'data/projects').mkdir(parents=True)
            docs.mkdir()
            work.mkdir()
            (workspace / 'data/profile.yaml').write_text('{}\n')
            (workspace / 'data/folders.yaml').write_text(f'folders:\n  - role: 資料\n    path: {docs}\n  - role: 作業\n    path: {work}\n')
            (work / 'flow.drawio').write_text(XML)
            (work / 'flow.drawio.svg').write_text(f'<svg xmlns="http://www.w3.org/2000/svg" content="{escape(XML)}"><rect/></svg>')
            (work / 'plain.svg').write_text('<svg xmlns="http://www.w3.org/2000/svg"/>')
            (docs / 'ref.drawio').write_text(XML)
            original = os.environ.get('BRIDGE_HOME')
            os.environ['BRIDGE_HOME'] = str(workspace)
            try:
                spec = importlib.util.spec_from_file_location('fixture_tasks_drawio', CORE / 'tools/tasks.py')
                app = importlib.util.module_from_spec(spec)
                spec.loader.exec_module(app)
                items = {Path(x['path']).name: x for x in app.list_docs()}
                self.assertEqual(items['flow.drawio']['kind'], 'drawio')
                self.assertEqual(items['flow.drawio.svg']['title'], 'flow')
                self.assertNotIn('plain.svg', items)
                self.assertIn('申請の受付', app._doc_text(items['flow.drawio'])[3])

                source = CORE / 'tools/parts/18_serve.py'
                serve = next(n for n in ast.parse(source.read_text()).body if isinstance(n, ast.FunctionDef) and n.name == 'serve')
                handler = next(n for n in serve.body if isinstance(n, ast.ClassDef) and n.name == 'H')
                namespace = {**app.__dict__, 'SimpleHTTPRequestHandler': SimpleHTTPRequestHandler}
                exec('import json', namespace)
                exec(compile(ast.Module(body=[handler], type_ignores=[]), str(source), 'exec'), namespace)
                request = namespace['H'].__new__(namespace['H'])
                request.headers = _headers({'Host': '127.0.0.1', 'X-Focus': '1'})
                replies = []
                request._json = lambda code, value: replies.append((code, value))

                def read(path):
                    request.path = '/api/md?' + urlencode({'path': str(path)})
                    self.assertTrue(request._doc_api())
                    return replies[-1]

                status, body = read(work / 'flow.drawio')
                self.assertEqual((status, body['kind'], body['xml'], body['editable']), (200, 'drawio', XML, True))
                status, svg = read(work / 'flow.drawio.svg')
                self.assertEqual((status, svg['format'], svg['xml']), (200, 'svg', XML))
                self.assertFalse(read(docs / 'ref.drawio')[1]['editable'])
                self.assertNotEqual(read(work / 'plain.svg')[0], 200)
                self.assertEqual(read(root / 'outside.drawio')[0], 404)

                new = XML.replace('P1', 'P2')
                app.doc_save_drawio(str(work / 'flow.drawio'), body['rev'], new)
                self.assertEqual((work / 'flow.drawio').read_text().strip(), new)
                with self.assertRaises(ValueError):   # 開いた後に書き換わっていたら保存しない
                    app.doc_save_drawio(str(work / 'flow.drawio'), body['rev'], XML)
                with self.assertRaises(ValueError):   # 図でないものは書かない
                    app.doc_save_drawio(str(work / 'flow.drawio.svg'), svg['rev'], '<html/>', '<svg/>')
                with self.assertRaises(PermissionError):   # 資料庫は読むだけ
                    app.doc_save_drawio(str(docs / 'ref.drawio'), read(docs / 'ref.drawio')[1]['rev'], new)

                # 素材庫: 作業フォルダが先、ワークスペースが後。AI の image=asset:<名前> を埋め込む
                (work / 'diagram-assets/github').mkdir(parents=True)
                (work / 'diagram-assets/github/octocat.svg').write_text('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 32"/>')
                (workspace / 'diagram-assets').mkdir()
                (workspace / 'diagram-assets/terraform.png').write_bytes(b'\x89PNG\r\n\x1a\n' + b'\0\0\0\rIHDR' + (100).to_bytes(4, 'big') + (50).to_bytes(4, 'big') + b'\0' * 5)
                dirs = app.drawio_asset_dirs((work / 'ai.drawio').resolve())
                self.assertEqual(dirs, [work / 'diagram-assets', workspace.resolve() / 'diagram-assets'])
                import drawio
                names = {a['name']: a for a in drawio.asset_list(dirs)}
                self.assertEqual((names['github/octocat']['w'], names['github/octocat']['h']), (32, 64))
                self.assertEqual((names['terraform']['w'], names['terraform']['h']), (64, 32))
                self.assertEqual([l['title'] for l in drawio.library(dirs)], ['github', '素材'])
                ai = XML.replace('vertex="1"', 'style="shape=image;image=asset:octocat;" vertex="1"').replace('<mxGeometry', '<mxCell id="3" style="image=asset:nothing;" vertex="1" parent="1"><mxGeometry as="geometry"/></mxCell><mxGeometry', 1)
                (work / 'ai.drawio').write_text(ai)
                r = drawio.build(work / 'ai.drawio', dirs)
                self.assertEqual((r['embedded'], r['missing']), (1, ['nothing']))
                self.assertEqual((work / 'ai.drawio').read_text(), ai)   # 見つからない素材があれば書き戻さない
                (work / 'ai.drawio').write_text(ai.replace('image=asset:nothing;', ''))
                r = drawio.build(work / 'ai.drawio', dirs)
                self.assertEqual((r['embedded'], r['missing'], r['problems']), (1, [], []))
                self.assertIn('image=data:image/svg+xml,PHN2Zy', (work / 'ai.drawio').read_text())
                self.assertTrue(drawio.check_xml(XML.replace('parent="1"><mxGeometry', 'parent="9"><mxGeometry')))
                nl = '<mxfile><diagram name="p"><mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>'
                nl += '<mxCell id="db" value="DB\\n主" vertex="1" parent="1"><mxGeometry as="geometry"/></mxCell></root></mxGraphModel></diagram></mxfile>'
                self.assertIn('\\n', ''.join(drawio.check_xml(nl)))   # 「\n」がそのまま文字で出る誤り
                self.assertEqual(drawio.check_xml(nl.replace('\\n', '&#xa;')), [])
                # ページの枠からのはみ出し（枠の無い図・入れ子の図形は見ない）
                pg = ('<mxfile><diagram name="p"><mxGraphModel page="1" pageWidth="400" pageHeight="300"><root><mxCell id="0"/><mxCell id="1" parent="0"/>'
                      '<mxCell id="a" value="支払" vertex="1" parent="1"><mxGeometry x="350" y="10" width="100" height="40" as="geometry"/></mxCell>'
                      '<mxCell id="b" vertex="1" parent="a"><mxGeometry x="380" y="10" width="100" height="40" as="geometry"/></mxCell></root></mxGraphModel></diagram></mxfile>')
                probs = drawio.check_xml(pg)
                self.assertEqual(len(probs), 1)
                self.assertIn('id=a がページの枠', probs[0])
                self.assertEqual(drawio.check_xml(pg.replace('page="1"', 'page="0"')), [])
                # 画像にするときの大きさ: 枠の中の図形は枠の位置を足す
                import drawio_png
                model = '<mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/><mxCell id="g" vertex="1" parent="1"><mxGeometry x="100" y="50" width="300" height="200" as="geometry"/></mxCell><mxCell id="a" vertex="1" parent="g"><mxGeometry x="250" y="180" width="100" height="60" as="geometry"/></mxCell></root></mxGraphModel>'
                self.assertEqual(drawio_png.bounds(model), (100, 50, 450, 290))
            finally:
                if original is None:
                    os.environ.pop('BRIDGE_HOME', None)
                else:
                    os.environ['BRIDGE_HOME'] = original


if __name__ == '__main__':
    unittest.main()
