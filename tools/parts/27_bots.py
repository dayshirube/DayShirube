# tasks.py の一部: AI の bot（tools/bots.py を呼ぶだけ。docs/bots.md）。
#
# 単独では動かない。tasks.py が番号の順に、tasks.py と同じ名前空間に読み込む。
# serve が裏で30秒ごとに bots_tick() を呼ぶ。bot ごとの enabled: true のものだけが、決めた時刻に動く。
from __future__ import annotations

_BOTS = None


def builtin_active(pid: str) -> bool:
    import packs
    return packs.active(ROOT, pid)


def require_bots() -> None:
    if not builtin_active("bots"):
        raise ValueError("AI bot は停止中です")


def bots_obj():
    """ワークスペースの bot（1つを使い回す。動いている bot を覚えておくため）"""
    global _BOTS
    if _BOTS is None:
        import bots
        hol = holidays(load_profile())
        _BOTS = bots.Bots(ROOT, claude=_claude_bin(), is_workday=lambda d: is_workday(d, hol), on_done=_bot_done,
                           on_ask=_bot_ask, task_mark=_bot_task_mark)
    return _BOTS


_TASK_MARKS: dict = {"at": 0.0, "marks": {}}


def _bot_task_mark(tid: str) -> str | None:
    """控えを解く目印: タスクの状態・期限・次の一手・作業ログの数（変わったら、見送った件をまた出してよい）。10秒だけ使い回す"""
    import time
    if time.time() - _TASK_MARKS["at"] > 10:
        marks = {}
        for p in load_projects():
            for t in p.get("tasks") or []:
                marks[t.get("id")] = "|".join(str(x) for x in (t.get("status"), t.get("due"), t.get("next_action"), len(t.get("log") or [])))
        _TASK_MARKS.update(at=time.time(), marks=marks)
    return _TASK_MARKS["marks"].get(tid)


def _bot_ask(bot: dict, card: dict) -> None:
    """話している最中に許可待ちになったら OS の通知（チャットの chat_approve_notify と同じ。preferences.notify_os のときだけ）"""
    if not builtin_active("bots") or not _notify_on(load_profile().get("preferences") or {}):
        return
    mod = _notifier()[1]
    if mod:
        import server_text
        what = " ".join(filter(None, (card.get("name"), card.get("text"))))
        mod.show(server_text.say(load_ui()["language"], "許可待ち"), f"{bot['icon']} {bot['name']}" + (f": {what}" if what else ""),
                 url=f"http://localhost:8765/#/bots?{bot['id']}", tag=f"bot-approve-{bot['id']}")


def _bot_done(bot: dict, run: dict) -> None:
    """1回終わったら: 案があれば OS の通知、Slack がつながっていれば結果を送る"""
    import server_text
    say = functools.partial(server_text.say, load_ui()["language"], name=f"{bot['icon']} {bot['name']}")
    n = sum(1 for p in run.get("proposals") or [] if p.get("state") == "pending")
    title = say("{name}: 案が {n} 件", n=n) if n else say("{name} が失敗しました") if run.get("state") == "error" else say("{name} の結果")
    body = run.get("error") or re.sub(r"[#*`>]", "", run.get("summary") or "")[:120]
    pref = load_profile().get("preferences") or {}
    if _notify_on(pref) and (n or run.get("state") == "error"):
        mod = _notifier()[1]
        if mod:
            mod.show(title, body, url=f"http://localhost:8765/#/bots?{bot['id']}", tag=f"bot-{run['id']}")
    if bot.get("slack") and not run.get("delegated") and not run.get("origin_session"):
        import slack_link
        slack_link.post_run(ROOT, run)


def bots_status(bot: str | None = None) -> dict:
    if not builtin_active("bots"):
        return {"bots": [], "brief": [], "inbox": [], "cli": False, "unseen": 0}
    import slack_link
    b = bots_obj()
    if bot:   # 会話を開いている bot の結果は既読にする（サイドバーと一覧の数から消える）
        b.mark_seen(bot)
    out = {**b.status(), "slack": slack_link.status(ROOT)}
    if bot:
        import bots
        out["chat_agents"] = chat_agents(bots.CHAT_AGENTS)
        thread = b.thread(bot)
        requests = ChatRequests(GEN).for_bot(bot)
        by_run = {r["id"]: r["proposals"] for r in thread if r.get("kind") == "run" and r.get("proposals")}
        for r in requests:
            # 先に SQLite に保存するので、保存直後にサーバーが止まっても承認済みとして表示する。
            proposals = by_run.get(r["proposal_run"] or r["run"], [])
            index = r["proposal_index"] if r["proposal_run"] else r["proposal"]
            if 0 <= index < len(proposals):
                proposals[index]["state"] = "approved"
            thread.append({"kind": "request", **r})
        out["thread"] = sorted(thread, key=lambda x: x.get("at") or "")
    return out


