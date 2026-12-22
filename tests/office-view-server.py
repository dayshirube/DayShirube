"""資料ビューアの PowerPoint・Word の試し用サーバー（tests/office-view.browser.cjs と一緒に使う）。
  python3 tests/office-view-server.py [ポート]   既定 8977。一時フォルダにワークスペースと資料を作って serve を動かす
"""
import json, os, shutil, sys, tempfile, zipfile
from pathlib import Path

core = Path(__file__).resolve().parents[1]
port = int(sys.argv[1]) if len(sys.argv) > 1 else int(os.environ.get('FIXTURE_PORT') or 8977)
root = Path(tempfile.mkdtemp(prefix='bridge-office-fixture-'))
workspace = root / 'workspace'
shutil.copytree(core / 'template/workspace', workspace)
docs = root / 'documents'
docs.mkdir()
shutil.copy(core / 'tests/fixtures/demo.pptx', docs / 'demo.pptx')
(docs / 'README.md').write_text('# Office fixture\n\n- [Slides](demo.pptx)\n- [Report](report.docx)\n')

# いちばん小さい Word の文書（見出し・本文・Web のリンク・javascript: のリンク）
W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
with zipfile.ZipFile(docs / 'report.docx', 'w') as z:
    z.writestr('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
               '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>'
               '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>')
    z.writestr('_rels/.rels', '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
               '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>')
    z.writestr('word/_rels/document.xml.rels', '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
               '<Relationship Id="rLink" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="https://example.com/" TargetMode="External"/>'
               '<Relationship Id="rBad" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="javascript:alert(1)" TargetMode="External"/></Relationships>')
    z.writestr('word/document.xml', f'<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="{W}" xmlns:r="{R}"><w:body>'
               '<w:p><w:r><w:rPr><w:b/><w:sz w:val="40"/></w:rPr><w:t>Fixture report</w:t></w:r></w:p>'
               '<w:p><w:r><w:t>Body text of the report.</w:t></w:r></w:p>'
               '<w:p><w:hyperlink r:id="rLink"><w:r><w:t>Web link</w:t></w:r></w:hyperlink></w:p>'
               '<w:p><w:hyperlink r:id="rBad"><w:r><w:t>Script link</w:t></w:r></w:hyperlink></w:p>'
               '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr>'
               '</w:body></w:document>')

(workspace / 'data/folders.yaml').write_text(f'folders:\n  - role: 資料\n    name: Office fixture\n    path: {docs}\n')
os.environ['BRIDGE_HOME'] = str(workspace)
sys.path.insert(0, str(core / 'tools'))
import tasks
import activity
# 外のサービス・アカウントにつながないようにする
activity.days_activity = lambda *_args, **_kwargs: {}   # nor read the real session history, which is long
import update_notice
update_notice.latest_release = lambda *args: None   # no request to GitHub
tasks.deps_status = lambda **kwargs: {'items': [], 'counts': {}, 'checked_at': '2026-11-21T00:00:00'}
tasks.refresh_icons = lambda **kwargs: {}
tasks.plan_notify_loop = lambda: None
tasks._claude_bin = lambda: None
tasks.chat_agents = lambda: []
(root / 'config.json').write_text(json.dumps({'workspace': str(workspace), 'documents': str(docs)}))
print('Fixture:', root, flush=True)
tasks.serve(port)
