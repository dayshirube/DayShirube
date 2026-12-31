import os, sys, tempfile, shutil
from pathlib import Path
core=Path(__file__).resolve().parents[1]
root=Path(tempfile.mkdtemp(prefix='bridge-code-viewer-fixture-'))
workspace=root/'workspace'
shutil.copytree(core/'template/workspace',workspace)
source=root/'documents'
source.mkdir()
(source/'demo.ts').write_text('const greeting = "Hello";\n// hello world\n\nfunction greet(name: string) {\n  return greeting + name;\n}\n'+ '\n'.join(f'const line{i} = "'+ ('long text '*50 if i==30 else 'demo')+'";' for i in range(7,101))+'\n')
(source/'README.md').write_text('# Code fixture\n\nMarkdown remains readable.\n')
(source / 'guides' / 'reference').mkdir(parents=True)
(source / 'guides' / 'reference' / 'start.md').write_text('# Fixture guide\n\nThis document is inside a folder.\n')
section = root / 'specifications'
section.mkdir()
(section / 'guide.md').write_text('# Fixture specification\n')
work = root / 'work'
work.mkdir()
(work / 'README.md').write_text('# Work fixture\n\n- `old-topic/`\n')
(work / 'STATUS.yaml').write_text('summary: Fixture status\n')
(work / 'loose.md').write_text('# Loose fixture\n')
(work / 'docs').mkdir()
for i in range(7):
    (work / 'docs' / f'note-{i}.md').write_text(f'# Fixture note {i}\n')
for name in ('src', 'old-topic', 'fixed'):
    (work / name).mkdir()
    (work / name / 'note.md').write_text('# Fixture note\n')
(workspace / 'data/folders.yaml').write_text(
    f'folders:\n  - role: 資料\n    name: Code fixture\n    path: {source}\n'
    f'  - role: 資料\n    name: Specs fixture\n    path: {section}\n    within: docs\n'
    f'  - role: 作業\n    name: Work fixture\n    project: misc\n    path: {work}\n    allow: [fixed]\n'
)
learning = workspace / 'data/learning'
subject = learning / 'fixture-subject'
chapters = subject / 'chapters'
(chapters / '01_permissions').mkdir(parents=True)
(subject / 'map.yaml').write_text('title: Fixture subject\nareas: []\n')
(chapters / '01_permissions.md').write_text('# Permission basics\n\n- [Access paths](01_permissions/02_access-paths.md)\n')
(chapters / '01_permissions' / '02_access-paths.md').write_text('# Access paths\n')
(chapters / '02_single.md').write_text('# Single page chapter\n')
profile = workspace / 'data/profile.yaml'
profile.write_text(profile.read_text().replace('learning:\n', f'learning:\n  dir: {learning}\n', 1))
daily = workspace / 'data' / 'daily'
daily.mkdir(exist_ok=True)
(daily / '2026-11-23.md').write_text(
    '## 時間割\n'
    '| 08:00-08:30 | 朝の散歩 | - | - |\n'
    '| 10:00-10:30 | 🗓 チーム定例 | - | - |\n'
    '| 17:00-18:00 | 🎯 試作品の確認 | - | - |\n',
    encoding='utf-8',
)
(daily / '2026-11-29.md').write_text(
    '## 時間割\n| 23:00-23:15 | 夜の読書 | - | - |\n', encoding='utf-8',
)
(workspace / 'data' / 'personal_schedule.yaml').write_text(
    '2026-11-23:\n'
    '  - id: 00000000-0000-4000-8000-000000000001\n'
    '    start: "20:00"\n    end: "20:30"\n'
    '    title: 副業の原稿作業\n    task: null\n',
    encoding='utf-8',
)
if '--git-branch' in sys.argv:   # the work folder is on a branch that is behind main and conflicts with it (code-branch.browser.cjs)
    import subprocess

    def git(*args):
        subprocess.run(['git', '-C', str(work), '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', *args],
                       check=True, capture_output=True)

    def put(subject, **files):
        for name, text in files.items():
            (work / 'src' / f'{name}.tf').write_text(text)
        git('add', '.')
        git('commit', '-q', '-m', subject)

    network = 'resource "azurerm_virtual_network" "main" {\n  name          = "example"\n  address_space = ["10.0.0.0/16"]\n}\n'
    git('init', '-q', '-b', 'main')
    put('Start', network=network, variables='variable "region" {\n  default = "japaneast"\n}\n')
    git('checkout', '-q', '-b', 'widen-network')
    put('Widen the network', network=network.replace('/16', '/12'))
    put('Add an output', outputs='output "network_id" {\n  value = azurerm_virtual_network.main.id\n}\n', dev='x = 1\n')
    (work / 'src/dev.tfvars').write_text('region = "japanwest"\n')
    git('add', '.')
    git('commit', '-q', '-m', 'Add variables')
    git('checkout', '-q', 'main')
    put('Change the same line', network=network.replace('10.0', '10.1'))
    git('checkout', '-q', 'widen-network')
    (work / 'src/variables.tf').write_text('variable "region" {\n  default = "japanwest"\n}\n')
