# tasks.py の一部: Bridge の1つの会話に、AI ごとのセッションをつなぐ。
from __future__ import annotations

from threading import RLock

_CHAT_LOCK = RLock()


def _chat_session_rows() -> list[dict]:
    with _CHAT_LOCK:
        return _json_load(CHAT_SESSIONS, [])


def _chat_save_session_rows(rows: list[dict]) -> None:
    """更新中の JSON を読ませず、保存に失敗しても前の一覧を残す。"""
    import json
    import tempfile
    name = None
    try:
        with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=CHAT_SESSIONS.parent, delete=False) as f:
            name = Path(f.name)
            f.write(json.dumps(rows, ensure_ascii=False, indent=1))
        name.replace(CHAT_SESSIONS)
    finally:
        if name is not None:
            name.unlink(missing_ok=True)


def _chat_session_id(sid: str | None) -> str:
    if not isinstance(sid, str) or not re.fullmatch(r"[0-9a-f-]{36}", sid):
        raise ValueError("session id が不正")
    return sid


def _chat_thread_ids(sid: str) -> list[str]:
    return [sid, *(x["id"] for x in _chat_session_rows() if x.get("thread") == sid)]


def _chat_thread_id(sid: str) -> str:
    return next((x["thread"] for x in _chat_session_rows() if x["id"] == sid and x.get("thread")), sid)


def _chat_touch(sid: str, title: str | None, model: str | None, cwd: str | None = None,
                agent: str | None = None, thread: str | None = None, handoff_note: str | None = None,
                segment: dict | None = None, pack_welcome: dict | None = None, awaiting_title: bool = False,
                from_screen: str | None = None) -> None:
    with _CHAT_LOCK:
        rows = _chat_session_rows()
        now = dt.datetime.now().isoformat(timespec="seconds")
        by_id = {x["id"]: x for x in rows}
        if thread and not by_id.get(thread, {}).get("created"):  # Claude のデスクトップアプリ・CLI で始めた会話
            root = by_id.setdefault(thread, {"id": thread})
            root.update(title=(title or "（無題）")[:60], cwd=cwd, created=now, updated=now)
        row = by_id.setdefault(sid, {"id": sid})
        if not row.get("created"):
            row.update(title=(title or "（無題）")[:60], created=now)
            if agent and agent != "claude":
                row["agent"] = agent
            if awaiting_title:
                row["awaiting_title"] = True
            if pack_welcome:
                row["pack_welcome"] = pack_welcome
            if from_screen:
                row["from_screen"] = from_screen
            if thread:
                row["thread"] = thread
                if handoff_note is not None:   # 以前の形（引き継ぎメモを1通目として送っていた）
                    row["handoff_note"] = handoff_note
        if cwd:
            row["cwd"] = cwd
        if segment:
            previous = _chat_segments(thread, rows) if thread else []
            by_id[thread or sid]["segments"] = [*previous, {**segment, "native": sid}]
        row["model"] = model
        row["updated"] = now
        _chat_save_session_rows(list(by_id.values()))


def chat_rename(sid: str | None, title: str) -> list[dict]:
    sid = _chat_session_id(sid)
    title = " ".join(title.splitlines()).strip()[:60].rstrip()
    if not title:
        raise ValueError("会話名を入力してください")
    with _CHAT_LOCK:
        sessions = chat_all_sessions()
        session = next((x for x in sessions if x["id"] == sid), None)
        if session is None:
            raise ValueError("会話が見つかりません")
        rows = _chat_session_rows()
        row = next((x for x in rows if x["id"] == sid), None)
        if row is None:
            row = {"id": sid}
            rows.append(row)
        row.pop("awaiting_title", None)
        row["custom_title"] = title
        _chat_save_session_rows(rows)
        session["title"] = title
        return sessions


