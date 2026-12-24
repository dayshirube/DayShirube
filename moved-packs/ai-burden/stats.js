// Calculations only: no drawing, loading or saving. skills/ai-burden/study.py gives the AI the same numbers.
const LabStats = (() => {
  const MIN_CHATS = 8, START = { back: 2, usd: 0, bonus: 0.5 };   // minutes for one call-back, for one dollar; points per minute beyond a 20-minute block
  const DAY = 86400, TRIAL_DAYS = 14;
  // One measured turn: [started, model, chat, run seconds, reading, writing, outside, call-backs, dollars or null]
  const seconds = (r) => r[4] + r[5] + r[6];
  const cost = (r, w = START) => seconds(r) + r[7] * w.back * 60 + (w.usd ? (r[8] || 0) * w.usd * 60 : 0);

  // Mean and 95% range from [turns, sum] per chat. Chats are the units, because turns of one chat resemble each other.
  function clustered(all) {
    const n = all.reduce((a, c) => a + c[0], 0), g = all.length;
    if (!n) return null;
    const mean = all.reduce((a, c) => a + c[1], 0) / n, out = { n, chats: g, mean };
    if (g >= MIN_CHATS) {
      out.var = all.reduce((a, c) => a + (c[1] - mean * c[0]) ** 2, 0) * g / (g - 1) / n ** 2;
      const half = 1.96 * Math.sqrt(out.var);
      out.low = Math.max(0, mean - half); out.high = mean + half;
    }
    return out;
  }
  function chatSums(groups, w) {   // groups of collect.py: [chat, turns, seconds, call-backs, dollars or null]
    const chats = new Map();
    for (const [chat, n, sec, backs, usd] of groups) {
      if (w.usd && usd == null) continue;   // without a cost it cannot be weighed
      const c = chats.get(chat) || [0, 0];
      chats.set(chat, [c[0] + n, c[1] + sec + backs * w.back * 60 + (w.usd ? usd * w.usd * 60 : 0)]);
    }
    return [...chats.values()];
  }
  const spread = (groups, w) => clustered(chatSums(groups, w));
  function rank(models, w) {
    const rows = models.map((m) => ({ agent: m.agent, model: m.model, ...spread(m.groups, w) })).filter((m) => m.n).sort((a, b) => a.mean - b.mean);
    const [a, b] = rows.filter((m) => m.low != null);
    return { rows, verdict: a && b ? { best: a, next: b, diff: b.mean - a.mean, clear: b.mean - a.mean > 1.96 * Math.sqrt(a.var + b.var) } : null };
  }

  function random(seed) {   // the same data always gives the same picture
    return () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }
  // How often each model comes out lightest when the chats are drawn again (cluster bootstrap). Models with few chats stay out.
  function chances(models, w, draws = 2000) {
    const all = models.map((m) => ({ agent: m.agent, model: m.model, sums: chatSums(m.groups, w), wins: 0 })).filter((m) => m.sums.length >= MIN_CHATS);
    if (all.length < 2) return null;
    const next = random(7);
    for (let i = 0; i < draws; i++) {
      let best = null, low = Infinity;
      for (const m of all) {
        let n = 0, sum = 0;
        for (let k = 0; k < m.sums.length; k++) { const c = m.sums[Math.floor(next() * m.sums.length)]; n += c[0]; sum += c[1]; }
        if (sum / n < low) { low = sum / n; best = m; }
      }
      best.wins++;
    }
    return all.map((m) => ({ agent: m.agent, model: m.model, p: m.wins / draws })).sort((a, b) => b.p - a.p);
  }
  // Models no other model beats on both burden and dollars. Models with few chats are neither ranked nor compared against.
  function frontier(models) {
    const all = models.filter((m) => m.usd != null), sure = all.filter((m) => m.chats >= MIN_CHATS);
    return all.map((m) => ({ ...m, few: m.chats < MIN_CHATS, front: m.chats >= MIN_CHATS && !sure.some((o) => o !== m && o.mean <= m.mean && o.usd <= m.usd && (o.mean < m.mean || o.usd < m.usd)) }));
  }

  function ranks(v) {
    const order = v.map((x, i) => [x, i]).sort((a, b) => a[0] - b[0]), out = Array(v.length);
    for (let i = 0; i < order.length;) { let j = i; while (j < order.length && order[j][0] === order[i][0]) j++; for (let k = i; k < j; k++) out[order[k][1]] = (i + j - 1) / 2; i = j; }
    return out;
  }
  function related(pairs) {   // Spearman's rank correlation
    if (pairs.length < 3) return null;
    const a = ranks(pairs.map((p) => p[0])), b = ranks(pairs.map((p) => p[1])), m = (pairs.length - 1) / 2;
    let ab = 0, aa = 0, bb = 0;
    a.forEach((x, i) => { ab += (x - m) * (b[i] - m); aa += (x - m) ** 2; bb += (b[i] - m) ** 2; });
    return aa && bb ? ab / Math.sqrt(aa * bb) : null;
  }
  function relatedRange(rows, x, y, draws = 500) {
    const chats = [...Map.groupBy(rows, (r) => r[2]).values()], rho = related(rows.map((r) => [x(r), y(r)]));
    if (rho == null || chats.length < MIN_CHATS) return { rho };
    const next = random(11), got = [];
    for (let i = 0; i < draws; i++) { const v = related(chats.flatMap(() => chats[Math.floor(next() * chats.length)]).map((r) => [x(r), y(r)])); if (v != null) got.push(v); }
    got.sort((a, b) => a - b);
    return { rho, low: got[Math.floor(got.length * 0.025)], high: got[Math.ceil(got.length * 0.975) - 1] };
  }
  // The share of all burden that the heaviest tenth of the turns makes up.
  function tail(rows) {
    const v = rows.map((r) => cost(r)).sort((a, b) => b - a), k = Math.max(1, Math.round(v.length / 10)), all = v.reduce((a, b) => a + b, 0);
    return v.length ? { k, share: all ? v.slice(0, k).reduce((a, b) => a + b, 0) / all : 0 } : null;
  }

  // What the answers to "would you trade ...?" say about a weight. yes at x means the weight is probably above x.
  const ASK = {
    back: { grid: [0.1, 60], steps: [0.5, 1, 1.5, 2, 3, 4, 5, 7, 10, 15, 20, 30], at: (x) => x },
    usd: { grid: [0.1, 120], steps: [0.5, 1, 2, 3, 5, 7, 10, 15, 20, 30, 45, 60], at: (x) => x },
    bonus: { grid: [0.02, 3], steps: [31, 32, 33, 35, 37, 40, 45, 50, 60], at: (x) => (x - 30) / 10 },   // x: minutes in pieces that equal 30 in one block
  };
  function belief(key, answers) {
    const { grid: [a, b], steps, at } = ASK[key], N = 240, SURE = 3;
    const xs = Array.from({ length: N }, (_, i) => a * (b / a) ** (i / (N - 1)));
    let p = xs.map((v) => answers.reduce((q, r) => { const up = 1 / (1 + (at(r.x) / v) ** SURE); return q * (r.yes ? up : 1 - up); }, 1));
    const total = p.reduce((s, v) => s + v, 0);
    p = p.map((v) => v / total);
    const quant = (q) => { let s = 0; for (let i = 0; i < N; i++) { s += p[i]; if (s >= q) return xs[i]; } return b; };
    const mid = quant(0.5), used = new Set(answers.map((r) => r.x)), open = steps.filter((s) => !used.has(s));
    const next = open.sort((s, t) => Math.abs(Math.log(at(s) / mid)) - Math.abs(Math.log(at(t) / mid)))[0] ?? null;   // ask where the answer is least certain
    return { xs, p, mid, low: quant(0.1), high: quant(0.9), next };
  }
  const agrees = (key, r, weight) => r.yes === (weight > ASK[key].at(r.x));

  const METRICS = {
    burden: { label: "1回の負担", of: (r) => cost(r), unit: "time" }, seconds: { label: "本人の時間", of: seconds, unit: "time" },
    read: { label: "返事を読む時間", of: (r) => r[4], unit: "time" }, compose: { label: "依頼を書く時間", of: (r) => r[5], unit: "time" },
    backs: { label: "割り込み（100回あたり）", of: (r) => r[7] * 100, unit: "count" }, usd: { label: "1回の代金", of: (r) => r[8], unit: "usd" },
  };
  // The 14 days before a trial against its first 14 days.
  function trial(rows, t) {
    const of = METRICS[t.metric].of, side = (from, to) => {
      const chats = new Map();
      for (const r of rows) if (r[0] >= from && r[0] < to && of(r) != null) { const c = chats.get(r[2]) || [0, 0]; chats.set(r[2], [c[0] + 1, c[1] + of(r)]); }
      return clustered([...chats.values()]);
    };
    const before = side(t.start - TRIAL_DAYS * DAY, t.start), after = side(t.start, Math.min(t.end || Infinity, t.start + TRIAL_DAYS * DAY));
    if (before?.var == null || after?.var == null) return { before, after, state: "few" };
    const diff = after.mean - before.mean, half = 1.96 * Math.sqrt(before.var + after.var);
    return { before, after, diff, low: diff - half, high: diff + half, state: Math.abs(diff) <= half ? "unclear" : diff < 0 ? "less" : "more" };
  }
  return { MIN_CHATS, START, TRIAL_DAYS, seconds, cost, spread, rank, chances, frontier, relatedRange, tail, ASK, belief, agrees, METRICS, trial };
})();
if (typeof module !== "undefined") module.exports = LabStats;
