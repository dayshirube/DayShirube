"""Requests put together from single turns: what kind of work each was, who chose the AI, and how it went.

A request is a new piece of work and every turn up to the next one in that chat. tools/turn_work.py of DayShirube judges the
role of each message; what the person corrected on the screen comes before that. Answers with little confidence do not count.
"""
from collections import Counter, defaultdict
import random

KINDS = {"make": "作る・直す", "research": "調べる・答える", "think": "考える・相談", "office": "事務・文書"}
ROLES = {"new": "新しい依頼", "next": "続き", "answer": "質問への答え", "fix": "直し", "reject": "取りやめ", "stopped": "中断のあと"}
DEPTHS = {"light": "軽い", "standard": "ふつう", "deep": "難しい"}
RESULTS = {"pass": "使えた", "fail": "取りやめ", "open": "まだ不明"}
SURE_ROLE, SURE_KIND = 0.35, 0.4
MIN_CHATS, MIN_CELL = 8, 3
CHECKS, PASS = 20, 18   # The judge may be trusted when 18 of 20 answers were right


def label(row, fixed):
    """(role, kind) of one turn, None for what is not known."""
    if fixed:
        return fixed.get("role"), fixed.get("kind")
    if not row:
        return None, None
    role = row["role"] if row["role"] in ROLES and (row["role_p"] is None or row["role_p"] >= SURE_ROLE) else None
    kind = row["kind"] if role == "new" and row["kind"] in KINDS and (row["kind_p"] or 0) >= SURE_KIND else None
    return role, kind


def _result(roles):
    """How a request ended, from the messages that came after its first turn."""
    out = "open"
    for role in roles:
        if role in ("new", "next"):
            out = "pass"
        elif role in ("fix", "reject"):
            out = "open" if role == "fix" else "fail"
    return out


def requests(turns, work, labels):
    """turns: rows with chat, job, started, model, agent, spent, backs, usd, ok; oldest first."""
    chats, out = defaultdict(list), []
    for t in turns:
        chats[t["chat"]].append((t, *label(work.get(t["job"]), labels.get(t["job"]))))
    for rows in chats.values():
        starts = [i for i, (_, role, _k) in enumerate(rows) if role == "new"]
        for i, end in zip(starts, [*starts[1:], len(rows)]):
            first, _, kind = rows[i]
            part = [t for t, _r, _k in rows[i:end] if t["ok"]]
            if not first["ok"]:
                continue   # the reading time of its main reply is missing
            w = work.get(first["job"]) or {}
            paid = [t["usd"] for t in part if t["usd"] is not None]
            out.append({"at": first["started"], "chat": first["chat"], "agent": first["agent"] or "", "model": first["model"] or "", "kind": kind,
                        "depth": w.get("depth"), "by": w.get("chosen_by"), "chance": w.get("chance"), "n": len(part),
                        "burden": sum(t["spent"] + 120 * t["backs"] for t in part), "usd": sum(paid) if len(paid) == len(part) else None,
                        "fixes": sum(r == "fix" for _t, r, _k in rows[i + 1:end]), "result": _result([r for _t, r, _k in rows[i + 1:end + 1]])})
    return sorted(out, key=lambda r: r["at"])


def _table(reqs, key, names):
    """How often each AI got each kind of request: the best guess of the chance that it was chosen."""
    out = []
    for value, name in names.items():
        rows = [r for r in reqs if r[key] == value]
        count = Counter((r["agent"], r["model"]) for r in rows)
        out.append({"id": value, "name": name, "n": len(rows), "models": [[*m, n] for m, n in count.most_common()]})
    return out


def _even(reqs, models, kinds, weights):
    """Mean burden per AI as if each had got the same mix of kinds. None when a kind is missing."""
    cells = defaultdict(list)
    for r in reqs:
        cells[(r["agent"], r["model"]), r["kind"]].append(r["burden"])
    if any(not cells[m, k] for m in models for k in kinds):
        return None
    return [sum(weights[k] * sum(cells[m, k]) / len(cells[m, k]) for k in kinds) for m in models]


