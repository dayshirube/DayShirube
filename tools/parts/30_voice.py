# ---------- 音声入力の前置きに使う言葉（tools/voice.py。18_serve.py の /api/voice/transcribe から） ----------
def voice_words() -> list[str]:
    """人の名前・大枠の名前・進行中のタスクの短い名前。Whisper が専門用語や人名を聞き分けやすくなる"""
    words: list[str] = []
    try:
        for p in load_people():
            words.append(person_key(p.get("name") or ""))
            words += [str(a) for a in (p.get("aliases") or [])][:2]
        projects = [p for p in load_projects() if p.get("status") != "done"]
        words += [str(p.get("short") or p.get("name") or "") for p in projects]
        for p in projects:
            for t in p["tasks"]:
                title = str(t.get("title") or "")
                if t.get("status") not in ("done", "dropped") and 0 < len(title) <= 24:
                    words.append(title)
    except Exception:   # データが読めなくても文字起こしは続ける
        pass
    return [w for w in words if w]