os.environ['BRIDGE_HOME']=str(workspace)
if '--start-folders' in sys.argv:
    os.environ['HOME'] = str(root)
    for name in ('work-two', 'work-three'):
        (root / name).mkdir()
os.environ['BRIDGE_AUTORELOAD'] = '0'
sys.path.insert(0,str(core/'tools'))
import activity
import tasks
# Keep browser acceptance local and independent of account integrations.
activity.days_activity = lambda days, *_args, **_kwargs: {day: [] for day in days}
import update_notice
update_notice.latest_release = lambda *args: None   # no request to GitHub
tasks.deps_status=lambda **kwargs: {'items':[], 'counts':{}, 'checked_at':'2026-11-21T00:00:00'}
tasks.refresh_icons=lambda **kwargs: {}
tasks.plan_notify_loop=lambda: None
tasks.plan_draft_loop=lambda *args: None   # results must not depend on the time of day
# Keep the real history loader but never enumerate the user's Claude transcripts.
tasks.CLAUDE_HOME = root / '.claude'
tasks._claude_bin=lambda: None
if '--ai-history' in sys.argv:
    import ai_history
    import decision_ledger
    import uuid
    sid = str(uuid.uuid4())
    env = {}
    turn = ai_history.Turn(workspace, {}, env, "testrequest", "codex", "案内は下書きまでにして", sid, sid)
    tasks._chat_touch(sid, "Demo", None, str(work), "codex")
    tasks._chat_log_add(sid, {"role":"user","text":"案内は下書きまでにして"})
    decision_ledger.add(workspace / "data", "案内メールは下書きまで", project="demo", task="PROJ-123",
                        why="送信する前に文面を確認したい", context=turn.context)
    turn.approval("ask1", "pending", effects=["send"], target="Bash")
    turn.approval("ask1", "denied", via="phone")
    decision_ledger.add(workspace / "data", "毎週金曜日に振り返りを行う", project="demo", context={"agent":"claude"})
if '--skill-history' in sys.argv:
    import json
    import skill_grow
    workspace = workspace.resolve()
    for key, automatic in (("meeting-notes", True), ("weekly-review", False)):
        doc = workspace / "skills" / key / "SKILL.md"
        doc.parent.mkdir(parents=True, exist_ok=True)
        old = f"---\nname: {key}\ndescription: 会議の振り返り\n---\n\n# 振り返り\n\n- 今週の進捗を書く。\n"
        doc.write_text(old)
        summary = "次回の担当者を添える" if automatic else "進捗の前に前回の宿題を確認する"
        new = old + "- 次回の担当者を添える。\n" if automatic else old.replace("- 今週", "- 前回の宿題を確認する。\n- 今週")
        skill_grow.add_note(workspace, [], key, "workspace", summary)
        proposal = skill_grow.make(workspace, [], key, "workspace",
                                   ask=lambda _: json.dumps({"summary":summary,"skill":new}))
        if automatic:
            from unittest.mock import patch
            with patch("skill_trials.compare", return_value={"passed": True}):
                if not skill_grow._try_auto_adopt(workspace, [], proposal):
                    raise RuntimeError("Test proposal was not automatically applied")
        else:
            skill_grow.decide(workspace, [], key, "workspace", proposal["id"], adopt=True)