def compare(reqs, draws=600):
    """AIs on the same mix of work. Only kinds that every compared AI got at least three times can be used."""
    known = [r for r in reqs if r["kind"]]
    chats = defaultdict(set)
    for r in known:
        chats[r["agent"], r["model"]].add(r["chat"])
    models = [m for m, c in sorted(chats.items(), key=lambda x: (-len(x[1]), x[0])) if len(c) >= MIN_CHATS][:3]
    if len(models) < 2:
        return {"state": "few", "chats": sorted((len(c) for c in chats.values()), reverse=True)[:2]}
    cell = Counter(((r["agent"], r["model"]), r["kind"]) for r in known)
    while len(models) > 1:   # an AI with too few chats in the shared kinds leaves, which may bring other kinds back
        kinds = [k for k in KINDS if all(cell[m, k] >= MIN_CELL for m in models)]
        shared = [r for r in known if r["kind"] in kinds and (r["agent"], r["model"]) in models]
        left = {m: len({r["chat"] for r in shared if (r["agent"], r["model"]) == m}) for m in models}
        least = min(reversed(models), key=left.get)
        if left[least] >= MIN_CHATS:
            break
        models.remove(least)
    else:
        return {"state": "apart"}
    known = [r for r in known if (r["agent"], r["model"]) in models]
    count = Counter(r["kind"] for r in shared)
    weights = {k: count[k] / len(shared) for k in kinds}
    even, by_chat = _even(shared, models, kinds, weights), defaultdict(list)
    for r in shared:
        by_chat[r["chat"]].append(r)
    pool, rng, got = list(by_chat.values()), random.Random(5), []
    for _ in range(draws):   # chats are drawn again as wholes, because requests of one chat resemble each other
        x = _even([r for c in rng.choices(pool, k=len(pool)) for r in c], models, kinds, weights)
        if x:
            got.append(x)
    if len(got) < draws / 2:
        return {"state": "apart"}
    reach = lambda v: (sorted(v)[int(len(v) * 0.025)], sorted(v)[int(len(v) * 0.975)])
    out = []
    for i, m in enumerate(models):
        mine = [r["burden"] for r in known if (r["agent"], r["model"]) == m]
        low, high = reach([g[i] for g in got])
        out.append({"agent": m[0], "model": m[1], "n": sum((r["agent"], r["model"]) == m for r in shared), "chats": left[m],
                    "plain": round(sum(mine) / len(mine), 1), "mean": round(even[i], 1), "low": round(low, 1), "high": round(high, 1)})
    order = sorted(range(len(models)), key=even.__getitem__)[:2]
    low, high = reach([g[order[1]] - g[order[0]] for g in got])
    return {"state": "ok", "kinds": kinds, "covered": round(len(shared) / len(known), 2), "models": sorted(out, key=lambda x: x["mean"]),
            "diff": round(even[order[1]] - even[order[0]], 1), "low": round(low, 1), "high": round(high, 1), "clear": low > 0}


def summary(reqs):
    kinds = []
    for k, name in KINDS.items():
        rows = [r for r in reqs if r["kind"] == k]
        done = Counter(r["result"] for r in rows)
        kinds.append({"id": k, "name": name, "n": len(rows), "burden": round(sum(r["burden"] for r in rows) / len(rows), 1) if rows else None,
                      "fixes": sum(r["fixes"] for r in rows), **{x: done[x] for x in RESULTS}})
    return {"n": len(reqs), "unknown": sum(not r["kind"] for r in reqs), "kinds": kinds, "by_kind": _table(reqs, "kind", KINDS),
            "by_depth": _table(reqs, "depth", DEPTHS), "by": dict(Counter(r["by"] for r in reqs if r["by"])),
            "known_chance": sum(r["chance"] is not None for r in reqs), "drawn": sum(0 < (r["chance"] or 0) < 1 for r in reqs), "even": compare(reqs)}


def checked(work, labels):
    """How many of the judge's answers the person confirmed. Left out: answers it was not sure of, and pressed
    choices, which it never judged."""
    n = good = 0
    for job, fixed in labels.items():
        role, kind = label(work.get(job), None)
        if role is None or role == "new" and kind is None or work[job]["pressed"]:
            continue
        n, good = n + 1, good + (role == fixed.get("role") and (role != "new" or kind == fixed.get("kind")))
    return {"n": n, "good": good, "need": CHECKS, "pass": n >= CHECKS and good / n >= PASS / CHECKS}


def report(data):
    s, c = data["work"], data["checked"]
    if not s["n"]:
        return "\n仕事の種類: まだ記録がない（新しい送信から記録する）"
    out = [f"\n仕事の種類（依頼 {s['n']}件・種類が不明 {s['unknown']}件。判定の確かめ {c['good']}/{c['n']}件が一致・{'合格' if c['pass'] else f'合格は{CHECKS}件中{PASS}件から'}）"]
    for k in s["kinds"]:
        if k["n"]:
            out.append(f"- {k['name']}: {k['n']}件・1件の負担 {k['burden']:.0f}秒・直し {k['fixes']}回・使えた {k['pass']}／取りやめ {k['fail']}／まだ不明 {k['open']}")
    out.append("種類ごとに選ばれた AI: " + " / ".join(f"{r['name']} " + "・".join(f"{m or a} {n * 100 // r['n']}%" for a, m, n in r["models"]) for r in s["by_kind"] if r["n"]))
    names = {"person": "本人が選んだ", "default": "既定のまま", "auto": "おまかせ", "limit": "上限で切り替え"}
    out.append("選び方: " + "・".join(f"{names.get(k, k)} {n}件" for k, n in s["by"].items()) + f"・無作為に選んだもの {s['drawn']}件")
    e = s["even"]
    if e["state"] == "ok":
        out.append(f"種類の割合をそろえた1件の負担（{'・'.join(KINDS[k] for k in e['kinds'])}）: " + "・".join(f"{m['model'] or m['agent']} {m['mean']:.0f}秒（{m['low']:.0f}〜{m['high']:.0f}。そろえる前 {m['plain']:.0f}）" for m in e["models"])
                   + f" → {'差がある' if e['clear'] else 'まだ分からない'}")
    else:
        out.append("種類の割合をそろえた比較: " + (f"会話が{MIN_CHATS}件以上のモデルが2つ必要" if e["state"] == "few" else f"同じ種類の仕事を頼んだ会話が、モデルごとに{MIN_CHATS}件以上必要"))
    return "\n".join(out)
