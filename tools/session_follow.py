"""One explicit follow-up grant for a single in-flight turn. Never persist or replay grants."""
from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
import re
import time

import session_brief

PROMPTS = {
    "secretary": (
        "完了後、同じAIが依頼と結果の抜粋から次の指示を考えます。必要な場合だけ、この会話に下書き・点検・比較・手順整理のいずれかを1回依頼します。",
        "After completion, the same AI considers excerpts of the request and result. Only if useful, it asks once in this conversation for a draft, check, comparison or plan.",
    ),
    "check": (
        "直前の依頼と結果を照合し、満たした条件、抜け、まだ確認できていないことを根拠付きで短く整理してください。",
        "Check the last result against the request. Briefly list what was met, what was missed and what remains unverified, with evidence.",
    ),
    "prepare": (
        "直前の依頼と結果を踏まえ、次に進める仕事を一つ選び、そのまま使える下書きと、本人が決める点を分けて示してください。",
        "Use the last request and result to pick one next step. Prepare a usable draft and list decisions for the user separately.",
    ),
}
LIMIT = (
    "この会話の情報だけで回答し、変更や送信、承認は行わないでください。",
    "Use only this conversation. Do not make changes, send anything or approve actions.",
)


def prompt(kind, language):
    i = int(language == "en")
    if kind == "secretary":
        return PROMPTS[kind][i]
    return PROMPTS[kind][i] + (" " if i else "") + LIMIT[i]


@dataclass(frozen=True)
class Grant:
    session: str
    native: str
    cwd: str
    agent: str
    task: str | None
    kind: str
    message: str
    language: str = "ja"

    def matches(self, job):
        return (job.get("session"), job.get("native"), job.get("cwd"), job.get("agent")) == (
            self.session, self.native, self.cwd, self.agent)


def allowed(job):
    return bool(job.get("session") and job.get("native") and job.get("cwd")
                and job.get("agent") in SUPPORTED_AGENTS and not job.get("done")
                and not job.get("follow_origin") and job.get("reply_mode") != "reply"
                and not job.get("stopped") and not job.get("blocked") and not job.get("replay_since")
                and not getattr(job.get("approvals"), "pending", None))


SUPPORTED_AGENTS = {"claude", "codex"}


def stop_reason(row, sources):
    """Require affirmative evidence of completion, not just a zero process exit."""
    if row.get("outcome") != "done" or not (row.get("result") or "").strip():
        return "failed"
    if sources[0] is None:
        return "scope"
    report = session_brief.brief(sources, row)
    if report["state"] == "failed":
        return "failed"
    lines, _, _ = session_brief.extract(row["result"])
    if not lines or report["state"] == "question" or any(re.search(
            r"[？?]$|承認待ち|許可待ち|要確認|未完了|失敗|中断|進めません|できませんでした|"
            r"\b(?:blocked|failed|incomplete|awaiting approval|unable to)\b", line, re.I) for line in lines):
        return "review"
    if re.search(r"^```(?:delegate|secret|taskreview|packrelease)\b", row["result"], re.M):
        return "review"
    request = row.get("request") or ""
    if report["conflict"] or session_brief.conflict(session_brief.candidates(sources, row, request), [request]):
        return "scope"
    return None


def current(host, jid, job, grant):
    """Caller holds the chat lock. Recheck after any external wait."""
    if (job.get("follow_grant") is not grant or not grant.matches(job)
            or host.CHAT_JOBS.get(jid) is not job or not job["done"] or job.get("stopped")
            or job.get("blocked") or getattr(job.get("approvals"), "pending", None)
            or job.get("replay_since") or not host.builtin_active("ai-sessions")
            or grant.native in host.HARNESS_PENDING
            or host._chat_thread_id(grant.session) != grant.session
            or host._chat_active_native(grant.session) != grant.native
            or host._chat_agent_of(grant.native) != grant.agent
            or host._chat_cwd(None, grant.native) != Path(grant.cwd).resolve()
            or any(r.get("session") == grant.session and r is not job and not r["done"]
                   for r in host.CHAT_JOBS.values())):
        return False
    with host._session_review_db() as db:
        if not pending(db, jid, grant):
            return False
    return True


def dispatch(host, jid, job, grant):
    """Only the completion hook can consume a grant. Never retry an ambiguous launch."""
    import autonomy
    reason = "changed"
    with host._CHAT_LOCK:
        if job.get("follow_grant") is not grant or job.get("follow_dispatching"):
            return
        job["follow_dispatching"] = True
    try:
        for _ in range(300):
            if not job.get("saving"):
                break
            time.sleep(.1)
        with host._CHAT_LOCK:
            if job.get("saving") or job.get("follow_grant") is not grant or not grant.matches(job):
                return
            with host._session_review_db() as db:
                row = pending(db, jid, grant)
        if not row:
            return
        source = session_brief.sources(host.DATA, host.work_folders)
        reason = stop_reason(row, source)
        if reason:
            return
        message, plan = grant.message, None
        if grant.kind == "secretary":
            import session_instruction
            reason = "changed"
            with host._CHAT_LOCK:
                if not current(host, jid, job, grant):
                    return
                job["follow_thinking"] = True
            reason = "planning"
            plan = session_instruction.choose(grant.agent, row, grant.language)
            if plan is None:
                reason = "enough"
                return
            rules = session_brief.candidates(source, row, plan.message)
            if session_brief.conflict(rules, [plan.message], proposed=True):
                reason = "scope"
                return
            message = plan.message + (" " + LIMIT[1] if grant.language == "en" else LIMIT[0])
        reason = "billing"
        if not autonomy.subscription_cli(grant.agent):
            return
        reason = "changed"
        with host._CHAT_LOCK:
            if not current(host, jid, job, grant):
                return
            if session_brief.sources(host.DATA, host.work_folders) != source:
                reason = "scope"
                return
            job.pop("follow_grant")
            job["follow_hold"] = "start"
            # Reply-only disables tools, external integrations, skill selection and provider handoffs.
            child = host.chat_start(message, grant.session, row["model"], "reply", ask=False,
                                    active_session=grant.native, effort=row["effort"])
            host.CHAT_JOBS[child]["follow_origin"] = jid
            if plan:
                host.CHAT_JOBS[child]["follow_reason"] = plan.reason
            job.pop("follow_hold")
    except Exception:
        # Keep credentials and process output out of the overview.
        reason = "planning" if reason == "planning" else "start"
    finally:
        with host._CHAT_LOCK:
            job.pop("follow_thinking", None)
            job.pop("follow_dispatching", None)
            if job.get("follow_grant") is grant:
                job.pop("follow_grant")
                job["follow_hold"] = reason or "start"


def pending(db, jid, grant):
    row = db.execute("""SELECT reviews.*, task FROM reviews LEFT JOIN session_tasks USING(session)
                       WHERE job = ? AND place IS NOT NULL AND later = 0 AND session = ?
                       AND reviews.rowid = (SELECT MAX(rowid) FROM reviews WHERE session = ?)""",
                     (jid, grant.session, grant.session)).fetchone()
    if not row or row["task"] != grant.task or not grant.matches(dict(row)):
        return None
    return dict(row)