def bots_action(req: dict) -> dict:
    require_bots()
    b = bots_obj()
    act = req.get("action")
    if act == "run":
        r = b.start(str(req.get("bot")), trigger="手動")
        if r.get("state") == "skipped":   # まとめ役で会議が開けなかった: 理由を画面に返す
            return {**bots_status(req.get("view")), "note": r["summary"]}
    elif act == "stop":
        b.stop(str(req.get("bot")))
    elif act == "enable":
        b.set_enabled(str(req.get("bot")), bool(req.get("on")))
    elif act == "chat-agent":
        b.set_chat_agent(str(req.get("bot")), str(req.get("agent")))
    elif act == "chat-option":
        b.set_chat_option(str(req.get("bot")), str(req.get("agent")), str(req.get("name")), req.get("value"))
    elif act == "ask-chat":
        bot_chat_request(str(req.get("run")), int(req.get("index")), str(req.get("agent") or ""))
    elif act == "delegate":
        delegate_requests(req, origin_bot=str(req.get("bot") or ""))
    elif act == "retry-request":
        ChatRequests(GEN).retry(str(req.get("request")), bot=req.get("view"))
    elif act == "decide":
        b.decide(str(req.get("run")), int(req.get("index")), bool(req.get("approve")), never=bool(req.get("never")))
        refresh_outputs()
    elif act == "tune":   # 反応のない bot: off（定時を止める）/ keep（このまま）/ role（役割をチャットで直す）
        b.tune(str(req.get("bot")), str(req.get("how")))
    elif act == "approve-always":   # 承認して、同じ種類のコマンドを次から聞かずに実行する
        b.approve_always(str(req.get("run")), int(req.get("index")))
        refresh_outputs()
    elif act == "forget-approve":
        b.forget_approve(str(req.get("bot")), str(req.get("command")))
    elif act == "approve":   # 話している最中の承認カード（チャットと同じ chat_approve.py の窓口）
        b.answer_ask(str(req.get("bot")), str(req.get("id")), bool(req.get("allow")))
    elif act == "approval-command":
        return b.ask_command(str(req.get("bot")), str(req.get("id")))
    elif act == "dismiss":
        b.dismiss_run(str(req.get("run")))
    elif act == "say":   # bot と話す（チャットの「安全」モードと同じ権限）
        text = str(req.get("text") or "")
        imgs = _chat_images(req.get("images"))   # 画像（チャットと同じ検査）。控えは data/chat_logs/images/ に
        b.say(str(req.get("bot")), text, tools=CHAT_MODES["safe"], images=imgs,
              img_paths=_chat_user_images(imgs) if imgs else None, add_dirs=_chat_mentioned_dirs(text, ROOT),
              system="\n\n".join(filter(None, (_chat_system(load_ui()["language"]), _claude_approval_hint("safe", True), worklog_guidance()))))
    elif act == "reset":
        b.chat_reset(str(req.get("bot")))
    else:
        raise ValueError("AI bot の操作が不明です")
    return bots_status(req.get("view"))


def slack_api(req: dict | None = None) -> dict:
    """設定の「連携」の Slack: 状態（req なし）・つなぐ・外す・試しに送る"""
    require_bots()
    import slack_link
    act = (req or {}).get("action")
    if act == "save":
        slack_link.save(ROOT, req.get("app_token"), req.get("bot_token"), req.get("user"))
    elif act == "forget":
        slack_link.forget(ROOT)
    elif act == "test":
        if not slack_link.post(ROOT, "DayShirube からの試しのメッセージです。bot の結果はここに届きます。"):
            raise ValueError("Slack をまだつないでいません")
    elif act:
        raise ValueError("action は save / forget / test")
    return slack_link.status(ROOT)


def bots_loop() -> None:
    """serve の裏で動かす。止まらないように、失敗は stderr に出して続ける"""
    import time
    while True:
        try:
            bots_obj().tick()
        except Exception as ex:
            sys.stderr.write(f"bot 失敗: {ex}\n")
        time.sleep(30)


