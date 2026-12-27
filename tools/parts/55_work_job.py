# Part of tasks.py: `tasks.py work-job`, one piece of work handed to DayShirube Cloud (tools/work_job.py).
#
# Loaded into the namespace of tasks.py like the other parts (docs/code-structure.md).
from __future__ import annotations

WORK_JOB_STAGES = {"find": "資料を探しています", "make": "作っています", "check": "検査しています"}
WORK_JOB_STATES = {"done": "✓ できました（検査に合格）", "nothing": "－ 今は変える必要がありません", "handback": "？ 確認が必要なため、止めました",
                   "changed": "！ 作業中に資料が変わったため、成果を出していません", "failed": "✗ 最後まで終わりませんでした", "running": "… 途中です（または途中で止まりました）"}


def _work_job_show(r: dict) -> None:
    import work_job
    folder = work_job.home(ROOT) / r["id"]
    print(f"{WORK_JOB_STATES.get(r['state'], r['state'])}  {r['id']}\n依頼: {r['goal']}")
    if r.get("message"):
        print(r["message"])
    if r.get("state") != "done" and (r.get("changes") or r.get("draft")):
        print("\n下の見本は検査に合格していません。そのまま使わないでください。")
    for name, diff in (r.get("changes") or {}).items():
        print(f"\n■ 直した見本: {folder / 'copies' / name}\n{diff}")
    if r.get("draft"):
        print(f"\n■ 新しい文書: {folder / 'draft.md'}\n{(folder / 'draft.md').read_text(encoding='utf-8').rstrip()}")
    if r.get("sources"):
        print("\n使った資料（足りないものがないか確かめてください）:\n" + "\n".join("- " + s for s in r["sources"]))
    if r.get("missing"):
        print("見つからなかったもの: " + r["missing"])
    if r.get("unusable"):
        print("読めなかったもの: " + "、".join(r["unusable"]))
    if r.get("cost_microusd") is not None:
        print(f"\nAI の枠: 約{r['cost_microusd'] / 1e6:.4f}ドル（{r.get('steps', 0)}回）")
    print("元の資料は変えていません。")


def work_job_cmd(args: list[str]) -> int:
    """work-job "<what to do>" [--copy-only | --new-only] | list | show <id>"""
    import work_job
    flags, rest = {a for a in args if a.startswith("--")}, [a for a in args if not a.startswith("--")]
    if rest == ["list"] and not flags:
        for r in work_job.records(ROOT)[:20]:
            print(f"{r['id']}  {WORK_JOB_STATES.get(r['state'], r['state'])}  {r['goal'][:60]}")
        return 0
    if rest[:1] == ["show"] and len(rest) == 2 and not flags:
        found = next((r for r in work_job.records(ROOT) if r["id"] == rest[1]), None)
        if not found:
            print("✗ その番号の仕事は見つかりません（work-job list で確かめられます）")
            return 1
        _work_job_show(found)
        return 0
    if len(rest) != 1 or flags - {"--copy-only", "--new-only"} or len(flags) > 1:
        print("使い方: tasks.py work-job \"<頼みたいこと>\" [--copy-only（資料を直した見本だけ） | --new-only（新しい文書だけ）] | list | show <番号>")
        return 1
    import cloud_link
    conf = cloud_link.load(ROOT)
    if not conf:
        print("✗ 先に、設定の「アカウント」から DayShirube Cloud につないでください")
        return 1
    try:
        record = work_job.start(ROOT, rest[0], conf, may_edit="--new-only" not in flags, may_create="--copy-only" not in flags,
                                tell=lambda stage: print(WORK_JOB_STAGES[stage] + "…", flush=True))
    except cloud_link.Unsupported:
        print("✗ つないでいる DayShirube Cloud では、仕事を任せる機能をまだ使えません")
        return 1
    except (RuntimeError, ValueError, OSError) as ex:
        print("✗ " + (str(ex) if not isinstance(ex, OSError) else "DayShirube Cloud につながらないか、ファイルを保存できません"))
        return 1
    print()
    _work_job_show(record)
    return 0 if record["state"] in ("done", "nothing", "handback") else 1
