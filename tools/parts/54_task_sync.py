# Part of tasks.py: tasks shared between one person's PCs through DayShirube Cloud (tools/task_sync_gate.py).
#
# Loaded into the namespace of tasks.py like the other parts (docs/code-structure.md).
from __future__ import annotations

TASK_SYNC_WORDS = {
    "offline": "入口につながりません。つながったら続きを送ります",
    "signed_out": "Cloud の接続が切れています。設定の「アカウント」からつなぎ直してください",
    "no_plan": "Cloud の契約が確認できません。タスクはこの PC に残っています",
    "off": "この入口では、タスクの同期をまだ使えません",
    "closed": "別の PC で同期を終えています。この PC のファイルは残っています。task-sync leave <大枠> で印を外せます",
    "already_there": "同じ大枠か、同じ番号の頭文字の大枠が、すでに同期されています",
    "already_here": "この PC に、同じ番号の頭文字の大枠があります",
    "already_on": "この PC では、すでに同期しています",
    "not_shared": "その大枠は同期されていません",
    "too_new": "新しい版の DayShirube で同期された大枠です。この PC の DayShirube を更新してください",
    "unknown_kind": "この入口では、まだ同期できない種類です",
    "git_sync": "GitHub を使う同期（pcsync）と一緒には使えません",
    "missing": "大枠のファイルが見つかりません",
    "busy": "ファイルが続けて書き換わっているため、あとでやり直します",
    "nothing_to_choose": "選ぶものはありません",
    "too_many_projects": "同期できる大枠の数を超えています",
    "too_large": "1回に送れる大きさを超えています",
    "full": "預けられる量を超えています",
    "secret": "パスワードやトークンらしい文字があるため、送っていません",
    "number": "番号の形が違うため、送っていません",
}


def _task_sync_word(why: str) -> str:
    if why.startswith("many_gone"):
        return "タスクが一度に5件以上消えているため、送らずに止めました。ファイルを確かめてください"
    if why.startswith("unreadable"):
        return "大枠のファイルを読めないため、送らずに止めました（tasks.py check で確認）"
    return TASK_SYNC_WORDS.get(why, why)


def _task_sync_on() -> bool:
    return any((ROOT / ".bridge/task-sync").glob("*.json"))


def _task_sync():
    """The shared projects, or None when this PC is not linked to an account."""
    import cloud_link
    import task_sync_gate
    conf = cloud_link.load(ROOT)
    return task_sync_gate.Shared(ROOT, task_sync_gate.over_https(conf)) if conf else None


def task_sync_next_id(project_id: str) -> str | None:
    """A number set aside for this PC when the project is shared. Never waits for the network."""
    if not _task_sync_on():
        return None
    import task_sync
    import task_sync_gate
    try:
        return task_sync_gate.Shared(ROOT, None).next_id(project_id)
    except (task_sync.Paused, OSError, ValueError):
        return None


def task_sync_loop() -> None:
    """In the background of serve. Costs nothing while nothing is shared."""
    import time
    import account_settings
    import notify_presence
    import task_sync_gate
    said, asked = None, task_sync_waiting()
    while True:
        try:
            on, keeps = _task_sync_on(), account_settings.kept(ROOT)
            shared = _task_sync() if on or keeps else None
            if shared and keeps:
                try:
                    account_settings.follow(shared)
                except (task_sync_gate.Stopped, task_sync_gate.Offline, account_settings.Refused):
                    pass        # sent the next time round
            if not shared or not on:
                time.sleep(30)
                continue
            # Taken before the round: a save that lands during it, or while the screens are refreshed, starts another one.
            seen = shared.stamps()
            result = shared.round()
            if any(r.get("changed") for r in result.values()) or asked != task_sync_waiting():
                refresh_outputs()
                asked = task_sync_waiting()
            why = {p: r["why"] for p, r in result.items() if not r["ok"]}
            if why != said and why:
                sys.stderr.write("タスクの同期: " + " / ".join(f"{p}: {_task_sync_word(w)}" for p, w in why.items()) + "\n")
            said = why
            task_sync_gate.wait(shared, seen, lambda: notify_presence.screen_active() or notify_presence.at_desk())
        except Exception as ex:
            sys.stderr.write(f"タスクの同期 失敗: {type(ex).__name__}\n")
            time.sleep(60)


def task_sync_waiting() -> int:
    """Differences between the PCs that wait for the person's choice (a line on Today)."""
    if not _task_sync_on():
        return 0
    import task_sync_desk
    import task_sync_gate
    try:
        return task_sync_desk.waiting(task_sync_gate.Shared(ROOT, None))
    except (OSError, ValueError, AttributeError):
        return 0


def task_sync_status(ask_cloud: bool) -> dict:
    """For Settings > Account. What this PC knows, or what the account holds (one request to the gateway)."""
    import task_sync_desk
    shared = _task_sync()
    if not shared:
        return {"linked": False}
    return {"linked": True, **(task_sync_desk.there(shared) if ask_cloud else task_sync_desk.here(shared))}


_TASK_SYNC_LOOKS = ("preview", "portable-review")      # these change nothing


