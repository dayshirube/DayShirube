# tasks.py part: work that starts by itself (tools/routines.py has the rules. docs/routines.md).
from __future__ import annotations

_ROUTINES = None
_ADVISORY_SCAN = 0.0
ROUTINE_NOTE = (
    "\n\n---\nこの依頼は、本人が「設定 → 自動」で入れた自動の仕事として始まりました。本人は画面の前にいないので、質問で止まらず、"
    "決められることはおすすめで進めてください。許可が下りない操作は飛ばし、できなかったことを最後に書いてください。"
    "送信・公開・購入・削除はしないでください。最後に結果を短くまとめてください。"
)


def _routine_items() -> list[dict]:
    import advisory_review
    import packs
    import launcher_actions
    active = [p for p in packs.list_packs(ROOT, check_updates=False) if p["enabled"] and not p["error"]]
    local = [launcher_actions.routine()] if any(p["id"] == "pc" for p in active) else []
    return local + [{**r, "key": f"{p['id']}/{r['id']}", "pack": p["id"], "pack_name": p["name"], "official": bool(p["official"])}
            for p in active for r in p.get("routines") or [] if f"{p['id']}/{r['id']}" != launcher_actions.WEEKLY] + [*advisory_review.items(APP, GEN), backlog_routine(), look_ahead_routine(), loose_ends_routine()]


def _routine_agent(cfg: dict) -> str:
    """The chosen AI, or the first of Claude Code and Codex that can be used here."""
    agents = {a["id"]: a for a in chat_agents() if a["ok"] and chat_provider(a["id"]) in ("claude", "codex")}
    if cfg["agent"]:
        if cfg["agent"] not in agents:
            raise ValueError("選んだ AI が使えません。設定 → 自動 で選び直してください")
        return cfg["agent"]
    agent = next((x for x in ("claude", "codex") if x in agents), None) or next(iter(agents), None)
    if not agent:
        raise ValueError("Claude Code か Codex が必要です")
    return agent


def _routine_launch(item: dict, cfg: dict, message: str) -> str:
    if not any(row["key"] == item["key"] and row["ask"] == item["ask"] for row in _routine_items()):
        raise ValueError("パックの利用状態が変わりました")
    import launcher_actions
    if item["key"] == launcher_actions.WEEKLY:
        row = launcher_actions.execute(DATA, GEN, {"action": "action_begin", "id": "weekly"}, load_projects, {"pc"})
        return "local-weekly:" + row["id"]
    agent = _routine_agent(cfg)
    if item["key"] == "core/look-ahead":   # read-only runs in the queue, not a chat (parts/48_look_ahead.py)
        return look_ahead_start(cfg, agent, message)
    if item["key"] == "core/loose-ends":   # an AI without tools, not a chat (parts/52_loose_ends.py)
        return loose_ends_start(cfg, agent, message)
    title = f"{item['pack_name']}: {item['title']}"[:60]
    advisories = None
    if item["key"] == "core/advisories":
        import advisory_review
        advisories = advisory_review.pending(GEN)
        message += advisory_review.message(APP, advisories)
    # Nobody is there to answer a card: Claude's own check decides, and what it would ask about is refused.
    claude = is_claude_agent(agent)
    job = chat_start(message + ROUTINE_NOTE, None, cfg["model"] or None, "auto-deny" if claude else "auto", title=title,
                     agent=agent, effort=cfg["effort"] or None, ask=False, local_controls=claude)
    with _CHAT_LOCK:
        if job in CHAT_JOBS:
            if advisories is not None:
                CHAT_JOBS[job]["advisories"] = advisories
            elif item["pack"] != "core":   # the core's own work has no pack to stop it with
                CHAT_JOBS[job]["routine_owner"] = item["pack"]
    return job


def stop_inactive_pack_work(items: list[dict]) -> None:
    """Only stop work launched by a pack, never the person's own chats."""
    enabled = {p["id"] for p in items if p["enabled"] and not p.get("error")}
    if _BOTS is not None and "bots" not in enabled:
        _BOTS.stop_scheduled()
    with _CHAT_LOCK:
        for jid, job in list(CHAT_JOBS.items()):
            if job.get("routine_owner") and job["routine_owner"] not in enabled and not job.get("done"):
                chat_stop(jid)


def _routine_watch(job_id: str | None) -> dict | None:
    if str(job_id or "").startswith("local-weekly:"):
        return {"state": "done", "session": None, "error": ""}
    if str(job_id or "").startswith("core/look-ahead:"):
        return look_ahead_watch(job_id)
    if str(job_id or "").startswith("core/loose-ends:"):
        return loose_ends_watch(job_id)
    job = CHAT_JOBS.get(job_id or "")
    if not job:
        return {"state": "failed", "error": "DayShirube が終了したため、途中で止まりました"}
    if not job["done"]:
        return None
    state, text = _chat_request_result(job)
    if state == "done" and job.get("advisories"):
        import advisory_review
        try:
            advisory_review.record(APP, GEN, text, job["advisories"])
        except (OSError, ValueError) as ex:
            state, text = "failed", str(ex)
    return {"state": {"done": "done", "interrupted": "stopped"}.get(state, "failed"), "error": text[:300] if state == "failed" else "",
            "session": job.get("session")}


