# tasks.py の一部: 初回の返事で会話に名前を付ける。過去の会話は候補だけ返す。
from __future__ import annotations


def _chat_title_candidate(user: str, reply: str, agent: str) -> str:
    import codex_accounts
    adapter = chat_agent_adapter(agent)
    account = adapter if isinstance(adapter, codex_accounts.ManagedCodex) else claude_account(agent)
    import chat_suggest
    import codex_setup
    return chat_suggest.title(ROOT, user, reply, agent=agent, bridge_ai=bridge_ai_enabled(),
                              claude=_claude_bin_for_extras(), codex=codex_setup.find_bin(), **({"account": account} if account else {}))


def chat_suggest_title(sid: str) -> str:
    sid = _chat_session_id(sid)
    session = next((s for s in chat_all_sessions() if s["id"] == sid), None)
    if session is None:
        raise ValueError("会話が見つかりません")
    history = chat_history(sid)
    user = next((m.get("text") for m in history if m["role"] == "user" and m.get("text")), "")
    reply = next((m.get("text") for m in reversed(history) if m["role"] == "assistant" and m.get("text")), "")
    return _chat_title_candidate(user or session["title"], reply, session["agent"])


def _chat_claim_title(job: dict) -> tuple[str, str, str] | None:
    """完了したジョブが初回の命名を一度だけ引き受ける。呼び出し元が _CHAT_LOCK を持つ。"""
    sid = job.get("session")
    if not sid:
        return None
    rows = _chat_session_rows()
    row = next((r for r in rows if r["id"] == sid), {})
    if not row.get("awaiting_title"):
        return None
    state, reply = _chat_request_result(job, limit=3000)
    if state != "done" or not reply:
        return None
    del row["awaiting_title"]
    _chat_save_session_rows(rows)
    if row.get("custom_title"):
        return None
    job["naming"] = True
    user = job.get("user_request") if job.get("new_thread") else row.get("title")
    return (user or "", reply, job["agent"])


def _chat_finish_title(job: dict, context: tuple) -> None:
    try:
        title = _chat_title_candidate(*context)
        if title:
            with _CHAT_LOCK:
                rows = _chat_session_rows()
                row = next((r for r in rows if r["id"] == job["session"]), {})
                if row and not row.get("custom_title"):
                    row["title"] = title
                    _chat_save_session_rows(rows)
    except Exception as exc:
        sys.stderr.write(f"会話名の生成に失敗しました: {type(exc).__name__}\n")
    finally:
        with _CHAT_LOCK:
            job.pop("naming", None)
