"""Rank registered documents for vacant suggestion slots without persisting text."""
import math
from pathlib import Path
import re
import unicodedata

import codenotes

_SKIP = re.compile(r"(?:^|/)(?:dist|build|out|prototypes|artifacts|template|coverage|changelog\.d|node_modules|vendor|tests?|images|screenshots|archive|chat_logs|secrets?)/|^(?:AGENTS|CLAUDE|TASKS|CHANGELOG)\.md$", re.I)
_PRIVATE = re.compile(r"\.private\.|secret|credential|private.key|passwords?\.txt|\.env\b", re.I)


def _normalize(value):
    return unicodedata.normalize("NFKC", value).lower()


def search(docs, project, words, read):
    if not project or not words:
        return []
    words = list(dict.fromkeys(_normalize(w) for w in words[:24] if 2 <= len(w) <= 64))
    if not words:
        return []
    matches = []
    freq = dict.fromkeys(words, 0)
    total = 0
    for doc in docs:
        if doc["project"] != project or doc["size"] > 1_000_000 or _SKIP.search(doc["rel"]):
            continue
        path = Path(doc["path"])
        if path.suffix.lower() not in {".md", ".markdown", ".txt", ".htm", ".html"}:
            continue
        if _PRIVATE.search(str(path)) or codenotes.is_secret(path) or any(p.startswith(".") for p in path.parts):
            continue
        try:
            if path.resolve(strict=True) != path or path.stat().st_size > 1_000_000:
                continue
            data = read(doc)
        except (OSError, RuntimeError, UnicodeError):
            continue
        if not data:
            continue
        total += 1
        text = _normalize(data[2])
        hits = [w for w in words if w in text]
        if not hits:
            continue
        title = _normalize(doc["title"] + " " + path.stem.replace("-", " ").replace("_", " "))
        values = {}
        for w in hits:
            freq[w] += 1
            count = len(text.split(w, 3)) - 1
            weight = count + 4 * (w in title)
            values[w] = weight / (weight + 2)
        matches.append((doc["path"], values, data[3]))
    ranked = []
    for path, values, raw in matches:
        scores = {w: math.log((total + 1) / (freq[w] + 0.5)) * v for w, v in values.items()}
        score = sum(scores.values())
        if score <= 0:
            continue
        word = max(scores, key=scores.get)
        ranked.append((score, path, word, raw))
    result = []
    # Keep only near-leading matches anchored by a distinctive term.
    # A unique term can qualify even in a small catalog.
    best = max((row[0] for row in ranked), default=0)
    for score, path, word, raw in sorted(ranked, key=lambda item: -item[0])[:32]:
        if score < best * .75:
            break
        if freq[word] > max(1, total * .05):
            continue
        text = unicodedata.normalize("NFKC", raw)
        pos = text.lower().find(word)
        if pos < 0:
            continue
        start = max(0, pos - 30)
        end = pos + len(word) + 40
        snippet = " ".join(text[start:end].split())
        result.append({"path": path, "snippet": ("…" if start else "") + snippet + ("…" if end < len(text) else "")})
    return result
