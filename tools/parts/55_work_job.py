# Part of tasks.py: one piece of work handed to DayShirube Cloud, from `tasks.py work-job` (tools/work_job.py) and from a task on
# the screen (tools/work_job_desk.py).
#
# Loaded into the namespace of tasks.py like the other parts (docs/code-structure.md).
from __future__ import annotations

WORK_JOB_STAGES = {"find": "資料を探しています", "make": "作っています", "check": "検査しています"}
WORK_JOB_STATES = {"queued": "順番待ち", "done": "✓ できました（検査に合格）", "nothing": "－ 今は変える必要がありません", "handback": "？ 確認が必要なため、止めました",
                   "changed": "！ 作業中に資料が変わったため、成果を出していません", "failed": "✗ 最後まで終わりませんでした", "stopped": "－ 途中で止めました", "running": "… 途中です（または途中で止まりました）"}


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
    print("画面から、元の資料に反映済みです。" if r.get("applied") else "元の資料は変えていません。")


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


# ---- from a task on the screen (/api/work-job, app/js/features/work-job.js) ----
def work_job_running() -> list[dict]:
    import work_job_desk
    return work_job_desk.running(ROOT)


def work_job_status(task: str) -> dict:
    import account
    import work_job_desk
    return {"available": not net_quiet() and account.work_jobs(ROOT), **work_job_desk.status(ROOT, task)}


def _work_job_note(record: dict, text: str) -> None:
    """Leave one line in the task. A task that is gone, or a wish not to be recorded, does not undo the work."""
    try:
        with worklog_lock():
            work_log(record.get("task") or "", {"log": text})
    except (KeyError, ValueError, RuntimeError, OSError) as ex:
        sys.stderr.write(f"[work-job] not written to the task: {ex}\n")


def work_job_act(req: dict) -> dict:
    import work_job_desk
    action, job, task = req.get("action"), str(req.get("id") or ""), str(req.get("task") or "")
    if action == "support":
        import account
        import work_support
        if net_quiet() or not account.work_jobs(ROOT):
            raise ValueError("この接続先では、まだ使えません")
        try:
            project, item = _task_and_project(task)
        except KeyError:
            raise ValueError("このタスクは見つかりません。画面を読み直してください") from None
        return work_support.prepare(ROOT, project, item, req)
    if action in ("start", "resume"):
        import account
        import cloud_link
        try:
            _task_and_project(task)
        except KeyError:
            raise ValueError("このタスクは見つかりません。画面を読み直してください") from None
        conf = cloud_link.load(ROOT)
        if not conf:
            raise ValueError("先に、設定の「アカウント」から DayShirube Cloud につないでください")
        def allowed(tid):
            try:
                _, item = _task_and_project(tid)
                return (item.get("status") not in ("done", "dropped") and not net_quiet()
                        and cloud_link.load(ROOT) == conf and account.work_jobs(ROOT))
            except KeyError:
                return False
        if not allowed(task):
            raise ValueError("アカウント、利用枠、タスクを確認してください")
        if action == "resume":
            work_job_desk.resume(ROOT, conf, job, task, allowed)
            return work_job_status(task)
        started = work_job_desk.begin(ROOT, conf, goal=str(req.get("goal") or ""), task=task, kind=str(req.get("kind") or ""),
                                      enqueue=req.get("enqueue") is True, allowed=allowed, agree=req.get("agree") is True, instead=str(req.get("instead") or ""))
        return {"id": started, **work_job_status(task)}
    if action == "stop":
        work_job_desk.stop(ROOT, job)
    elif action == "dismiss":
        work_job_desk.dismiss(ROOT, job)
    elif action in ("apply", "take_back"):
        record = getattr(work_job_desk, action)(ROOT, job)
        docs_invalidate()
        files = "、".join(Path(f).name for f in (record["applied"]["files"] if action == "apply" else record["files"]))
        if action == "apply":
            sources = "、".join(Path(f).name for f in record.get("sources") or [])
            _work_job_note(record, f"秘書に任せた結果を資料に反映した: {files}（使った資料: {sources}）")
        else:
            _work_job_note(record, f"秘書に任せた結果の反映を元に戻した: {files}")
    else:
        raise ValueError("unknown action")
    return work_job_status(task)