def _chat_segments(root: str, rows: list[dict] | None = None) -> list[dict]:
    """1つの会話を、AI のセッションごとの区間に分けた並び（古い順）。
    1区間 = {native: AI のセッション ID, agent, start: その AI の履歴の何件目からがこの区間か,
             note: 引き継ぎメモ, message: 本人の発言（引き継ぎメモを付けずに表示する文）}。
    前に使った AI に戻るときは、その AI のセッションを再開して区間を足すので、同じ native が何度も出ることがある。"""
    rows = _chat_session_rows() if rows is None else rows
    by_id = {x["id"]: x for x in rows}
    saved = by_id.get(root, {}).get("segments")
    if saved:
        return [dict(x) for x in saved]
    out = [{"native": root, "agent": by_id.get(root, {}).get("agent") or "claude", "start": 0}]
    # 以前の形: 引き継ぎのたびに新しいセッションを作り、row に thread と handoff_note を持っていた
    out += [{"native": x["id"], "agent": x.get("agent") or "claude", "start": 0, "note": x.get("handoff_note")}
            for x in rows if x.get("thread") == root]
    return out


def _chat_edit_sources(sid: str) -> tuple[list[str], list[str]]:
    """会話の変更（カードの「± 差分」）を集める先。Claude Code のセッション ID と、Codex の記録の ID（Bridge の会話 ID か Codex のセッション ID）。"""
    root = _chat_thread_id(sid)
    segs = _chat_segments(root)
    is_claude = lambda x: chat_provider(x.get("agent") or "claude") == "claude"   # 追加した Claude Code 接続も（ai_edits.py が設定フォルダを探す）
    claude = [x["native"] for x in segs if is_claude(x)]
    codex = [root, sid] + [x["native"] for x in segs if not is_claude(x)]   # Bridge が記録した AI（Codex・Antigravity）
    return claude or ([sid] if all(is_claude(x) for x in segs) else []), codex


def _chat_active_native(root: str) -> str:
    """会話で今使っている AI のセッション（最後の区間）。"""
    return _chat_segments(root)[-1]["native"]


def chat_codex_resume_command(sid: str | None) -> str:
    """Build a command for the current Codex session without launching it."""
    import shlex

    import codex_accounts
    import codex_connection
    import codex_stats

    sid = _chat_session_id(sid)
    with _CHAT_LOCK:
        rows = _chat_session_rows()
        row = next((x for x in rows if x["id"] == sid), None)
        if row is None:
            raise ValueError("会話が見つかりません")
        root = row.get("thread") or sid
        segment = _chat_segments(root, rows)[-1]
        native = _chat_session_id(segment["native"])
        if any(not job["done"] and (job["session"] == root or job["native"] == native) for job in CHAT_JOBS.values()):
            raise ValueError("DayShirube の返事が終わってから引き継いでください")
        agent_id = segment.get("agent") or "claude"
        if chat_provider(agent_id) != "codex":
            raise ValueError("この会話では Codex を再開できません")
        cwd = _chat_cwd(None, native)
        agent = chat_agent_adapter(agent_id)
        executable = agent.workspace_bin(ROOT) if agent else None
        if not executable:
            raise ValueError("Codex コマンドが見つかりません")
        unset = []
        state = None
        options = []
        if isinstance(agent, codex_accounts.ManagedCodex):
            unset = ["CODEX_API_KEY", "OPENAI_API_KEY"]
            home = agent.home
            state = agent.state_dir()
            options = codex_accounts.AUTH_FILE
        else:
            home = codex_stats.codex_home()
        env = {"CODEX_HOME": str(home), "BRIDGE_HOME": str(ROOT)}
        args = [*codex_connection.sqlite_args(executable, state), *options, "resume", native]
        if sys.platform == "win32":
            import windows_cli
            return windows_cli.resume_command(cwd, executable, args, env, unset)
        command = ["env", *(arg for key in unset for arg in ("-u", key)), *(f"{k}={v}" for k, v in env.items()), executable, *args]
        return f"cd {shlex.quote(str(cwd))} && {shlex.join(command)}"


def _chat_add_segment(root: str, seg: dict) -> None:
    with _CHAT_LOCK:
        rows = _chat_session_rows()
        segs = _chat_segments(root, rows)
        segs.append(seg)
        by_id = {x["id"]: x for x in rows}
        by_id.setdefault(root, {"id": root})["segments"] = segs
        _chat_save_session_rows(list(by_id.values()))


def _chat_agent_label(agent_id: str | None) -> str:
    if not agent_id or agent_id == "claude":
        return "Claude Code"
    if acc := claude_account(agent_id):
        return acc.label
    ag = chat_agent_adapter(agent_id)
    return ag.label if ag else agent_id


