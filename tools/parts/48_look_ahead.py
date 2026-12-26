# tasks.py part: research that is done before anybody asks (rules: tools/look_ahead.py. docs/spare.md).
from __future__ import annotations


def _look_ahead_rows() -> list[dict]:
    """Tasks the AI may choose from now."""
    import time
    import look_ahead
    allowed = set(_spare_folders())
    folders: dict = {}
    for f in work_folders():
        path = str(Path(f["path"]).expanduser().resolve())
        if f.get("project") and path in allowed:
            folders.setdefault(f["project"], path)
    looked = spare_obj().looked(time.time() - look_ahead.AGAIN_DAYS * 86400)
    return look_ahead.candidates(iter_tasks(load_projects()), folders, looked, _spare_deadlines())


def _look_ahead_names() -> list[str]:
    """Names that must not end up in a web search."""
    doc = load_people_doc()
    me = doc.get("me") or {}
    people = [me, *(doc.get("people") or []), *(o for o in (doc.get("orgs") or {}).values() if isinstance(o, dict))]
    names = [n for p in people if isinstance(p, dict)
             for n in (p.get("name"), p.get("label"), p.get("org"), *(p.get("aliases") or []), *(p.get("affiliations") or [])) if isinstance(n, str)]
    names += [str(k) for k in doc.get("orgs") or {}]
    short = {re.sub(r"(?:さん|様|くん|ちゃん)$", "", person_key(n)) for n in names}
    projects = {str(v) for p in load_projects() for v in (p.get("name"),) if v}
    return sorted({n for n in short if len(n) >= 2} | {n for n in projects if len(n) >= 3})


def look_ahead_routine() -> dict:
    """The core's item in Settings > Automatic. Nothing starts while results wait for the person."""
    import look_ahead

    def needed() -> bool:
        return spare_obj().ahead_waiting() < look_ahead.MAX_WAITING and bool(_look_ahead_rows())
    return {**look_ahead.ITEM, "needed": needed}


def look_ahead_pick(text: str, tasks: list[dict], agent: str) -> tuple[list[dict], list[str]]:
    import look_ahead
    jobs, judged, _ = look_ahead.parse(text, tasks, _look_ahead_names(), web=agent == "claude")
    return jobs, judged


def look_ahead_start(cfg: dict, agent: str, message: str) -> str:
    """Returns the job for look_ahead_watch(). The queue takes it up within a minute (spare_loop)."""
    import look_ahead
    if agent not in ("claude", "codex"):
        raise ValueError("この仕事は、Claude Code か Codex の最初のアカウントで動かします。設定 → 自動 で選び直してください")
    if local_off("spare") or spare_obj().paused():
        raise ValueError("「空いたらやる」が止まっています。再開すると始められます")
    rows = _look_ahead_rows()
    if not rows:
        raise ValueError("今は対象がありません")
    batch = spare_obj().look_ahead(message + look_ahead.message(rows, web=agent == "claude"), rows, agent=agent, model=cfg["model"], effort=cfg["effort"])
    return f"{look_ahead.KEY}:{batch}"


def look_ahead_watch(job: str) -> dict | None:
    return spare_obj().ahead_state(int(job.rpartition(":")[2]))
