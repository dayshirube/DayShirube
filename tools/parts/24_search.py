# tasks.py の一部: 横断検索（チャットの会話・メモ・議事録・日々の計画・資料の本文を、1つの言葉でまとめて探す）。
#
# 単独では動かない。tasks.py が番号の順に、tasks.py と同じ名前空間に読み込む（どのファイルの関数・定数も、ほかのファイルからそのまま使える）。
# 画面の上の検索欄で Enter（/api/search）・`tasks.py search <言葉>`。スペースで区切った言葉が全部入っているものを出す。
# タスク・人・リンクは画面が持っているので、ここでは探さない（画面側で一緒に並べる）。
from __future__ import annotations

SEARCH_LIMIT = 30          # 種類ごとに出す数
_SEARCH_CHAT: dict = {}    # 会話の本文の控え: id -> (updated, [(role, 元の文, 小文字)])
_SEARCH_FILE: dict = {}    # ファイルの本文の控え: path -> (mtime, 元の文, 小文字)


def _search_file(f: Path):
    try:
        mt = f.stat().st_mtime
        hit = _SEARCH_FILE.get(str(f))
        if not hit or hit[0] != mt:
            raw = re.sub(r"[ \t\r\f\v]+", " ", f.read_text(encoding="utf-8", errors="replace"))
            hit = _SEARCH_FILE[str(f)] = (mt, raw, raw.lower())
        return hit
    except OSError:
        return None


def _search_chat_msgs(s: dict) -> list:
    hit = _SEARCH_CHAT.get(s["id"])
    if hit and hit[0] == s.get("updated"):
        return hit[1]
    try:
        msgs = [(m.get("role") or "", t, t.lower()) for m in chat_history(s["id"])
                for t in [re.sub(r"[ \t\r\f\v]+", " ", str(m.get("text") or ""))] if t.strip() and m.get("role") in ("user", "assistant")]
    except Exception:
        msgs = []
    _SEARCH_CHAT[s["id"]] = (s.get("updated"), msgs)
    return msgs


def _search_text_hit(title: str, raw: str, low: str, words: list[str]):
    """題か本文に言葉が全部あれば (当たった数, 抜き書き)。無ければ None"""
    if not all(w in low or w in title.lower() for w in words):
        return None
    body = [w for w in words if w in low]
    return sum(low.count(w) for w in body), (_snippet(raw, low, body, 80) if body else "")


def search_all(q: str) -> dict:
    """/api/search の答え: {q, groups: [{key, label, total, hits: [...]}]}。hits は新しい順（資料は当たった数の多い順）"""
    words = [w for w in q.lower().split() if w]
    if not words or len("".join(words)) < 2:
        return {"q": q, "groups": []}
    groups = []

    def add(key, label, hits):
        if hits:
            groups.append({"key": key, "label": label, "total": len(hits), "hits": hits[:SEARCH_LIMIT]})

    # チャットの会話: 言葉が会話のどこか（題・どれかの発言）に全部あること。抜き書きは、言葉をいちばん多く含む発言から
    hits = []
    sessions = chat_all_sessions()
    for sid in [k for k in _SEARCH_CHAT if k not in {s["id"] for s in sessions}]:
        _SEARCH_CHAT.pop(sid, None)
    for s in sessions:
        msgs = _search_chat_msgs(s)
        title = str(s.get("title") or "")
        if not all(w in title.lower() or any(w in low for _, _, low in msgs) for w in words):
            continue
        scored = [(sum(w in low for w in words), sum(low.count(w) for w in words), role, raw, low) for role, raw, low in msgs if any(w in low for w in words)]
        best = max(scored, key=lambda x: (x[0], x[2] == "user"), default=None)
        hits.append({"id": s["id"], "title": title or "（無題）", "date": str(s.get("updated") or "")[:10], "sub": Path(s.get("cwd") or "").name,
                     "n": sum(x[1] for x in scored), "who": {"user": "自分", "assistant": "AI"}.get(best[2], "") if best else "",
                     "snip": _snippet(best[3], best[4], [w for w in words if w in best[4]], 80) if best else ""})
    add("chat", "チャットの会話", hits)   # chat_all_sessions が新しい順

    hits = []
    memos = builtin_active("memo")
    for f in sorted(MEMO_DIR.glob("*.md"), reverse=True) if memos else ():
        try:
            m = read_memo(f)
        except Exception:
            continue
        raw = re.sub(r"[ \t\r\f\v]+", " ", m["body"])
        title = _memo_title(m["body"], m["meta"])
        r = _search_text_hit(title, raw, raw.lower(), words)
        if r:
            hits.append({"id": m["id"], "title": title, "date": str(m["meta"].get("updated") or m["meta"].get("created") or "")[:10], "n": r[0], "snip": r[1]})
    add("memo", "メモ", hits)

    hits, minute_paths = [], set()
    for it in list_minutes()["minutes"] if memos else ():
        minute_paths.add(it["path"])
        t = _search_file(Path(it["path"]))
        r = t and _search_text_hit(it["title"], t[1], t[2], words)
        if r:
            hits.append({"path": it["path"], "title": it["title"], "date": it["date"], "sub": it["meeting"], "n": r[0], "snip": r[1]})
    add("minutes", "議事録", hits)

    hits = []
    for kind, label in (("daily", "計画"), ("weekly", "週報")):
        for f in sorted((DATA / kind).glob("*.md"), reverse=True):
            t = _search_file(f)
            r = t and _search_text_hit(f.stem, t[1], t[2], words)
            if r:
                hits.append({"kind": kind, "day": f.stem, "path": str(f), "title": f"{f.stem} の{label}", "date": f.stem[:10], "n": r[0], "snip": r[1]})
    add("daily", "日々の計画・週報", sorted(hits, key=lambda h: h["date"], reverse=True))

    # 資料: 本文に当たったもの（docs_search）と、題・パスだけで当たったもの。議事録・計画と同じファイルは出さない
    docs = {d["path"]: d for d in (docs_cached().get("list") or [])}
    skip = minute_paths | {h["path"] for h in hits}
    by_body = {h["path"]: h for h in docs_search(q)["hits"]}
    hits = [{"path": p, "title": d["title"], "date": str(d.get("mtime") or "")[:10], "sub": d.get("rel") or "", "n": by_body[p]["n"], "snip": by_body[p]["snip"]}
            for p, d in docs.items() if p in by_body and p not in skip]
    hits += [{"path": p, "title": d["title"], "date": str(d.get("mtime") or "")[:10], "sub": d.get("rel") or "", "n": 0, "snip": ""}
             for p, d in docs.items() if p not in by_body and p not in skip and all(w in f"{d['title']} {d.get('rel') or ''}".lower() for w in words)]
    add("docs", "資料", sorted(hits, key=lambda h: (h["n"] > 0, h["n"], h["date"]), reverse=True))
    return {"q": q, "groups": groups}


def search_text(q: str) -> str:
    out = []
    for g in search_all(q)["groups"]:
        out.append(f"## {g['label']}（{g['total']}件）")
        for h in g["hits"][:10]:
            out.append(f"- {h.get('date') or '          '}  {h['title']}" + (f"  — {h['snip']}" if h.get("snip") else ""))
    return "\n".join(out) or "見つかりませんでした"
