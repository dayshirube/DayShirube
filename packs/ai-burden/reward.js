// The reward tab: the weights, whether they change the answer, and which weights fit what the person prefers.
const LabReward = (() => {
  const { esc } = DSUI, V = BurdenView, L = LabStats;
  const name = (m) => V.model(m.agent, m.model);
  const step = (S, key, label) => DSUI.stepper({ value: S.weights[key], min: 0, max: 60, unit: "分", label, data: { weight: key } });
  const BACKS = [0, 1, 2, 3, 5, 10], USDS = [0, 1, 2, 5, 10, 20];

  function draw(S) {
    const paid = S.stats.spans[S.span].models.some((m) => m.paid);
    return `<div class="ds-card"><h2 class="ds-h">1回の負担の数え方</h2>
        <div class="ab-formula"><div><span>本人の時間</span><b>そのまま</b></div><i>＋</i>
          <div><span>割り込み1回</span>${step(S, "back", "割り込み1回の重み")}</div><i>＋</i>
          <div><span>代金1ドル</span>${paid ? step(S, "usd", "代金1ドルの重み") : `<b>記録待ち</b>`}</div></div>
        <div class="ds-bar"><p class="ab-note">ここでの試算です。ほかの画面の数字と AI の選び方は変わりません</p><span class="ds-spacer"></span><button type="button" class="ds-btn sm ghost" id="w-reset">いまの決まりに戻す</button></div></div>
      <div id="ranked">${ranked(S)}</div>
      ${map(S, paid)}
      ${prefs(S)}`;
  }
  function ranked(S) {
    const { rows, verdict: v } = L.rank(S.stats.spans[S.span].models, S.weights);
    if (!rows.length) return "";
    const top = Math.max(1, ...rows.map((m) => m.high || m.mean)) * 1.04;
    return `<div class="ds-card"><h2 class="ds-h">${v ? (v.clear ? `この数え方では ${name(v.best)} が ${V.time(v.diff)} 軽い` : `この数え方では ${name(v.best)} と ${name(v.next)} の差は、まだ分からない`) : "この数え方では、まだ比べられません"}</h2>
      <div class="ab-rows">${rows.map((m) => `<div class="ab-row ab-model"><div class="ab-name">${name(m)}<small>送信 ${m.n}回・会話 ${m.chats}件</small></div>${V.range(m, top)}</div>`).join("")}</div></div>`;
  }

  // Every pair of weights at once: does the lightest model depend on them?
  function map(S, paid) {
    const models = S.stats.spans[S.span].models, order = S.points.models.map((m) => m.join("/")), usds = paid ? USDS : [0], seen = new Map();
    const cells = BACKS.map((back) => usds.map((usd) => {
      const { rows, verdict: v } = L.rank(models, { back, usd }), best = v ? v.best : rows[0];
      if (best) seen.set(`${best.agent}/${best.model}`, best);
      return { back, usd, best, v };
    }));
    const keys = [...seen.keys()].sort((a, b) => order.indexOf(a) - order.indexOf(b)), slot = (m) => { const i = keys.indexOf(`${m.agent}/${m.model}`); return i < 3 ? `s${i + 1}` : "none"; };
    if (cells.flat().every((c) => !c.v)) return `<div class="ds-card"><h2 class="ds-h">重みで結論は変わるか</h2><p>会話が${L.MIN_CHATS}件以上のモデルが2つそろうと、重みの組み合わせごとに最も軽いモデルを表で比べられます（いま${models.filter((m) => m.chats >= L.MIN_CHATS).length}つ）</p></div>`;
    return `<div class="ds-card"><h2 class="ds-h">重みで結論は変わるか</h2><p>${keys.length === 1 ? "どの重みでも、最も軽いモデルは同じです" : "重みによって、最も軽いモデルが入れ替わります"}</p>
      <div class="ab-keys">${keys.map((k) => `<span class="ab-key ${slot(seen.get(k))}">${name(seen.get(k))}</span>`).join("")}</div>
      <div class="ab-scroll"><table class="ab-map"><thead><tr><td></td><th colspan="${usds.length}">代金1ドルを何分と見るか</th></tr><tr><th>割り込み1回</th>${usds.map((u) => `<th>${u}分</th>`).join("")}</tr></thead><tbody>
      ${cells.map((line) => `<tr><th>${line[0].back}分</th>${line.map(({ back, usd, best, v }) => best ? `<td class="${slot(best)}${v?.clear ? " clear" : ""}${back === L.START.back && usd === L.START.usd ? " now" : ""}" ${V.point(best.model || best.agent, `割り込み1回 ${back}分・1ドル ${usd}分`, v ? `次の ${v.next.model || v.next.agent} との差 ${V.time(v.diff)}` : "件数が不足", v ? (v.clear ? "差がある" : "まだ分からない") : "平均だけの参考")}>${esc(V.short(best.model) || best.agent)}</td>` : "<td>—</td>").join("")}</tr>`).join("")}</tbody></table></div>
      <p class="ab-note">濃いマスは差があると言える組み合わせ、薄いマスはまだ分からない組み合わせ、枠はいまの決まりです</p></div>`;
  }

  const mins = (v) => (v >= 10 ? Math.round(v) : v < 1 ? v.toFixed(2) : v.toFixed(1));
  const KINDS = {
    back: { title: "割り込み1回の重さ", ask: () => "どちらがまし？", yes: (x) => `作業が${x}分増える`, no: () => "AI に1回呼び戻される", unit: "分" },
    usd: { title: "代金1ドルの重さ", ask: (x) => `1ドル払うと、作業が${x}分減ります。払いますか？`, yes: () => "払わない", no: () => "払う", unit: "分" },
    bonus: { title: "まとまった時間の加点", ask: () => "自由時間は、どちらがよい？", yes: () => "連続で30分", no: (x) => `細切れで合計${x}分`, unit: "点/分" },
  };
  function prefs(S) {
    return `<div class="ds-card"><h2 class="ds-h">本人の好みと合っているか</h2><p>2択に答えると、合う重みの範囲がしぼられます。答えがいちばん割れそうな所を次に聞きます</p></div>
      <div class="ab-two">${Object.entries(KINDS).map(([key, k]) => {
        const got = S.prefs[key] || [], b = L.belief(key, got), now = L.START[key], ok = got.filter((r) => L.agrees(key, r, now)).length;
        return `<div class="ds-card"><h2 class="ds-h">${k.title}</h2>
          <p>${got.length ? `推定 <b>${mins(b.mid)}${k.unit}</b>（80%の範囲 ${mins(b.low)}〜${mins(b.high)}）` : "まだ答えがありません"}</p>
          ${curve(b, now, got.length)}
          <p class="ab-note">点線はいまの決まり（${now}${k.unit}）${got.length ? `。答え${got.length}件のうち${ok}件と合います` : ""}</p>
          ${b.next == null ? `<p>用意した質問にすべて答えました</p>` : `<div class="ab-ask"><p>${k.ask(b.next)}</p><div><button type="button" class="ds-btn sm" data-pref="${key}" data-x="${b.next}" data-yes="1">${k.yes(b.next)}</button><button type="button" class="ds-btn sm" data-pref="${key}" data-x="${b.next}" data-yes="">${k.no(b.next)}</button></div></div>`}
          ${got.length ? `<div class="ds-bar"><button type="button" class="ds-btn sm ghost" data-unpref="${key}">最後の答えを取り消す</button>${key === "bonus" ? "" : `<button type="button" class="ds-btn sm ghost" data-try="${key}">この推定で試算</button>`}</div>` : ""}</div>`;
      }).join("")}</div>`;
  }
  // How likely each weight is after the answers, on a logarithmic scale.
  function curve(b, now, any) {
    const top = Math.max(...b.p), n = b.xs.length - 1, a = b.xs[0], z = b.xs[n], at = (v) => (Math.log(Math.max(a, v) / a) / Math.log(z / a)) * 100, line = b.p.map((p, i) => `${((i / n) * 100).toFixed(2)},${(58 - (p / top) * 54).toFixed(2)}`).join(" ");
    return `<div class="ab-curve"><svg viewBox="0 0 100 58" preserveAspectRatio="none" aria-hidden="true">${any ? `<polygon points="0,58 ${line} 100,58"/><polyline points="${line}"/>` : ""}</svg>
      <i style="left:${at(now)}%"></i><div class="ab-x"><span>${a}</span><span>${mins(Math.sqrt(a * z))}</span><span>${z}</span></div></div>`;
  }
  return { draw, ranked };
})();