if '--skill-effects' in sys.argv:
    import skill_effects as effects
    import ai_history
    import datetime as dt
    import time
    from unittest.mock import patch
    now = time.time()
    with patch("time.time", return_value=now - 89*86400):
        effects.configure(workspace, True)
    folder = workspace / ".claude" / "skills"
    folder.mkdir(exist_ok=True, parents=True)
    for key in ("meeting-notes", "weekly-review"):
        doc = workspace / "skills" / key / "SKILL.md"
        (folder / key).symlink_to(doc.parent, target_is_directory=True)
        file = skill_grow._auto_file(workspace) if key == "meeting-notes" else workspace / ".bridge" / "skill_adopted.json"
        rows = json.loads(file.read_text())
        sparse = key == "weekly-review"
        rows[0]["at"] = dt.datetime.fromtimestamp(now - (14.5 if sparse else 8)*86400).astimezone().isoformat()
        file.write_text(json.dumps(rows))
        with ai_history._db(workspace) as db:
            event_id = rows[0]["id"] + ":end"
            event = json.loads(db.execute("SELECT body FROM events WHERE id=?", (event_id,)).fetchone()[0])
            stamp = dt.datetime.fromisoformat(rows[0]["at"]).timestamp()
            event["at"] = stamp
            db.execute("UPDATE events SET at=?, body=? WHERE id=?", (stamp, json.dumps(event), event_id))
        for i in range(6 if sparse else 12):
            with patch("time.time", return_value=now - (40 if i % 2 else 70)*86400), patch("skill_observations.record"):
                r = effects.Request(workspace, workspace, "claude", "/" + key)
                r.bind({}, ai_history.Turn(workspace, {}, {}, r.id, "claude", "test", None, None))
                item = r.finish()[0]
                if i > 0:
                    effects.rate(workspace, r.id, item["key"], "helpful" if i % 4 else "rework")
        for i in range(30):
            if sparse and i%15 >= 13:
                continue
            doc.write_text(rows[0]["old" if i<15 else "new"])
            age = (28.25-i*0.92) if sparse else (14.85-i*0.46)
            # Replay already recorded adoptions, not external edits.
            with patch("time.time",return_value=now - age*86400), patch("skill_observations.record"):
                r = effects.Request(workspace, workspace, "claude", "test")
                r.selection.update(state="selected",names=[key])
                r.picked()
                r.bind({},ai_history.Turn(workspace,{}, {},r.id,"claude","test",None,None))
                item = r.finish()[0]
                if i%15 < 12:
                    before, after = (4, 2) if sparse else (6, 3)
                    rework = i%15 < (before if i<15 else after)
                    effects.rate(workspace, r.id, item["key"], "rework" if rework else "helpful",
                                 ("missing" if i%3 else "format") if rework else "")
    ai_history.purge(workspace)
if '--chat-agents' in sys.argv:
    import agents
    agents.Codex.bin = lambda self: '/usr/bin/false'
    agents.Antigravity.bin = lambda self: None
else:
    tasks.chat_agents=lambda *args: [{"id": "claude", "label": "Claude Code", "ok": False}]
if '--starter-packs' in sys.argv:   # 新しく作ったワークスペースと同じ最初の標準パックだけ（tools/setup.py と同じ。sidebar.browser.cjs）
    import packs
    packs.initialize_workspace(workspace)
if '--pack-data' in sys.argv:
    store = workspace / 'data/pack-store'
    store.mkdir(exist_ok=True)
    for pid in ('demo-retired', 'calendar', 'bookkeeping'):
        (store / (pid + '.json')).write_text('{"fixture":true}')
