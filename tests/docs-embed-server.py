"""資料の本文に draw.io・HTML を埋め込む試し用サーバー（tests/docs-embed.browser.cjs と一緒に使う）。
  python3 tests/docs-embed-server.py [ポート]   既定 8978。一時フォルダにワークスペースと資料を作って serve を動かす
"""
import json, os, shutil, sys, tempfile
from pathlib import Path

core = Path(__file__).resolve().parents[1]
port = int(sys.argv[1]) if len(sys.argv) > 1 else int(os.environ.get('FIXTURE_PORT') or 8978)
root = Path(tempfile.mkdtemp(prefix='bridge-embed-fixture-'))
workspace = root / 'workspace'
shutil.copytree(core / 'template/workspace', workspace)
docs = root / 'documents'
(docs / 'images').mkdir(parents=True)
(docs / 'images/flow.drawio').write_text(
    '<mxfile><diagram id="p1" name="Page-1"><mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>'
    '<mxCell id="a" value="Embedded box" style="rounded=1;" vertex="1" parent="1"><mxGeometry x="20" y="20" width="160" height="60" as="geometry"/></mxCell>'
    '</root></mxGraphModel></diagram></mxfile>')
(docs / 'images/table.html').write_text(
    '<!doctype html><meta charset="utf-8"><h1 id="t">Embedded HTML</h1>'
    '<script>document.getElementById("t").textContent += " (script ran)"</script>')
(docs / 'images/dot.svg').write_text(
    '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><circle cx="20" cy="20" r="18" fill="teal"/></svg>')
(docs / 'README.md').write_text(
    '# Embed fixture\n\n![Flow](images/flow.drawio)\n\n![Table](images/table.html "300")\n\n![Dot](images/dot.svg)\n\n'
    '<svg width="60" height="20"><rect id="inline-rect" width="60" height="20" fill="orange"/></svg>\n\n'
    '<iframe id="raw-frame" src="https://example.com"></iframe>\n')

(workspace / 'data/folders.yaml').write_text(f'folders:\n  - role: 資料\n    name: Embed fixture\n    path: {docs}\n')
os.environ['BRIDGE_HOME'] = str(workspace)
sys.path.insert(0, str(core / 'tools'))
import tasks
import activity
# 外のサービス・アカウントにつながないようにする
activity.days_activity = lambda *_args, **_kwargs: {}
import update_notice
update_notice.latest_release = lambda *args: None   # no request to GitHub
tasks.deps_status = lambda **kwargs: {'items': [], 'counts': {}, 'checked_at': '2026-11-21T00:00:00'}
tasks.refresh_icons = lambda **kwargs: {}
tasks.plan_notify_loop = lambda: None
tasks._claude_bin = lambda: None
tasks.chat_agents = lambda: []
tasks.settings_overview = lambda: {}   # it needs an AI to show
(root / 'config.json').write_text(json.dumps({'workspace': str(workspace), 'documents': str(docs)}))
print('Fixture:', root, flush=True)
tasks.serve(port)