_ROUTINE_AWAKE = None


def _routine_ready(cfg: dict) -> bool:
    global _ROUTINE_AWAKE
    import autoreload
    import time
    if _ROUTINE_AWAKE is None:
        import mac_awake
        _ROUTINE_AWAKE = mac_awake.Settled()
    if not _ROUTINE_AWAKE():
        return False   # a Mac that wakes for a few seconds in its sleep would cut the work off
    if autoreload.holding():
        return False
    try:
        agent = _routine_agent(cfg)
    except ValueError:
        return True   # start it, so that the reason is shown as the result
    if not _chat_has_slot(agent):
        return False
    if agent == "claude":
        import spare_queue
        quota = spare_queue.claude_quota(_json_load(CLAUDE_LIMITS, {}) or {}, time.time())
        if quota and (quota["short"] >= 0.9 or quota["left"] <= 0.03):
            return False   # leave the rest to the person, and start after the reset
    return True


def routines_obj():
    global _ROUTINES
    if _ROUTINES is None:
        import routines
        _ROUTINES = routines.Routines(ROOT, _routine_items, lambda day: is_workday(day, holidays(load_profile())),
                                      _routine_launch, _routine_watch)
    return _ROUTINES


def routines_status() -> dict:
    import extensions
    items = routines_obj().status()
    for item in items:   # a running item: the chat exists before its run ends
        last = item["last"]
        if last and last["state"] == "running":
            job = CHAT_JOBS.get(_json_load(GEN / "routines.json", {}).get(item["key"], {}).get("job") or "")
            last["session"] = (job or {}).get("session")
    background = [{k: x[k] for k in ("id", "name", "description", "own_enabled")} for x in extensions.list_extensions(ROOT)
                  if x.get("background") and not x.get("error") and not x.get("pending") and not x.get("parent_off")]
    return {"items": items, "background": background, "local_off": local_off("routines")}


def routines_action(req: dict) -> dict:
    action, key = req.get("action"), str(req.get("key") or "")
    if action == "save" and isinstance(req.get("change"), dict):
        routines_obj().save(key, req["change"])
    elif action == "run":
        routines_obj().run(key)
    else:
        raise ValueError("操作が不明です")
    return routines_status()


def _advisory_scan() -> None:
    """Keep the daily scan fresh without a screen open. deps_status() asks the net only when the last one is a day old."""
    import time
    import advisory_review
    global _ADVISORY_SCAN
    item = next(iter(advisory_review.items(APP, GEN)), None)
    if item and time.time() - _ADVISORY_SCAN > 3600 and routines_obj().config(item)["on"]:
        _ADVISORY_SCAN = time.time()
        deps_status()


def routines_loop() -> None:
    """Runs inside serve. One server per workspace starts the work."""
    import time
    from file_lock import exclusive
    with exclusive(GEN / "routines.lock"):
        last = ""
        while True:
            time.sleep(60)   # first: the app has just started
            try:
                if not local_off("routines"):
                    _advisory_scan()
                    routines_obj().tick(ready=_routine_ready)
                last = ""
            except Exception as ex:
                if str(ex) != last:
                    sys.stderr.write(f"routines: {type(ex).__name__}: {ex}\n")
                last = str(ex)


def routines_cli(args: list[str]) -> int:
    """routines [on|off|set <key> [--every …] [--week mon,fri] [--day N] [--at HH:MM] [--agent …] [--model …] [--effort …]]"""
    import argparse
    import routines
    ap = argparse.ArgumentParser(prog="tasks.py routines")
    ap.add_argument("action", nargs="?", choices=("list", "on", "off", "set"), default="list")
    ap.add_argument("key", nargs="?")
    ap.add_argument("--every", choices=routines.EVERY)
    ap.add_argument("--week")
    ap.add_argument("--day", type=int)
    for name in ("at", "agent", "model", "effort"):
        ap.add_argument(f"--{name}")
    opts = ap.parse_args(args)
    if opts.action != "list":
        if not opts.key:
            ap.error("仕事の名前（パック/仕事）を指定してください")
        change = {k: v for k in ("every", "day", "at", "agent", "model", "effort") if (v := getattr(opts, k)) is not None}
        if opts.week:
            change["week"] = opts.week.split(",")
        if opts.action != "set":
            change["on"] = opts.action == "on"
        try:
            routines_obj().save(opts.key, change)
        except ValueError as ex:
            print(f"✗ {ex}")
            return 1
    for x in routines_obj().status():
        when = {"daily": "毎日", "workdays": "営業日", "week": "毎週 " + ",".join(x["week"]), "month": f"毎月{x['day']}日"}[x["every"]]
        state = "依頼文が変わったため停止中" if x["changed"] else "オン" if x["on"] else "オフ"
        ai = "・".join(filter(None, (x["agent"], x["model"], x["effort"]))) or "AI は自動"
        print(f"{x['key']}  {x['pack_name']}: {x['title']}  [{state}] {when} {x['at']} 以降  {ai}"
              + ("  今は対象なし" if x["idle"] else "") + (f"  次: {x['next']}" if x["next"] else "") + (f"  前回: {x['last']['state']} {x['last']['at']} {x['last']['error']}" if x["last"] else ""))
    return 0