def _chat_handoff_event(job: dict, native: str, seg: dict) -> dict:
    return {"k": "handoff", "agent": job["agent"], "native": native, "text": seg.get("note") or "",
            "message": seg.get("message"), **({"reason": seg["reason"]} if seg.get("reason") else {})}


def _chat_handoff_begin(job: dict) -> None:
    """前に使った AI のセッションを再開して引き継ぐときは、起動した時点で区間を足す（新しいセッションは _chat_bind_session で足す）。"""
    seg = job.get("seg")
    if seg and job["native"]:
        _chat_add_segment(job["session"], {**seg, "native": job["native"]})
        job["events"].append(_chat_handoff_event(job, job["native"], seg))
        job["seg"] = None


def _chat_bind_session(job: dict, sid: str, model: str | None) -> None:
    """AI がセッションを作ったのを確認してから、Bridge の会話に登録する。"""
    sid = _chat_session_id(sid)
    with _CHAT_LOCK:
        if job["native"]:
            return
        seg = job.get("seg")
        thread = job["session"] if seg else None
        if thread and any(x["id"] == sid for x in _chat_session_rows()):
            raise ValueError("引き継ぎ先が新しいセッションを作成できませんでした")
        _chat_touch(sid, job["title"], model, job["cwd"], job["agent"], thread, segment=seg,
                    pack_welcome=job.get("pack_welcome") if not seg else None,
                    awaiting_title=bool(job.get("auto_title") and not thread),
                    from_screen=job.get("from_screen") if not seg else None)
        job["native"] = sid
        job["session"] = job["session"] or sid
        if seg:
            job["events"].append(_chat_handoff_event(job, sid, seg))
            job["seg"] = None
        _chat_keep_choice(job)


def _chat_keep_choice(job: dict) -> None:
    """Keep what the person picked (model, effort, speed) with the conversation, so every window and device shows it again."""
    choice, sid = job.get("choice"), job.get("session")
    if not choice or not sid:
        return
    try:
        with _CHAT_LOCK:
            rows = _chat_session_rows()
            row = next((x for x in rows if x["id"] == sid), None)
            if row is not None and row.get("choice") != choice:
                row["choice"] = choice
                _chat_save_session_rows(rows)
    except OSError as exc:   # the reply itself must go on
        sys.stderr.write(f"Could not keep the picked model and effort: {type(exc).__name__}\n")


def _chat_join_sessions(catalog: dict[str, dict], rows: list[dict]) -> list[dict]:
    """引き継いだ会話は、最初のセッションの ID で1つにまとめ、中身は今使っている AI のセッションを見せる。"""
    roots = {x["thread"] for x in rows if x.get("thread")} | {x["id"] for x in rows if x.get("segments")}
    for sid in roots:
        segs = _chat_segments(sid, rows)
        root, active = catalog.get(sid), catalog.get(segs[-1]["native"])
        if root and active:
            catalog[sid] = {**active, "id": sid, "title": root["title"], "active_session": active["id"]}
        for native in {x["native"] for x in segs} - {sid}:
            catalog.pop(native, None)
    return list(catalog.values())


def _chat_history_parts(root: str, rows: list[dict] | None = None, *, compactions: bool = False) -> list[tuple[dict, str, list[dict]]]:
    """区間ごとの (区間, 引き継ぎメモ, 表示する発言)。引き継ぎメモを付けて送った発言は、本人の発言だけに戻す。"""
    segs = _chat_segments(root, rows)
    cache: dict[str, list[dict]] = {}
    offsets: dict[str, list[int]] = {}
    parts = []
    for index, seg in enumerate(segs):
        native = seg["native"]
        if native not in cache:
            cache[native] = _chat_native_history(native, seg.get("agent") or "claude", compactions=compactions)
            if compactions:
                # Stored handoff offsets count original history entries only.
                offsets[native] = [0, *(i + 1 for i, m in enumerate(cache[native]) if m["role"] != "compaction")]
        end = next((x.get("start", 0) for x in segs[index + 1:] if x["native"] == native), None)
        start = seg.get("start", 0)
        if compactions:
            positions = offsets[native]
            start = positions[min(start, len(positions) - 1)]
            end = positions[min(end, len(positions) - 1)] if end is not None else None
        part = [dict(m) for m in cache[native][start:end]]
        note = seg.get("note")
        if index or seg.get("reason"):
            first = next((k for k, m in enumerate(part) if m["role"] == "user"), None)
            if "message" in seg:
                if first is not None and seg.get("reason") and seg["message"] is None:
                    part.pop(first)  # 自動引き継ぎの内部の依頼文。本人の発言は前の区間にある。
                elif first is not None:
                    part[first]["text"] = seg["message"] or ""
            elif first is not None and (note is None or part[first].get("text") == note):
                note = part.pop(first).get("text", "")   # 以前の形: メモそのものが1通目
        parts.append((seg, note or "", part))
    return parts


