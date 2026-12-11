# Vocabulary for the local Whisper decoder.
_VOICE_APP_WORDS = (
    "DayShirube", "DayShirube AI", "DayShirube Cloud", "Codex", "Claude Code",
    "Antigravity", "ふりかえり", "大枠", "棚卸", "AI 管制塔",
)


def voice_words(project_id: str = "") -> list[str]:
    """Prioritize terms relevant to the conversation within Whisper's prompt budget."""
    def project_words(project: dict) -> list[str]:
        return [project.get(key) for key in ("name", "short", "id") if project.get(key)]

    words = list(_VOICE_APP_WORDS)
    projects = []
    try:
        projects = load_projects()
        current = next((p for p in projects if p.get("id") == project_id), None)
        if current:
            words = project_words(current) + words
    except Exception:
        pass

    try:
        preferred = (load_profile().get("preferences") or {}).get("voice_words")
        if isinstance(preferred, list):
            words.extend(w for w in preferred if isinstance(w, str) and w.strip())
    except Exception:
        pass

    active = [p for p in projects if p.get("status") not in ("done", "dropped")]
    active.sort(key=lambda p: p.get("id") != project_id)
    for project in active:
        words.extend(project_words(project))

    try:
        for p in load_people():
            words.append(person_key(p.get("name") or ""))
            words += [str(a) for a in (p.get("aliases") or [])][:2]
    except Exception:
        pass

    for project in active:
        for task in project["tasks"]:
            title = str(task.get("title") or "")
            if task.get("status") not in ("done", "dropped") and 0 < len(title) <= 24:
                words.append(title)
    return [w for w in words if w]
