"""PC-only task recipes use the core's holiday and follow-up rules."""
from __future__ import annotations


def work_ahead_snapshot(now):
    from work_files import Documents
    import account
    import decision_ledger
    profile = load_profile()
    off = holidays(profile)
    day = now.date()
    return dict(projects=load_projects(), language=load_ui()["language"], workday=is_workday(day, off),
                multiple_comparisons=lambda: not net_quiet() and account.work_jobs(ROOT),
                search_ready=lambda agent: not local_off("routines") and not net_quiet() and _chat_has_slot(agent),
                decisions=lambda project: decision_ledger.active(decision_ledger.load(DATA), project),
                documents=Documents(DATA / "docs", doc_editable, doc_save_text, docs_invalidate, load_folders),
                nudge=lambda t: waiting_info(t, day, off, profile)["nudge"])


def work_ahead_editor(req):
    import work_ahead
    now = dt.datetime.now()
    return work_ahead.editor(GEN / "work-ahead.json", req, work_ahead_snapshot(now), now,
                             local_off("routines") or net_quiet())