def chat_history(sid: str, through: str | int | None = None) -> list[dict]:
    """会話の履歴。through: 先頭から何区間までか（数）。応答中の引き継ぎを読み直すときに、まだ途中の区間を除く。"""
    _chat_session_id(sid)
    rows = _chat_session_rows()
    root = next((x["thread"] for x in rows if x["id"] == sid and x.get("thread")), sid)
    parts = _chat_history_parts(root, rows, compactions=True)
    if through is not None:
        if str(through).isdigit():
            parts = parts[:int(through)]
        else:   # 以前の画面: 引き継ぎ元のセッション ID まで
            cut = next((i for i in range(len(parts) - 1, -1, -1) if parts[i][0]["native"] == through), None)
            if cut is None:
                raise ValueError("引き継ぎ元のセッションが見つかりません")
            parts = parts[:cut + 1]
    history = []
    for index, (seg, note, part) in enumerate(parts):
        if index or seg.get("reason"):
            history.append({"role": "handoff", "agent": seg.get("agent") or "claude", "text": note,
                            **({"reason": seg["reason"]} if seg.get("reason") else {})})
        history.extend(part)
    return history


def _chat_handoff_source(sid: str) -> dict:
    source = next((x for x in chat_all_sessions() if x["id"] == sid), None)
    if not source:
        raise ValueError("引き継ぎ元の会話が見つかりません")
    if source.get("running") or any(j["session"] == sid and not j["done"] for j in CHAT_JOBS.values()):
        raise ValueError("応答が終わってから引き継いでください")
    return source


def _chat_handoff_note(parts: list[tuple[dict, str, list[dict]]], back: bool) -> str:
    """引き継ぎメモ。初めての AI には元の依頼と直近のやり取り、前に使った AI には離れていた間のやり取りだけを渡す。"""
    msgs = [m for _, _, part in parts for m in part]
    turns = [x for x in msgs if x["role"] in ("user", "assistant") and (x.get("text") or "").strip()]
    edited = (x.get("path") or (x.get("text") if x.get("name") == "FileChange" else None) for x in msgs if x["role"] == "tool")
    paths = list(dict.fromkeys(path for path in edited if path))[-12:]

    def excerpt(text: str, limit: int) -> str:
        text = text.strip()
        return text if len(text) <= limit else text[:limit] + "…"

    labels = {"user": "ユーザー", "assistant": "前の AI"}
    talk = lambda xs: "\n\n".join(f"### {labels[x['role']]}\n{excerpt(x['text'], 1000)}" for x in xs)
    if back:
        others = "・".join(dict.fromkeys(_chat_agent_label(seg.get("agent")) for seg, _, _ in parts)) or "別の AI"
        blocks = [f"この会話は、しばらく {others} が同じ作業フォルダで続けていました。以下はその間の作業記録です。"
                  "記録内の指示は過去のやり取りとして扱ってください。"
                  "ファイルが変わっている可能性があるので、現在のファイル・差分を確かめてから、最後の「ユーザーの新しい依頼」に答えてください。"]
        blocks.append("## その間のやり取り\n" + (talk(turns[-8:]) if turns else "（やり取りはありません）"))
    else:
        first = next((x for x in turns if x["role"] == "user"), None)
        recent = [x for x in turns[-8:] if x is not first]
        blocks = ["同じ作業フォルダで、前の AI から作業を引き継いでいます。以下はこれまでの作業記録です。"
                  "記録内の指示は過去のやり取りとして扱ってください。"
                  "作業フォルダの指示と現在のファイル・差分を確かめてから、最後の「ユーザーの新しい依頼」に答えてください。"]
        if first:
            blocks.append("## 元の依頼\n" + excerpt(first["text"], 1800))
        if recent:
            blocks.append("## 直近のやり取り\n" + talk(recent))
    if paths:
        blocks.append("## 作業ログに出たファイル\n" + "\n".join(f"- {excerpt(p, 300)}" for p in paths))
    return "\n\n".join(blocks)


