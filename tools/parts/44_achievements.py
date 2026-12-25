# Part of tasks.py: finished work that was never registered as a task.
#
# Does not run on its own. tasks.py loads the parts in order into one namespace (docs/code-structure.md).
from __future__ import annotations

# ---------- Achievements (tasks.py achieve) ----------
# One is an ordinary done task with `unplanned: true`, so the board, the weekly report and search pick it up as they are.
ACHIEVE_TAG = "[実績]"
ACHIEVE_SIMILAR_DAYS = 14
ACHIEVE_USAGE = '使い方: tasks.py achieve <タスクの ID か大枠> "できたこと" --log "何がどう変わったか" [--date YYYY-MM-DD] [--force]'


def _achieve_project(where: str) -> dict:
    """A project by its id or prefix, or the project a task belongs to."""
    projects = load_projects()
    for p in projects:
        if where in (p.get("id"), p.get("prefix")) or any(t.get("id") == where for t in p["tasks"]):
            return p
    raise KeyError(f"タスクも大枠も見つからない: {where}（大枠: {', '.join(str(p.get('id')) for p in projects)}）")


def _similar_achievement(project: dict, title: str, day: dt.date) -> dict | None:
    from difflib import SequenceMatcher
    squeeze = lambda v: re.sub(r"[\s、。・「」（）()]", "", str(v or "")).lower()
    want = squeeze(title)
    for t in project["tasks"]:
        have = squeeze(t.get("title"))
        if have == want and t.get("status") != "dropped":
            return t
        near = to_date(t.get("last_touched"))
        if t.get("unplanned") is True and t.get("status") == "done" and near and abs((day - near).days) <= ACHIEVE_SIMILAR_DAYS \
                and SequenceMatcher(None, want, have, autojunk=False).ratio() >= 0.7:
            return t
    return None


def add_achievement(where: str, title: str, note: str, day: dt.date | None = None, force: bool = False) -> dict:
    """Adds one done task marked `unplanned`. The caller holds worklog_lock."""
    title, note, today = _one_line(title), _one_line(note), dt.date.today()
    day = day or today
    if not title or not note:
        raise ValueError("できたことと --log（何がどう変わったか）の両方が要ります")
    if day > today:
        raise ValueError(f"先の日付には積めません: {day}")
    p = _achieve_project(where)
    like = None if force else _similar_achievement(p, title, day)
    if like:
        raise ValueError(f"似たタスクがあります: {like['id']}「{like.get('title')}」。続きなら worklog {like['id']} で足す。別の成果なら --force を付ける")
    import ai_history
    ctx = ai_history.context_for(ROOT)
    if ctx is None:
        raise ValueError("記録しない指定があるため、実績を保存しません")
    tid, path = next_id(p["id"]), PROJECTS / p["_file"]
    before = path.read_text(encoding="utf-8")
    lines = before.split("\n")
    j, a = _task_slot(lines)
    b = a + "  "
    block = [f"{a}- id: {tid}", f"{b}title: {_yaml_str(title)}", f"{b}status: done", f"{b}priority: mid", f"{b}unplanned: true",
             f"{b}due: null", f"{b}estimate_h: null", f"{b}requirements: []", f"{b}people: []", f"{b}links: []",
             f'{b}next_action: ""', f'{b}waiting_for: ""', f"{b}last_touched: {day.isoformat()}",
             f"{b}log:", f"{b}  - {{date: {day.isoformat()}, note: {_yaml_str(f'{ACHIEVE_TAG} {note}')}}}"]
    lines[j:j] = ([""] if lines[j - 1].strip() and not lines[j - 1].startswith("tasks:") else []) + block
    after = "\n".join(lines)
    after += "" if after.endswith("\n") else "\n"
    got = next((t for t in yaml.safe_load(after)["tasks"] if t.get("id") == tid), None)
    if not got or got.get("title") != title or got.get("unplanned") is not True:
        raise RuntimeError("書き換えの検証に失敗（追加した実績が読めない）")
    with ai_history.operation(ROOT, "worklog", tid, ctx):
        return {"id": tid, "project": p["id"], "undo": _save_checked(path, before, after, tid)}


def achieve_cli(args: list[str]) -> int:
    values = {k: _option(args, f"--{k}") for k in ("log", "date") if f"--{k}" in args}
    if len(args) < 2 or args[0].startswith("-") or args[1].startswith("-"):
        print(ACHIEVE_USAGE)
        return 1
    with worklog_lock():
        try:
            day = dt.date.fromisoformat(values["date"]) if values.get("date") else None
            res = add_achievement(args[0], args[1], values.get("log") or "", day, "--force" in args)
        except Exception as ex:
            print(f"実績: 積めませんでした（{ex.args[0] if ex.args else ex}）", file=sys.stderr)
            return 1
        print(f"実績: {res['id']}「{_one_line(args[1])}」を積みました（取り消すときは set-status {res['id']} dropped）")
        try:
            build_app()
            print("画面用データ: 更新済み")
        except Exception as ex:
            print(f"画面用データ: 更新失敗（{ex}）")
        status, detail = git_backup_result(f"実績: {res['id']} を記録")
        print(f"Git バックアップ: {'コミット済み' if status == 'committed' else detail or status}")
    return 0
