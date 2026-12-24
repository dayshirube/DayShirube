"""The deeper readings of the "ai-burden" pack for the AI's report. The screen works out the same numbers in stats.js."""
from collections import defaultdict
import datetime as dt
import math

MIN_CHATS = 8
CALL_BACK = 120
DAY, TRIAL_DAYS = 86400, 14
WEIGHTS = {"back": 2, "usd": 0, "bonus": 0.5}
# The range a weight is looked for in, and the weight at which both sides of the question x are worth the same
ASK = {"back": ((0.1, 60), lambda x: x), "usd": ((0.1, 120), lambda x: x), "bonus": ((0.02, 3), lambda x: (x - 30) / 10)}
ASK_NAMES = {"back": "割り込み1回（分）", "usd": "代金1ドル（分）", "bonus": "まとまり1分の加点（点）"}
# One measured turn: [started, model, chat, run seconds, reading, writing, outside, call-backs, dollars or None]
METRICS = {"burden": ("1回の負担（秒）", lambda r: sum(r[4:7]) + CALL_BACK * r[7]), "seconds": ("本人の時間（秒）", lambda r: sum(r[4:7])),
           "read": ("返事を読む時間（秒）", lambda r: r[4]), "compose": ("依頼を書く時間（秒）", lambda r: r[5]),
           "backs": ("割り込み（100回あたり）", lambda r: r[7] * 100), "usd": ("1回の代金（ドル）", lambda r: r[8])}


def tail(rows):
    v = sorted((METRICS["burden"][1](r) for r in rows), reverse=True)
    if not v or not sum(v):
        return None
    k = max(1, math.floor(len(v) / 10 + 0.5))
    return k, sum(v[:k]) / sum(v)


def _ranks(v):
    order, out, i = sorted(range(len(v)), key=v.__getitem__), [0.0] * len(v), 0
    while i < len(order):
        j = i
        while j < len(order) and v[order[j]] == v[order[i]]:
            j += 1
        for k in order[i:j]:
            out[k] = (i + j - 1) / 2
        i = j
    return out


def related(pairs):
    """Spearman's rank correlation."""
    if len(pairs) < 3:
        return None
    a, b = (_ranks([p[i] for p in pairs]) for i in (0, 1))
    m = (len(pairs) - 1) / 2
    aa, bb = sum((x - m) ** 2 for x in a), sum((x - m) ** 2 for x in b)
    return sum((x - m) * (y - m) for x, y in zip(a, b)) / math.sqrt(aa * bb) if aa and bb else None


def belief(key, answers):
    """(10%, median, 90%) of a weight after the answers. yes at x means the weight is probably above x."""
    (a, b), at = ASK[key]
    n = 240
    xs = [a * (b / a) ** (i / (n - 1)) for i in range(n)]
    p = []
    for v in xs:
        q = 1.0
        for r in answers:
            up = 1 / (1 + (at(r["x"]) / v) ** 3)
            q *= up if r["yes"] else 1 - up
        p.append(q)
    total, out = sum(p), []
    for want in (0.1, 0.5, 0.9):
        s = 0.0
        for x, q in zip(xs, p):
            s += q / total
            if s >= want:
                break
        out.append(x)
    return tuple(out)


def _clustered(rows, of):
    chats = defaultdict(lambda: [0, 0.0])
    for r in rows:
        if of(r) is not None:
            chats[r[2]][0] += 1
            chats[r[2]][1] += of(r)
    n, g = sum(c[0] for c in chats.values()), len(chats)
    if not n:
        return None
    mean = sum(c[1] for c in chats.values()) / n
    var = sum((c[1] - mean * c[0]) ** 2 for c in chats.values()) * g / (g - 1) / n ** 2 if g >= MIN_CHATS else None
    return {"n": n, "chats": g, "mean": mean, "var": var}


def trial(rows, t):
    """The 14 days before a trial against its first 14 days."""
    of, start = METRICS[t["metric"]][1], t["start"]
    stop = min(t.get("end") or math.inf, start + TRIAL_DAYS * DAY)
    a = _clustered([r for r in rows if start - TRIAL_DAYS * DAY <= r[0] < start], of)
    b = _clustered([r for r in rows if start <= r[0] < stop], of)
    if not a or not b or a["var"] is None or b["var"] is None:
        return {"before": a, "after": b, "state": "few"}
    diff, half = b["mean"] - a["mean"], 1.96 * math.sqrt(a["var"] + b["var"])
    return {"before": a, "after": b, "diff": diff, "low": diff - half, "high": diff + half,
            "state": "unclear" if abs(diff) <= half else "less" if diff < 0 else "more"}


def report(points, days, store):
    first = dt.datetime.combine(dt.date.today() - dt.timedelta(days=days - 1), dt.time()).timestamp()
    rows, out = [r for r in points["rows"] if r[0] >= first], ["\n研究の数字"]
    top = tail(rows)
    if top:
        out.append(f"負担の偏り: 重いほうから1割（{top[0]}回）で、負担全体の{top[1] * 100:.0f}%")
    rho = related([(r[3], sum(r[4:7])) for r in rows])
    if rho is not None:
        out.append(f"AI の実行の長さと本人の時間の関係（順位相関）: {rho:.2f}（{len(rows)}回）")
    hours = defaultdict(list)
    for r in rows:
        hours[dt.datetime.fromtimestamp(r[0]).hour // 3 * 3].append(METRICS["burden"][1](r))
    out.append("時間帯別の1回の負担: " + "・".join(f"{h}時台〜 {sum(v) / len(v):.0f}秒（{len(v)}回）" for h, v in sorted(hours.items())))
    out.append("好みの答えから推定した重み（80%の範囲）:")
    for key, name in ASK_NAMES.items():
        got = (store.get("prefs") or {}).get(key) or []
        if got:
            low, mid, high = belief(key, got)
            out.append(f"- {name}: {mid:.1f}（{low:.1f}〜{high:.1f}）・答え {len(got)}件・いまの決まり {WEIGHTS[key]}")
        else:
            out.append(f"- {name}: 答えなし・いまの決まり {WEIGHTS[key]}")
    words = {"few": f"記録が不足（前後とも{MIN_CHATS}会話から判定）", "unclear": "まだ分からない", "less": "減った", "more": "増えた"}
    for t in store.get("trials") or []:
        x, name = trial(points["rows"], t), METRICS[t["metric"]][0]
        sides = " → ".join(f"{s['mean']:.2f}（{s['chats']}会話）" if s else "記録なし" for s in (x["before"], x["after"]))
        out.append(f"実験「{t['title']}」 {name}: {sides} … {words[x['state']]}" + ("・終了" if t.get("end") else "・実施中"))
    return "\n".join(out)
