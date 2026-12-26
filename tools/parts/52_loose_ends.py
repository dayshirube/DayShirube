# tasks.py part: conversations that stopped halfway (rules: tools/loose_ends.py. docs/loose-ends.md).
from __future__ import annotations

_LOOSE_JOBS: dict = {}   # job id -> result, or None while running


def _loose_sessions() -> list[dict]:
    """The list of conversations, without waiting for a long history to be read for the first time."""
    return chat_all_sessions(claude_sessions_ready()[0])


def _loose_lock():
    from file_lock import exclusive
    return exclusive(GEN / "loose_ends.lock")


def loose_ends_routine() -> dict:
    """The core's item in Settings > Automatic. Nothing starts when no conversation went quiet since the last time."""
    import loose_ends

    def needed() -> bool:
        return bool(loose_ends.candidates(_loose_sessions(), loose_ends.load(GEN), dt.datetime.now()))
    return {**loose_ends.ITEM, "needed": needed}


def _loose_ask(agent: str, cfg: dict, text: str) -> str:
    """One answer from an AI without tools. Nothing is kept as a conversation."""
    import chat_suggest
    import codex_accounts
    import codex_setup
    from secrets_vault import redact
    text = redact(text)
    if is_claude_agent(agent):
        exe = _claude_bin_for_extras()
        if not exe:
            raise ValueError("Claude Code を使えません。設定 → 自動 で AI を選び直してください")
        account = claude_account(agent)
        return chat_suggest._claude(exe, text, "", env=account.process_env() if account else None, model=cfg.get("model") or "haiku", timeout=240)
    adapter, exe = chat_agent_adapter(agent), codex_setup.find_bin()
    if not exe:
        raise ValueError("Codex を使えません。設定 → 自動 で AI を選び直してください")
    return chat_suggest._codex(exe, text, "", isolated=True, account=adapter if isinstance(adapter, codex_accounts.ManagedCodex) else None,
                               model=cfg.get("model") or "", effort=cfg.get("effort") or "low", timeout=300)


def _loose_read(ask, message: str) -> dict:
    """Read the quiet conversations with ask(text) and keep what to ask the person. Returns counts."""
    import loose_ends
    now = dt.datetime.now()
    folders = {str(Path(f["path"]).expanduser().resolve()): f["project"] for f in work_folders() if f.get("project")}
    with _loose_lock():
        state = loose_ends.load(GEN)
    todo, plain, failed = [], [], None
    for session in loose_ends.candidates(chat_all_sessions(), state, now)[:loose_ends.MAX_CHATS * 3]:
        try:
            row = loose_ends.excerpt(chat_history(session["id"]))
        except (OSError, ValueError):
            row = None
        if row is None:
            plain.append(session)
        elif len(todo) < loose_ends.MAX_CHATS:
            todo.append((session, {"title": session.get("title") or "", **row}))
    found: list = [(s, None) for s in plain]
    for i in range(0, len(todo), loose_ends.BATCH):
        batch = todo[i:i + loose_ends.BATCH]
        try:
            answer = loose_ends.parse(ask(message + "\n\n" + loose_ends.message([row for _, row in batch])), len(batch))
        except Exception as ex:   # the other conversations are still worth reading. These are read the next time
            failed = ex
            continue
        found += [(session, answer[n]) for n, (session, _) in enumerate(batch, 1) if n in answer]
    with _loose_lock():
        state = loose_ends.load(GEN)   # the person may have answered meanwhile
        for session, result in found:
            loose_ends.record(state, session, result, folders.get(str(Path(session["cwd"]).expanduser().resolve()), ""), now)
        loose_ends.save(GEN, state)
    if failed and len(found) == len(plain):
        raise ValueError(str(failed) if isinstance(failed, ValueError) else f"AI の返事を受け取れませんでした（{type(failed).__name__}）")
    return {"read": len(found) - len(plain), "asked": sum(1 for _, x in found if x and x["kind"] in loose_ends.ASKED)}


def loose_ends_start(cfg: dict, agent: str, message: str) -> str:
    """Returns the job for loose_ends_watch(). Reading takes minutes, so it runs beside the server."""
    import loose_ends
    import threading
    import time
    job = f"{loose_ends.KEY}:{time.time_ns()}"
    _LOOSE_JOBS.clear()   # routines run one at a time
    _LOOSE_JOBS[job] = None

    def run() -> None:
        try:
            _loose_read(lambda text: _loose_ask(agent, cfg, text), message)
            result = {"state": "done", "session": None, "error": ""}
        except Exception as ex:
            result = {"state": "failed", "session": None, "error": str(ex)[:300] or type(ex).__name__}
        _LOOSE_JOBS[job] = result
    threading.Thread(target=run, daemon=True, name="loose-ends").start()
    return job


def loose_ends_watch(job: str) -> dict | None:
    if job not in _LOOSE_JOBS:
        return {"state": "failed", "error": "DayShirube が終了したため、途中で止まりました"}
    return _LOOSE_JOBS[job]


def loose_ends_status(sessions=_loose_sessions) -> dict:
    import loose_ends
    state = loose_ends.load(GEN)
    rows = loose_ends.waiting(state, sessions(), dt.datetime.now()) if state["items"] else []
    return {"items": rows[:loose_ends.SHOWN], "total": len(rows), "off": list(state["off"])}


def loose_ends_action(req: dict) -> dict:
    import loose_ends
    chat = _chat_session_id(str(req.get("chat") or ""))
    with _loose_lock():
        state = loose_ends.load(GEN)
        loose_ends.decide(state, chat, str(req.get("action") or ""), dt.datetime.now(), str(req.get("task") or "")[:40])
        loose_ends.save(GEN, state)
    return loose_ends_status()


def loose_ends_brief() -> str:
    import loose_ends
    now = loose_ends_status(chat_all_sessions)   # a command can wait for the whole history
    return loose_ends.text_brief(now["items"], now["total"] - len(now["items"]))


def loose_ends_cli(args: list[str]) -> int:
    """loose-ends [task|later|drop <conversation> [--project <id>]]: what stopped halfway, and the person's answer."""
    import loose_ends
    try:
        if not args:
            print(loose_ends.text_brief(loose_ends.waiting(loose_ends.load(GEN), chat_all_sessions(), dt.datetime.now())) or "途中で止まっている話はありません")
            return 0
        if len(args) < 2 or args[0] not in ("task", "later", "drop"):
            print("使い方: tasks.py loose-ends [task <会話> --project <大枠> ／ later <会話> ／ drop <会話>]")
            return 1
        task = ""
        if args[0] == "task":
            row = next((x for x in loose_ends.load(GEN)["items"] if x["chat"] == args[1]), None)
            if not row:
                raise ValueError("この話はもう一覧にありません")
            project = _option(args, "--project") or row.get("project")
            if not project:
                raise ValueError("--project で大枠を指定してください")
            task = add_task({"project": project, "title": row["what"], "next_action": row["next"], "note": loose_ends.task_note(row)})["id"]
        loose_ends_action({"chat": args[1], "action": args[0], "task": task})
        if task:
            refresh_outputs()
        print({"task": f"{task} を追加しました", "later": f"{loose_ends.LATER_DAYS}日後にまた聞きます", "drop": "この会話のことはもう聞きません"}[args[0]])
    except (KeyError, OSError, ValueError) as ex:
        print(f"✗ {ex}", file=sys.stderr)
        return 1
    return 0