def bots_cli(args: list[str]) -> int:
    if not builtin_active("bots"):
        if args and args[0] == "brief":
            import spare_queue
            print("\n".join(filter(None, (spare_queue.text_brief(spare_obj().results()), loose_ends_brief()))) or "なし")
            return 0
        print("AI bot は停止中です")
        return 1
    import bots
    b = bots_obj()
    if not args:
        print(bots.text_status(b.status()))
    elif args[0] == "run" and len(args) > 1:
        print(f"{args[1]} を動かしています（数分かかることがあります）…", flush=True)
        print(bots.text_run(b.start(args[1], trigger="手動（コマンド）", wait=True)))
    elif args[0] == "inbox":
        runs = [r for r in reversed(b.inbox()) if not r.get("closed") and any(p.get("state") == "pending" for p in r.get("proposals") or [])]
        print("\n\n".join(bots.text_run(r) for r in runs) or "まだ決めていない案はありません")
    elif args[0] == "brief":
        import spare_queue
        rows = "\n".join(filter(None, (spare_queue.text_brief(spare_obj().results()), loose_ends_brief())))
        items = b.brief()
        print(bots.text_brief(items) if items or not rows else "bot から:")
        if rows:
            print(rows)
    elif args[0] == "decide" and len(args) > 3 and args[3] in ("yes", "no", "never"):
        run = next((r for r in b.inbox() if r["id"] == args[1]), None)
        props = (run or {}).get("proposals") or []
        if args[3] == "yes" and 0 <= int(args[2]) < len(props) and props[int(args[2])].get("ask"):
            bot_chat_request(args[1], int(args[2]), "")   # チャットで頼む案: 画面の［チャットで頼む］と同じく新しいチャットへ
        else:
            b.decide(args[1], int(args[2]), args[3] == "yes", never=args[3] == "never")
        refresh_outputs()
        print({"yes": "承認しました", "no": "見送りました（7日は出しません）", "never": "見送りました（状況が変わるまで出しません）"}[args[3]])
    elif args[0] == "tune" and len(args) > 2:
        b.tune(args[1], args[2])
        print({"off": "定時を止めました", "keep": "このまま続けます（30日は聞きません）", "role": "役割の見直しを記録しました"}.get(args[2], "済み"))
    else:
        print("使い方: tasks.py bots [run <id>|inbox|brief|decide <run> <番号> yes|no|never|tune <id> off|keep]")
        return 1
    return 0


# ---------- Slack の DM で話しかける（tools/slack_link.py） ----------
SLACK_SESSIONS = GEN / "slack_sessions.json"   # DM ごとの会話の続き（Claude のセッション ID）。生成物
SLACK_SYSTEM = ("あなたは DayShirube（AI 秘書と回す業務コックピット）の bot として、本人と Slack の DM で話している。"
                "返事は Slack に表示されるので、短く、結論から。表や Mermaid は使わない。太字は *文字* で書く。"
                "対話型の質問ツールは使えないので、確認が必要なら文章で質問して終える。")


def _slack_message(text: str, reply, key: str) -> None:
    """本人の DM: 「新しく」で会話を始め直す・「bot」で一覧・「bot <id>」で今すぐ動かす。ほかは AI に渡して返事をする"""
    if not builtin_active("bots"):
        return
    import json, subprocess
    t = re.sub(r"<@[A-Z0-9]+>", "", text).strip()
    sessions = _json_load(SLACK_SESSIONS, {}) or {}
    if t in ("新しく", "new", "リセット"):
        sessions.pop(key, None)
        _json_save(SLACK_SESSIONS, sessions)
        return reply("新しい会話にしました。")
    m = re.fullmatch(r"(?:bot|ボット)(?:\s+(\S+))?", t, re.I)
    if m:
        import bots
        if not m.group(1):
            return reply(bots.text_status(bots_obj().status()) + "\n（`bot <id>` で今すぐ動かせます）")
        r = bots_obj().start(m.group(1), trigger="Slack から")
        return reply(f"{r['icon']} {r['name']} を動かし始めました。終わったらここに結果を送ります。")
    exe = _claude_bin()
    if not exe:
        return reply("この PC で Claude Code が見つかりません。")
    try:
        _claude_payg_guard()
    except ValueError as ex:
        return reply(f":warning: {ex}")
    argv = [exe, "-p", t, "--output-format", "json", "--append-system-prompt",
            "\n\n".join(filter(None, (SLACK_SYSTEM, worklog_guidance()))), "--disallowedTools", "AskUserQuestion", *CHAT_MODES["safe"]]
    if sessions.get(key):
        argv += ["--resume", sessions[key]]
    env = dict(os.environ, BRIDGE_HOME=str(ROOT))
    env["PATH"] = str(Path(exe).parent) + os.pathsep + env.get("PATH", "/usr/bin:/bin")
    import output_guard
    output_guard.claude_bot(argv, env, ROOT)
    p = subprocess.run(argv, cwd=ROOT, capture_output=True, text=True, timeout=900, env=env, stdin=subprocess.DEVNULL)
    try:
        j = json.loads(p.stdout)
    except ValueError:
        return reply(":warning: " + ((p.stderr or p.stdout or "返事が読めません").strip()[-300:]))
    if j.get("session_id"):
        sessions[key] = j["session_id"]
        _json_save(SLACK_SESSIONS, sessions)
    import slack_link
    reply(slack_link._mrkdwn(str(j.get("result") or "（返事が空でした）")))


def slack_listen() -> None:
    import slack_link
    try:
        slack_link.listen(ROOT, _slack_message)
    except Exception as ex:
        sys.stderr.write(f"Slack 失敗: {ex}\n")
