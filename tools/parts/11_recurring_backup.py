# tasks.py の一部: 定常タスクの自動生成・Git の自動バックアップ。
#
# 単独では動かない。tasks.py が番号の順に、tasks.py と同じ名前空間に読み込む（どのファイルの関数・定数も、ほかのファイルからそのまま使える）。
# 新しい機能は、合うファイルに足すか、番号を付けた新しいファイルを足す（docs/code-structure.md）。
from __future__ import annotations

# ---------- 定常タスクの自動生成（data/recurring.yaml） ----------
REC_FILE = DATA / "recurring.yaml"
REC_TAG = "[定常]"


def load_recurring() -> list[dict]:
    if not REC_FILE.exists():
        return []
    return (yaml.safe_load(REC_FILE.read_text(encoding="utf-8")) or {}).get("recurring") or []


def _rec_dues(r: dict, day: dt.date, hol: set) -> list[dt.date]:
    """今日以降の直近の回の期限。営業日でなければ前の営業日に寄せる。"""
    import calendar
    out = []
    if r.get("rule") == "monthly":
        for k in range(0, 3):
            y, m = day.year + (day.month - 1 + k) // 12, (day.month - 1 + k) % 12 + 1
            out.append(dt.date(y, m, min(int(r["day"]), calendar.monthrange(y, m)[1])))
    elif r.get("rule") == "weekly":
        first = day + dt.timedelta(days=(WEEKDAYS.index(r["weekday"]) - day.weekday()) % 7)
        out = [first + dt.timedelta(days=7 * k) for k in range(0, 3)]
    res = []
    for d in out:
        while not is_workday(d, hol):
            d -= dt.timedelta(days=1)
        res.append(d)
    return res


def generate_recurring(day: dt.date) -> list[str]:
    """期限の lead_days 営業日前になった回をタスクにする。作った回は last_generated に残す（二重には作らない）。"""
    hol = holidays(load_profile())
    made = []
    for r in load_recurring():
        if r.get("paused"):
            continue
        last, until = to_date(r.get("last_generated")), to_date(r.get("until"))
        for due in _rec_dues(r, day, hol):
            if due < day or (last and due <= last) or (until and due > until):
                continue
            if business_days_between(day, due, hol) > int(r.get("lead_days", 5)):
                continue
            f = {"month": due.month, "year": due.year, "date": f"{due.month}/{due.day}"}
            res = add_task({"project": r["project"], "title": str(r["title"]).format(**f), "due": due, "kind": "routine",
                            "priority": r.get("priority") or "mid", "estimate_h": r.get("estimate_h"),
                            "next_action": str(r.get("next_action") or "").format(**f), "people": r.get("people"),
                            "links": r.get("links"), "note": f"{REC_TAG} 定常タスクから自動で追加（recurring.yaml: {r['id']}）"})
            lines = REC_FILE.read_text(encoding="utf-8").split("\n")
            s, e, ind = _find_task_block(lines, r["id"])
            _set_field(lines, s, e, ind, "last_generated", due.isoformat())
            after = "\n".join(lines)
            yaml.safe_load(after)
            REC_FILE.write_text(after, encoding="utf-8")
            last = due
            made.append(f"{res['id']} {str(r['title']).format(**f)}（期限 {due:%m/%d}）")
    return made


# ---------- Git 自動バックアップ ----------
_GIT_LOCK = __import__("threading").Lock()   # serve の中で、画面の操作とチャットの終わりのバックアップが重ならないように


def backup(message: str = "") -> str:
    """変更があれば Git にコミットする。Git の管理下でなければ何もしない。失敗しても本体の処理は止めない。"""
    status, detail = git_backup_result(message)
    if status in ("failed", "deferred"):
        sys.stderr.write(f"backup: {detail}\n")
    return detail if status == "committed" else ""


def git_backup_result(message: str) -> tuple[str, str]:
    with _GIT_LOCK:
        return _backup(message)


def _backup(message: str) -> tuple[str, str]:
    import subprocess
    import git_runtime

    def git(*a):
        return subprocess.run([executable, "-C", str(ROOT), "-c", "core.quotepath=false", *a],
                              capture_output=True, text=True, timeout=30)

    def permission_denied(error):
        return any(text in error for text in ("Operation not permitted", "Permission denied", "Read-only file system"))

    def failure(step, error):
        detail = f"{step}: {error.strip()}"
        if permission_denied(error):
            return "deferred", f"{detail}。チャットから実行した場合は、終了後に画面側でもバックアップを試みます"
        return "failed", detail

    try:
        if not (ROOT / ".git").exists():
            return "skipped", "ワークスペースは Git の管理外"
        if (ROOT / ".git" / "MERGE_HEAD").exists():   # PC 間の同期の競合を手で直している途中
            return "deferred", "マージの解消待ち"
        executable = git_runtime.find()
        if executable is None:
            return "skipped", "Git が利用できません"
        state = git("status", "--porcelain", "--untracked-files=all")
        if state.returncode != 0:
            return failure("git status", state.stderr)
        st = [l[3:].strip() for l in state.stdout.splitlines() if l.strip()]
        if not st:
            return "unchanged", "変更なし"
        stage = git("add", "-A")
        if stage.returncode != 0:
            return failure("git add", stage.stderr)
        names = "、".join(Path(f.split(" -> ")[-1].strip('"')).name for f in st[:4]) + (f" ほか{len(st) - 4}件" if len(st) > 4 else "")
        msg = f"{message or '自動バックアップ'}（{names}）"
        r = git("commit", "-q", "-m", msg)
        if r.returncode != 0 and not permission_denied(r.stderr):  # 名前・メールが未設定の環境（サービス起動など）
            r = git("-c", "user.name=Bridge", "-c", "user.email=bridge@localhost", "commit", "-q", "-m", msg)
        if r.returncode != 0:
            return failure("git commit", r.stderr)
        pcsync_after_commit()   # PC 間の同期（リモートがあるときだけ、裏で送り出す。parts/26_pcsync.py）
        return "committed", msg
    except Exception as ex:
        return "failed", str(ex)


def refresh_outputs(*, project: str | None = None) -> None:
    build_app()
    import contextlib
    import io
    with contextlib.redirect_stdout(io.StringIO()):
        sync(dt.date.today(), project=project)


def app_payload() -> dict:
    import json
    text = (GEN / "data.js").read_text(encoding="utf-8")
    return json.loads(text[text.index("=") + 1:].strip().rstrip(";"))