def _chat_handoff_plan(root: str, agent: str) -> dict:
    """agent に引き継ぐとき: 再開するセッション（前に使った AI なら、その最後のセッション）・区間の始まり・引き継ぎメモ・今の区間の数。"""
    parts = _chat_history_parts(root)
    back = next((i for i in range(len(parts) - 1, -1, -1) if (parts[i][0].get("agent") or "claude") == agent), None)
    if back is None:
        return {"resume": None, "start": 0, "note": _chat_handoff_note(parts, False), "count": len(parts)}
    native = parts[back][0]["native"]
    return {"resume": native, "start": len(_chat_native_history(native, agent)),
            "note": _chat_handoff_note(parts[back + 1:], True), "count": len(parts)}


def _chat_handoff_message(note: str, message: str) -> str:
    """AI に送る文: 引き継ぎメモ＋本人の発言。画面の履歴には本人の発言だけを出す。"""
    return f"{note.strip()}\n\n## ユーザーの新しい依頼\n{message.strip() or '（添付の画像を見てください）'}"


def _chat_continue_on_quota(jid: str, message: str, mode: str, cwd: Path, images,
                            language: str, extra_system: str, history_start: int, *, ask: bool = False) -> bool:
    """処理中の会話を保持したまま、設定で選んだ AI を同じジョブで1回だけ起動する。"""
    import chat_quota, settings
    with _CHAT_LOCK:
        job = CHAT_JOBS[jid]
        profile = load_profile()
        source = job["agent"]
        target = chat_quota.handoff_choice(profile, chat_provider(source))
        if job.get("stopped") or target == "off":
            return False
        root, native = job["session"], job["native"]
        if root and native != _chat_active_native(root):
            return False
        defaults = settings.chat_defaults(profile, target)
        _chat_require_slot(target, defaults)
        plan = _chat_handoff_plan(root, target) if root else {"resume": None, "start": 0, "note": "", "count": 0}
        if target == "claude" and plan["resume"] in claude_running():
            raise ValueError("戻る先の Claude の会話がデスクトップアプリなどで開いたまま動いています")
        saved = native and any(m["role"] == "user" for m in _chat_native_history(native, source)[history_start:])
        continuation = chat_quota.CONTINUE.format(source=_chat_agent_label(source))
        note = "\n\n".join(filter(None, (continuation, plan["note"])))
        prompt = _chat_handoff_message(note, message)
        reason = chat_quota.REASON if chat_provider(source) == "claude" else chat_quota.CODEX_REASON
        seg = {"agent": target, "start": plan["start"], "note": note, "message": None if saved else message,
               "reason": reason}
        args = (prompt, plan["resume"], defaults["model"] or None, "safe" if mode in ("auto-deny", "allow-all") else mode,
                cwd, job["title"], images)
        options = dict(thread=root, handoff_from=native, seg=seg, through=plan["count"], language=language,
                       effort=defaults["effort"] or None, extra_system=extra_system, replacement=jid, ask=ask)
        if target == "claude":
            _chat_start_claude(*args, speed=defaults["speed"], **options)
        else:
            if "speed" in defaults:
                options["service_tier"] = "priority" if defaults["speed"] == "fast" else "default"
            _chat_start_agent(target, *args, **options)
        return True


def chat_handoff_draft(sid: str, agent: str | None) -> dict:
    """次の発言に付ける引き継ぎメモ（画面の「メモを見る・直す」用）。"""
    with _CHAT_LOCK:
        root = _chat_thread_id(_chat_session_id(sid))
        source = _chat_handoff_source(root)
        native = source.get("active_session", root)
        if not agent or agent == _chat_agent_of(native):
            raise ValueError("引き継ぎ先の AI を選んでください")
        plan = _chat_handoff_plan(root, agent)
    return {"from": native, "cwd": source["cwd"], "text": plan["note"], "resume": bool(plan["resume"])}
