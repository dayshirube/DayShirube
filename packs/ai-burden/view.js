// Draws each tab from the numbers collect.py made. No loading, saving or events here.
const BurdenView = (() => {
  const { esc, date } = DSUI, L = LabStats, BACK = 120;
  const time = (s) => { s = Math.round(s); return s >= 60 ? `${Math.floor(s / 60)}分${s % 60 ? `${String(s % 60).padStart(2, "0")}秒` : ""}` : `${s}秒`; };
  const long = (s) => { const m = Math.round(s / 60); return m >= 60 ? `${Math.floor(m / 60)}時間${String(m % 60).padStart(2, "0")}分` : m ? `${m}分` : time(s); };
  const AI = { claude: "Claude", codex: "Codex" };
  const model = (agent, name) => esc(name || AI[agent] || agent || "不明");
  const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);
  const usd = (v) => `$${v.toFixed(2)}`;
  const point = (...lines) => `tabindex="0" data-point="${esc(JSON.stringify(lines))}"`;
  const short = (name) => String(name || "").replace(/^claude-/, "");
  const kpi = (label, value, note = "") => `<div class="ds-kpi"><span>${label}</span><b>${value}</b><small>${note}</small></div>`;

  function change(now, before, least, text) {
    if (before == null) return "前の期間の記録はまだありません";
    const d = now - before;
    return Math.abs(d) < least ? "前の期間と同じ" : `前の期間より ${text(Math.abs(d))}${d > 0 ? "多い" : "少ない"}`;
  }

  function daily(days) {
    const cost = (d) => d.seconds + d.backs * BACK, top = Math.max(60, ...days.map(cost)), step = Math.ceil(days.length / 7);
    return `<div class="ab-chart" id="daily"><span class="ab-max">${long(top)}</span>${days.map((d, i) => {
      const day = new Date(`${d.day}T00:00`), name = `${day.getMonth() + 1}/${day.getDate()}`;
      return `<div class="ab-col" tabindex="0" data-point="${esc(JSON.stringify([date.mdw(d.day), `本人の時間 ${long(d.seconds)}`, `割り込み ${d.backs}回（${d.backs * BACK / 60}分）`, `送信 ${d.n}回`]))}">
        <div class="ab-stack">${d.backs ? `<i class="s2" style="height:${(d.backs * BACK / top) * 100}%"></i>` : ""}${d.seconds ? `<i class="s1" style="height:${(d.seconds / top) * 100}%"></i>` : ""}</div>
        <small>${(days.length - 1 - i) % step ? "" : name}</small></div>`;
    }).join("")}</div>`;
  }

  function sum(S) {
    const s = S.stats.spans[S.span], a = s.now, b = s.before.n ? s.before : null, per = (x) => x.backs / x.n;
    const most = Math.max(...s.chats.map((c) => c.burden));
    return `${found(S)}<div class="ds-kpis">
      ${kpi("1回の負担（平均）", time(a.burden), change(a.burden, b?.burden, 1, time))}
      ${kpi("割り込み", `${a.backs}回`, change(per(a) * 100, b && per(b) * 100, 0.1, (v) => `100回あたり ${v.toFixed(1)}回`))}
      ${kpi("本人の時間（合計）", long(a.total), `記録のある ${a.days}日の平均 ${long(a.total / a.days)}`)}
      ${kpi("測れた送信", `${a.n}回`, `AI の実行 ${a.runs}回のうち ${pct(a.n, a.runs)}%`)}
    </div>
    <div class="ds-card"><h2 class="ds-h">日ごとの負担</h2>
      <div class="ab-keys"><span class="ab-key s1">本人の時間</span><span class="ab-key s2">割り込み（1回を2分として）</span></div>
      ${daily(s.daily)}</div>
    <div class="ab-two">
      <div class="ds-card"><h2 class="ds-h">1回の負担の中身</h2><div class="ab-rows">${parts(a)}</div></div>
      <div class="ds-card"><h2 class="ds-h">AI の実行の長さと割り込み</h2><p class="ab-note">呼び戻された送信の割合</p>
        <div class="ab-rows">${s.lengths.map((x) => row(esc(x.name), `送信 ${x.n}回`, pct(x.called, x.n), `${x.n ? `${pct(x.called, x.n)}%` : "—"}`, `${x.called}回`, "s2")).join("")}</div></div>
    </div>
    <div class="ds-card"><h2 class="ds-h">負担の大きい会話</h2>
      <div class="ab-rows">${s.chats.map((c) => row(esc(c.title), `${c.models.map((m) => esc(m)).join("・")}・送信 ${c.n}回`, (c.burden / most) * 100, long(c.burden), `割り込み ${c.backs}回`)).join("")}</div></div>
    ${ahead(S)}`;
  }
  // The few things worth acting on, each with the screen that shows why.
  function found(S) {
    const s = S.stats.spans[S.span], a = s.now, top = L.tail(S.rows()), out = [];
    const [part, value] = [["返事を読む時間", a.read], ["依頼を書く時間", a.compose], ["割り込み", (a.backs * BACK) / a.n]].sort((x, y) => y[1] - x[1])[0];
    out.push([`負担の${pct(value, a.burden)}%は${part}`, "trial", "減らす実験をする"]);
    if (top && a.n >= 10) out.push([`重いほうから1割の送信が、負担全体の${Math.round(top.share * 100)}%`, "pattern", "偏りを見る"]);
    const long = s.lengths.filter((x) => x.n >= 10).sort((x, y) => y.called / y.n - x.called / x.n)[0];
    if (long?.called) out.push([`AI の実行が「${long.name}」の送信は、${pct(long.called, long.n)}%で呼び戻された`, "pattern", "長さとの関係を見る"]);
    return `<div class="ds-card"><h2 class="ds-h">気づき</h2><div class="ab-found">${out.map(([text, tab, go]) => `<div><p>${text}</p><button type="button" class="ds-btn sm ghost" data-go="${tab}">${go}</button></div>`).join("")}</div>
      ${a.n < 30 ? `<p class="ab-note">測れた送信が30回未満なので、まだ傾向とは言えません</p>` : a.days < 7 ? `<p class="ab-note">まだ${a.days}日分の記録です</p>` : ""}</div>`;
  }
  // What becomes possible with more records, and what no amount of waiting will bring.
  function ahead(S) {
    const s = S.stats.spans[S.span], second = s.models.map((m) => m.chats).sort((x, y) => y - x)[1] || 0, answers = Object.keys(L.ASK).reduce((n, k) => n + Math.min(3, (S.prefs[k] || []).length), 0);
    const rows = [["モデルの優劣", second, L.MIN_CHATS, "会話", "2番目に多く使ったモデル"], ["同じ種類の仕事どうしの比較", s.work.even.state === "ok" ? L.MIN_CHATS : s.work.even.chats?.[1] || 0, L.MIN_CHATS, "会話", "種類の分かる依頼"], ["曜日と時間帯の傾向", s.now.days, 14, "日", "記録のある日"], ["本人の好みに合う重み", answers, 9, "問", "報酬関数の質問への答え"], ["測り方の合否", Object.keys(S.checks).length, 10, "件", "ストップウォッチの実測"]];
    return `<div class="ds-card"><h2 class="ds-h">次に分かるようになること</h2><div class="ab-rows">
      ${rows.map(([name, have, need, unit, note]) => row(name, note, (have / need) * 100, have >= need ? "そろった" : `${have}/${need}${unit}`, "", "s3")).join("")}
      ${row("「別の AI を選んでいたら」の推定", "一部の依頼で AI を無作為に選ぶ実験が必要", 0, "未対応", "")}</div></div>`;
  }
  const row = (name, note, width, value, sub, kind = "s1") => `<div class="ab-row ${kind}"><div class="ab-name">${name}<small>${note}</small></div><div class="ab-bar">${width ? `<i style="width:${Math.min(100, width)}%"></i>` : ""}</div><div class="n"><b>${value}</b><small>${sub}</small></div></div>`;
  function parts(a) {
    const back = (a.backs * BACK) / a.n;
    return [["返事を読む・確かめる", a.read], ["依頼を書く", a.compose], ["割り込み", back], ["画面の外の作業", a.outside]]
      .map(([name, v]) => row(name, `全体の ${pct(v, a.burden)}%`, (v / a.burden) * 100, time(v), "", name === "割り込み" ? "s2" : "s1")).join("");
  }

  const range = (m, top) => `<div class="ab-range${m.low == null ? " few" : ""}">${m.low == null ? "" : `<i style="left:${(m.low / top) * 100}%;width:${((m.high - m.low) / top) * 100}%"></i>`}<b style="left:${(m.mean / top) * 100}%"></b></div>
    <div class="n"><b>${time(m.mean)}</b><small>${m.low == null ? "件数が不足" : `${time(m.low)}〜${time(m.high)}`}</small></div>`;

  function compare(S) {
    const s = S.stats.spans[S.span], v = s.verdict, top = Math.max(...s.models.map((m) => m.high || m.mean)) * 1.04;
    const head = v ? (v.clear ? `${model(...v.best)} のほうが ${time(v.diff)} 軽い` : `${model(...v.best)} と ${model(...v.next)} の差は、まだ分からない`) : "まだ比べられません";
    const why = v ? `${model(...v.best)} と ${model(...v.next)} の差は ${time(v.diff)}。95%の範囲は ${signed(v.low)}〜${signed(v.high)}${v.clear ? "" : "で、逆の可能性が残ります"}`
      : "8つ以上の会話で使ったモデルが、2つ必要です";
    return `<div class="ds-card"><h2 class="ds-h">${head}</h2><p>${why}</p>
        <p class="ab-note">難しい仕事を強いモデルに頼んでいると、そのモデルの負担は重く出ます。種類をそろえた比較は「仕事」にあります。</p></div>
      ${chance(s.models)}
      <div class="ds-card"><h2 class="ds-h">モデルごとの1回の負担</h2>
        <div class="ab-rows">${s.models.map((m) => `<div class="ab-row ab-model" tabindex="0" data-point="${esc(JSON.stringify([m.model || m.agent, m.low == null ? "会話が8つ未満で、範囲を出せません" : `95%の範囲 ${time(m.low)}〜${time(m.high)}`, `本人の時間 ${time(m.seconds)}`, `割り込み 100回あたり ${(m.backs * 100).toFixed(1)}回`]))}">
          <div class="ab-name">${model(m.agent, m.model)}<small>送信 ${m.n}回・会話 ${m.chats}件${m.usd == null ? "" : `・代金 ${usd(m.usd)}/回`}</small></div>
          ${range(m, top)}</div>`).join("")}</div></div>
      ${tradeoff(s.models)}
      <div class="ds-card"><h2 class="ds-h">差を見分けるのに必要な会話の数</h2>${s.needed ? `<div class="ab-scroll"><table class="ds-table"><thead><tr><th>1回の負担の差</th><th class="n">1つの AI あたり</th></tr></thead><tbody>
        ${s.needed.map((x) => `<tr><td>${time(x.gap)}</td><td class="n">${x.chats.toLocaleString()}件</td></tr>`).join("")}</tbody></table></div>
        <p class="ab-note">いまのばらつきから計算した目安です</p>` : `<p>会話が8つたまると計算できます</p>`}</div>`;
  }
  function chance(models) {
    const all = L.chances(models, L.START);
    if (!all) return "";
    return `<div class="ds-card"><h2 class="ds-h">最も軽いモデルである確率</h2><div class="ab-rows">${all.map((m) => row(model(m.agent, m.model), "", m.p * 100, `${Math.round(m.p * 100)}%`, "")).join("")}</div>
      <p class="ab-note">会話を選び直して2,000回比べた割合です。会話が${L.MIN_CHATS}件未満のモデルは入れていません</p></div>`;
  }
  // Burden against dollars. Labels move apart when dots are close, so every model keeps its name.
  function tradeoff(models) {
    const all = L.frontier(models);
    if (all.length < 2) return "";
    const H = 260, X = Math.max(...all.map((m) => m.usd)) * 1.1, Y = Math.max(...all.map((m) => m.mean)) * 1.15, x = (m) => (m.usd / X) * 100, y = (m) => H - (m.mean / Y) * H;
    let last = -99;
    const at = new Map([...all].sort((a, b) => y(a) - y(b)).map((m) => [m, (last = Math.max(y(m), last + 17))]));
    return `<div class="ds-card"><h2 class="ds-h">負担と代金のつり合い</h2><p>左下ほど、手間も代金も少ないモデルです</p>
      <div class="ab-keys"><span class="ab-key s1">ほかに両方で勝るモデルがない</span><span class="ab-key none">両方で勝るモデルがある</span>${all.some((m) => m.few) ? `<span class="ab-key few">会話が${L.MIN_CHATS}件未満（参考）</span>` : ""}</div>
      <div class="ab-plot" style="height:${H}px"><span class="ab-y">${time(Y)}</span><span class="ab-axis">1回の負担</span>
        ${all.map((m) => `<b class="ab-dot big ${m.few ? "few" : m.front ? "s1" : "none"}" style="left:${x(m)}%;top:${y(m)}px" ${point(m.model || m.agent, `1回の負担 ${time(m.mean)}`, `代金 ${usd(m.usd)}/回`, `会話 ${m.chats}件${m.few ? "（少ないため参考）" : ""}`)}></b>
          <span class="ab-tag" style="top:${at.get(m)}px;${x(m) > 60 ? `right:${100 - x(m)}%;margin-right:11px` : `left:${x(m)}%;margin-left:11px`}">${esc(short(m.model) || m.agent)}</span>`).join("")}</div>
      <div class="ab-x"><span>$0</span><span>1回の代金</span><span>${usd(X)}</span></div></div>`;
  }
  const signed = (s) => (s < 0 ? `−${time(-s)}` : time(s));

  const records = (S) => method(S) + turns(S);
  function turns(S) {
    const list = S.stats.turns.slice(0, S.shown);
    return `<div class="ds-card"><h2 class="ds-h">送信の記録</h2><div class="ab-turns">${list.map((t) => {
      const at = new Date(t.at * 1000), c = S.checks[t.job], hm = `${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`;
      const state = t.voice ? "音声のため対象外" : t.ran == null ? "実行中" : "画面で見ていない";
      return `<div class="ab-turn"><div class="ab-name">${LabWork.open(t)}<small>${esc(date.mdw(date.iso(at)))} ${hm}・${model(t.agent, t.model)}${t.ran == null ? "" : `・AI の実行 ${t.ran < 60 ? time(t.ran) : long(t.ran)}`}${t.usd == null ? "" : `・代金 ${usd(t.usd)}`}${LabWork.says(t) ? `・${LabWork.says(t)}` : ""}</small></div>
        <div class="n">${t.ok ? `<b>${time(t.read + t.compose)}</b><small>割り込み ${t.backs}回</small>` : `<small>${state}</small>`}</div>
        ${t.ok ? `<button type="button" class="ds-btn sm ghost" data-check="${esc(t.job)}">${c ? `実測 ${time(c.real)}` : "実測を入れる"}</button>` : "<span></span>"}</div>`;
    }).join("")}</div>${S.stats.turns.length > S.shown ? `<div class="ds-bar"><button type="button" class="ds-btn sm" data-more>もっと見る</button></div>` : ""}</div>`;
  }

  function method(S) {
    const r = S.stats.spans[S.span].rules, all = Object.values(S.checks), gaps = all.map((c) => Math.abs(c.measured - c.real)).sort((a, b) => a - b);
    const mid = gaps.length ? (gaps[(gaps.length - 1) >> 1] + gaps[gaps.length >> 1]) / 2 : null, same = all.filter((c) => c.measured_backs === c.backs).length;
    const pass = all.length >= 10 && mid <= 10 && same / all.length >= 0.9;
    const base = r.caps[1].mean;
    return `<div class="ds-card"><h2 class="ds-h">ストップウォッチとの照合</h2>
        <p>${all.length < 10 ? `${all.length}/10件。下の「送信の記録」で実測を入れると、ここに結果が出ます` : pass ? "測り方は合っています" : "ずれが大きいので、基準の見直しが必要です"}</p>
        ${all.length ? `<div class="ab-scroll"><table class="ds-table"><thead><tr><th></th><th class="n">結果</th><th class="n">合格の目安</th></tr></thead><tbody>
          <tr><td>秒数のずれ（中央値）</td><td class="n">${time(mid)}</td><td class="n">10秒以内</td></tr>
          <tr><td>割り込みの回数の一致</td><td class="n">${same}/${all.length}件</td><td class="n">10件中9件以上</td></tr></tbody></table></div>` : ""}</div>
      <div class="ab-two">
        <div class="ds-card"><h2 class="ds-h">操作が止まってから数える長さ</h2><div class="ab-scroll"><table class="ds-table"><thead><tr><th>基準</th><th class="n">1回の時間</th><th class="n">いまとの差</th></tr></thead><tbody>
          ${r.caps.map((c) => `<tr><td>${c.cap}秒まで${c.cap === 60 ? "（いま）" : ""}</td><td class="n">${time(c.mean)}</td><td class="n">${c.cap === 60 ? "—" : `${c.mean > base ? "＋" : "−"}${time(Math.abs(c.mean - base))}`}</td></tr>`).join("")}</tbody></table></div></div>
        <div class="ds-card"><h2 class="ds-h">割り込みと数える離席の長さ</h2><div class="ab-scroll"><table class="ds-table"><thead><tr><th>基準</th><th class="n">割り込み</th></tr></thead><tbody>
          ${r.aways.map((x) => `<tr><td>${x.min}分から${x.min === 2 ? "（いま）" : ""}</td><td class="n">${x.backs}回</td></tr>`).join("")}
          <tr><td>数えていない移動（別の会話・短い離席から）</td><td class="n">${r.near}回</td></tr></tbody></table></div></div>
      </div>
      <div class="ds-card"><h2 class="ds-h">画面の外の作業</h2><p>${r.asked}回聞いて ${r.answered}回答え、うち ${r.outside_yes}回で作業がありました</p></div>`;
  }
  return { sum, compare, records, range, row, point, model, short, signed, time, long, usd };
})();
