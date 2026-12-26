# tasks.py part: the "when quota is spare" queue (tools/spare_queue.py does the work. docs/spare.md).
from __future__ import annotations

_SPARE = None
_SPARE_READ: dict = {}   # agent -> (when, quota). Reading Codex starts a process, reading Claude asks Haiku


def _spare_folders() -> list[str]:
    return [str(p) for p in dict.fromkeys(Path(f["path"]).expanduser().resolve() for f in work_folders()) if p.is_dir()]


def _spare_bin(agent: str) -> str | None:
    if agent == "claude":
        return _claude_bin()
    import codex_setup
    return codex_setup.find_bin()


def _spare_quota(agent: str, ahead: bool = False) -> dict | None:
    import subprocess
    import time
    import spare_queue
    now = time.time()
    if agent == "claude":
        data = _json_load(CLAUDE_LIMITS, {}) or {}
        quota = spare_queue.claude_quota(data, now)
        # Other devices also use this quota. Confirm an old reading, but only when it would allow a start.
        if quota and (now - quota["observed"] < 900 or spare_queue.blocked(quota, now, ahead)):
            return quota
        if not quota and (not ahead or data.get("billing") == "api" or data.get("isUsingOverage")):
            return None   # research ahead of work also asks when the last reading is from before the reset
        if now - _SPARE_READ.get(agent, (0, None))[0] < 900:
            return None
        _SPARE_READ[agent] = (now, None)
        try:
            return spare_queue.claude_quota(limits_refresh(), now)
        except (OSError, RuntimeError, subprocess.SubprocessError):
            return None
    at, quota = _SPARE_READ.get(agent, (0, None))
    if (quota and quota["reset"] <= now) or now - at >= (60 if spare_obj().running() else 600):
        import codex_connection
        try:
            exe = _spare_bin(agent)
            quota = spare_queue.codex_quota(codex_connection.subscription_allowance(exe, Path.home())[1], now) if exe else None
        except Exception as ex:   # sign-in, old CLI and protocol errors all mean "unknown"
            sys.stderr.write(f"Codex quota: {type(ex).__name__}\n")
            quota = None
        _SPARE_READ[agent] = (now, quota)
    return quota


def _spare_deadlines():
    """Prefer the earlier of a task deadline and its next scheduled work block."""
    import datetime as date_time
    import plan_draft
    now = date_time.datetime.now()
    dates = {t["id"]: str(t["due"])[:10] + "T23:59" for _, t in iter_tasks(load_projects())
             if t.get("due") and t.get("id")}
    for offset in range(14 - now.weekday()):
        day = now.date() + date_time.timedelta(days=offset)
        for block in _daily_blocks(day):
            start = day.isoformat() + "T" + str(block.get("start") or "").zfill(5)
            if start <= now.isoformat() or "不参加" in str(block.get("title")):
                continue
            for task in plan_draft.task_ids(block.get("task")):
                dates[task] = min(dates.get(task, start), start)
    return dates


def spare_obj():
    global _SPARE
    if _SPARE is None:
        import spare_queue
        _SPARE = spare_queue.Spare(GEN, binaries=_spare_bin, quotas=_spare_quota, folders=_spare_folders,
                                   deadlines=_spare_deadlines,
                                   chats_running=lambda: bool(chat_running()), on_limits=_limits_merge,
                                   ahead_quotas=lambda agent: _spare_quota(agent, ahead=True), on_pick=look_ahead_pick)
    return _SPARE


def spare_running() -> bool:
    return _SPARE is not None and _SPARE.running()


def spare_status() -> dict:
    out = spare_obj().status()
    # Count active conversations once per period. Never read chat bodies.
    import time
    now = time.time()
    ages = [now - _chat_updated_key(row) for row in _chat_session_rows()]
    out["chats"] = {str(days): sum(0 <= age < days * 86400 for age in ages) for days in (7, 14)}
    names = {str(Path(f["path"]).expanduser().resolve()): f.get("name") or Path(f["path"]).name for f in work_folders()}
    out["folders"] = [{"path": p, "name": names.get(p, Path(p).name)} for p in out["folders"]]
    return out


def spare_action(req: dict) -> dict:
    s, action = spare_obj(), req.get("action")
    if action == "add":
        s.add(req.get("message"), kind=req.get("kind") or "files", folder=req.get("folder") or "", agent=req.get("agent") or "auto")
    elif action == "pause":
        s.pause(req.get("on") is True)
    elif action == "stop":
        s.stop()
    elif action == "decide":
        s.decide(int(req["id"]), req.get("pick"), req.get("rating", ""), req.get("minutes"))
    elif action in ("remove", "retry", "keep_draft"):
        getattr(s, action)(int(req["id"]))
    else:
        raise ValueError("操作が不明です")
    return spare_status()


def spare_loop() -> None:
    import time
    spare_obj().recover()
    while True:
        try:
            if not local_off("spare"):
                spare_obj().tick()
        except Exception as ex:
            sys.stderr.write(f"spare queue: {type(ex).__name__}: {ex}\n")
        time.sleep(60)


def spare_cli(args: list[str]) -> int:
    import argparse
    import spare_queue
    ap = argparse.ArgumentParser(prog="tasks.py spare")
    sub = ap.add_subparsers(dest="cmd")
    add = sub.add_parser("add")
    add.add_argument("message")
    add.add_argument("--folder", default="")
    add.add_argument("--web", action="store_true")
    add.add_argument("--agent", choices=spare_queue.AGENTS, default="auto")
    for name in ("show", "remove", "decide"):
        p = sub.add_parser(name)
        p.add_argument("id", type=int)
        if name == "decide":
            p.add_argument("answer", choices=("yes", "no"))
    a = ap.parse_args(args)
    s = spare_obj()
    try:
        if a.cmd == "add":
            print(f"空いたらやる #{s.add(a.message, kind='web' if a.web else 'files', folder=a.folder, agent=a.agent)} に入れました")
        elif a.cmd == "show":
            row = next((r for r in s.results() if r["id"] == a.id), None)
            print(row["result"] if row else "この結果が見つかりません")
        elif a.cmd == "remove":
            s.remove(a.id)
            print("取り消しました")
        elif a.cmd == "decide":
            s.decide(a.id, "used" if a.answer == "yes" else "skipped")
            print("記録しました")
        else:
            for r in s.status()["items"]:
                print(f"#{r['id']} [{r['state']}] {r['message'].splitlines()[0][:80]} {r['error']}".rstrip())
            print(spare_queue.text_brief(s.results()) or "まだ決めていない結果はありません")
    except ValueError as ex:
        print(ex)
        return 1
    return 0