if '--browser-pack' in sys.argv:
    (workspace / 'data/packs.yaml').write_text('installed_official: [browser, memo]\nenabled: [browser]\n')   # reports are saved to the memos
if '--bookkeeping' in sys.argv:
    (workspace / 'data/packs.yaml').write_text('installed_official: [bookkeeping]\nenabled: [bookkeeping]\n')
    if '--bookkeeping-entry' in sys.argv:   # chat-act-show.browser.cjs: one posted entry with a wrong amount
        import datetime as dt, json
        today = dt.date.today()
        journal = workspace / 'data/pack-store/bookkeeping/group-journal'
        journal.mkdir(parents=True)
        (journal / f'{today:%Y-%m}.json').write_text(json.dumps({'entries': [{
            'id': 'demo-1', 'status': 'ok', 'date': f'{today:%Y-%m}-01', 'dr': '消耗品費', 'cr': '普通預金', 'tax': 'out', 'amount': 12800,
            'memo': '見本の文具', 'partner': '見本商店', 'history': [{'by': 'screen', 'at': f'{today:%Y-%m}-01T09:00:00'}]}]}, ensure_ascii=False))
if '--people' in sys.argv:   # people.browser.cjs: someone you meet in two days, a friend, and work logged since the last meeting
    import datetime as dt
    day = lambda n: (dt.date.today() + dt.timedelta(days=n)).isoformat()
    (workspace / 'data/people.yaml').write_text(f"""me: {{name: 佐藤, role: 企画}}
orgs: {{}}
people:
  - name: 田中さん
    aliases: [Tanaka]
    team: Web 制作   # kept
    relation: 報告先
    circles: [work]
    report_for: [予算の見通し]
  - name: 山本さん
    circles: [work]
    role: 制作会社の担当
  - name: ゆうき
    circles: [private]
    relation: 大学の同級生
""", encoding='utf-8')
    (workspace / 'data/projects/web.yaml').write_text(f"""id: web
prefix: WEB
name: Web サイトのリニューアル
status: active
color: 2
members: [田中さん]
report_to: []
tasks:
  - id: WEB-1
    title: トップページの構成を決める
    status: doing
    people: [田中さん]
    next_action: 案を2つに絞る
    log:
      - {{date: {day(0)}, note: "[作業] 見出しの並びを直した"}}
      - {{date: {day(-1)}, note: "[作業] 写真を差し替えた"}}
  - id: WEB-2
    title: 見積もりをもらう
    status: waiting
    waiting_for: 山本さんの見積もり
    waiting_since: {day(-6)}
    next_action: 届いたら比べる
    log: []
  - id: WEB-3
    title: 公開日の案を送る
    status: done
    people: [田中さん]
    next_action: ""
    log:
      - {{date: {day(-2)}, note: "[作業] 送った"}}
""", encoding='utf-8')
    text = profile.read_text(encoding='utf-8')
    import re as _re
    text = _re.sub(r'(?m)^schedule_exceptions:.*\n(?:[ -].*\n)*', '', text)
    profile.write_text(text.rstrip() + f"""
schedule_exceptions:
  - {{date: {day(-5)}, time: "14:00-15:00", title: 田中さんとの定例}}
  - {{date: {day(2)}, time: "14:00-15:00", title: 田中さんとの定例}}
""", encoding='utf-8')
    (workspace / 'minutes').mkdir(exist_ok=True)
    (workspace / 'minutes' / f'{day(-5)}_田中さんとの定例.md').write_text("""# 田中さんとの定例

## 決定事項

- 写真は明るい色のものにそろえる。 → WEB-1

## ToDo（佐藤）

- [ ] トップページの案を2つに絞る。 → WEB-1
- [ ] 公開日の案を送る。 → WEB-3

## 待ち・他の人のToDo

- 田中さんが予算の上限を確かめる。
""", encoding='utf-8')
(root/'config.json').write_text(__import__('json').dumps({'workspace':str(workspace),'documents':str(source)}))
print('Fixture:',root,flush=True)
tasks.serve(int(os.environ.get('FIXTURE_PORT') or 8976))
