"""Task document metadata. The pack POST handler runs under the workspace backup lock."""


def task_documents_sync(req):
    import json
    import os
    import re
    import tempfile
    from contained_paths import child

    file = child(ROOT, "data/pack-store/documents/group-task/history.json")
    history = json.loads(file.read_text(encoding="utf-8")) if file.exists() else {}
    if not isinstance(history, dict):
        raise ValueError("Invalid document history")
    if req.get("action") == "list":
        return {"history": history}
    importing = req.get("action") == "import"
    changes = req.get("changes")
    if (not importing and req.get("action") != "update") or not isinstance(changes, list) or not 1 <= len(changes) <= 500:
        raise ValueError("Invalid document changes")
    roots = [root for root, _ in doc_roots()]
    touched = set()
    for change in changes:
        task, raw, patch = change["task"], change["path"], change["patch"]
        if not re.fullmatch(r"[\w.-]{1,128}-[0-9]+", task) or not isinstance(patch, dict) or not patch or patch.keys() - {"state", "read", "made"}:
            raise ValueError("Invalid document association")
        path = Path(raw)
        if (not path.is_absolute() or len(raw) > 4096 or any(p.startswith(".") for p in path.parts)
                or path.suffix.lower() not in {".md", ".markdown", ".pdf", ".docx", ".pptx", ".html", ".htm", ".drawio", ".svg", ".png", ".jpg", ".jpeg", ".webp", ".gif", ".txt", ".csv"}
                or not any(root in path.parents for root in roots)):
            raise ValueError("Invalid document path")
        entries = history.setdefault(task, {})
        entry = entries.setdefault(raw, {})
        for key, value in patch.items():
            if key == "state":
                if value not in ("pin", "hide", ""):
                    raise ValueError("Invalid document state")
                if not importing or key not in entry:
                    entry[key] = value
            else:
                if type(value) is not int or not 0 <= value < 2**53:
                    raise ValueError("Invalid document time")
                entry[key] = max(value, entry.get(key, 0)) if importing or key == "read" else value
        touched.add(task)
    for task in touched:
        entries = history[task]
        recent = sorted((p for p in entries if not entries[p].get("state")),
                        key=lambda p: max(entries[p].get("read", 0), entries[p].get("made", 0)), reverse=True)
        for path in recent[100:]:
            del entries[path]
    file.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=file.parent)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as out:
            json.dump(history, out, ensure_ascii=False, indent=2)
            out.write("\n")
        os.replace(tmp, file)
    finally:
        Path(tmp).unlink(missing_ok=True)
    return {"history": history}


def task_document_suggestions(query):
    import document_suggestions
    project = (query.get("project") or [""])[0]
    words = query.get("word") or []
    return {"hits": document_suggestions.search(docs_cached(60)["list"], project, words, _doc_text)}


pack_register("documents", get={"/api/task-document-suggestions": task_document_suggestions},
              post={"/api/task-documents": task_documents_sync})