def task_sync_act(req: dict) -> dict:
    """A button in Settings > Account. A reason it cannot be done comes back as `code`, with the sentence of the command line."""
    import task_sync
    import task_sync_desk
    import task_sync_gate
    shared = _task_sync()
    try:
        if not shared:
            raise task_sync_gate.Stopped("signed_out")
        if str(req.get("action", "")).startswith("portable-"):
            import portable_sync
            done = portable_sync.act(shared, req)
        else:
            done = task_sync_desk.act(shared, req)
    except (task_sync.Paused, task_sync.Refused, task_sync_gate.Stopped, task_sync_gate.Offline) as ex:
        why = "offline" if isinstance(ex, task_sync_gate.Offline) else str(ex)
        return {"error": _task_sync_word(why), "code": why.partition(":")[0]}
    finally:
        if req.get("action") not in _TASK_SYNC_LOOKS:      # even a sync that was cut off may have changed the file
            refresh_outputs()
    return done if req.get("action") in _TASK_SYNC_LOOKS else {**done, **task_sync_status(False), "data": app_payload()}


def _task_sync_report(result: dict) -> bool:
    fine = True
    for project, r in result.items():
        if not r["ok"]:
            fine = False
            print(f"✗ {project}: {_task_sync_word(r['why'])}")
            continue
        print(f"✓ {project}: 同期済み")
        for task, fields in r["held"].items():
            for name, both in fields.items():
                fine = False
                print(f"  ! {task} の「{'タスク全体' if name == '*' else name}」が、もう1台と違います")
                print(f"    この PC: {str(both['mine'])[:120]}")
                print(f"    もう1台: {str(both['theirs'])[:120]}")
                for side, label in (("mine", "この PC"), ("theirs", "もう1台")):
                    print(f"    {label}を残す: tasks.py task-sync choose {project} {task} '{name}' {side} {both['code']}")
        for task, why in r["blocked"].items():
            fine = False
            print(f"  ! {task}: {_task_sync_word(why)}")
    return fine


def task_sync_cmd(args: list[str]) -> int:
    """task-sync [status | list | preview|start|join|leave|end <project> | now | choose <project> <task> <field> mine|theirs <code>]"""
    import task_sync
    import task_sync_gate
    sub, rest = (args[0], args[1:]) if args else ("status", [])
    want = {"status": 0, "list": 0, "now": 0, "preview": 1, "start": 1, "join": 1, "leave": 1, "end": 1, "choose": 5}
    if sub not in want or len(rest) != want[sub] or (sub == "choose" and rest[3] not in ("mine", "theirs")):
        print("使い方: tasks.py task-sync [status | list | preview <大枠> | start <大枠> | join <大枠> | now | leave <大枠> | end <大枠> | choose <大枠> <タスク> <項目> mine|theirs <表示された符号>]")
        return 1
    shared = _task_sync()
    if sub == "status":
        names = task_sync_gate.Shared(ROOT, None).names()
        if not names:
            print("同期しているタスクはありません")
            return 0
        found = (shared or task_sync_gate.Shared(ROOT, None)).status()
        if not found.get("projects"):
            print("まだ同期していません: " + "、".join(names))
            return 0
        print(f"最後の同期: {dt.datetime.fromtimestamp(found['at']):%m/%d %H:%M}")
        return 0 if _task_sync_report(found["projects"]) else 1
    if not shared:
        print("✗ 先に、設定の「アカウント」から DayShirube Cloud につないでください")
        return 1
    try:
        if sub == "list":
            for project, p in shared.gate.projects().items():
                print(f"{'●' if project in shared.names() else '○'} {project}: {p['name']}（{p['prefix']}）")
            if newer := shared.gate.beyond():
                print(f"ほかに {len(newer)}件あります。この PC の DayShirube を更新すると受け取れます")
        elif sub == "preview":
            seen = shared.client(rest[0]).preview()
            print(f"送るもの: タスク {seen['tasks']}件・進捗の記録 {seen['logs']}件")
            print(f"この PC に残すもの: 古い記録 {seen['logs_kept_here']}件・PC 内のファイルへのリンク {seen['links_kept_here']}件")
        elif sub == "now":
            return 0 if _task_sync_report(shared.round()) else 1
        elif sub == "leave":
            shared.leave(rest[0])
            print("✓ この PC の同期を終えました。ファイルは残っています")
        elif sub == "end":
            shared.end(rest[0])
            print("✓ すべての PC の同期を終え、入口に預けた内容を消しました。各 PC のファイルは残っています")
        else:
            done = shared.choose(*rest) if sub == "choose" else getattr(shared, sub)(rest[0])
            refresh_outputs()
            if done.get("again"):
                print("✗ 表示したあとに内容が変わったため、反映していません。もう一度選んでください")
            return 0 if _task_sync_report({rest[0]: {"ok": True, **done}}) else 1
    except (task_sync.Paused, task_sync.Refused, task_sync_gate.Stopped, task_sync_gate.Offline) as ex:
        print("✗ " + _task_sync_word("offline" if isinstance(ex, task_sync_gate.Offline) else str(ex)))
        return 1
    return 0
