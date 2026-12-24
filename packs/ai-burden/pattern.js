// The pattern tab: where the burden gathers - in few turns, in long runs, at certain hours - and how the day was cut up.
const LabPattern = (() => {
  const { esc, date } = DSUI, V = BurdenView, L = LabStats;
  const BINS = [[30, "〜30秒"], [60, "〜1分"], [120, "〜2分"], [240, "〜4分"], [480, "〜8分"], [960, "〜16分"], [Infinity, "16分〜"]];

  const draw = (S) => { const rows = S.rows(); return `${share(rows)}${length(rows, S)}${hours(rows)}${blocks(S)}`; };

  function share(rows) {
    const all = rows.reduce((a, r) => a + L.cost(r), 0), top = L.tail(rows);
    let low = 0;
    const bins = BINS.map(([high, name]) => { const got = rows.filter((r) => L.cost(r) >= low && L.cost(r) < high); low = high; return { name, n: got.length, turns: got.length / rows.length, burden: all ? got.reduce((a, r) => a + L.cost(r), 0) / all : 0 }; });
    const max = Math.max(...bins.flatMap((b) => [b.turns, b.burden]));
    return `<div class="ds-card"><h2 class="ds-h">重いほうから1割の送信が、負担全体の${Math.round((top?.share || 0) * 100)}%</h2>
      <div class="ab-keys"><span class="ab-key s1">送信の割合</span><span class="ab-key s2">負担の割合</span></div>
      <div class="ab-pairs"><span class="ab-max">${Math.round(max * 100)}%</span>${bins.map((b) => `<div ${V.point(`1回の負担 ${b.name}`, `送信 ${b.n}回（${Math.round(b.turns * 100)}%）`, `負担の${Math.round(b.burden * 100)}%`)}><div>${[["s1", b.turns], ["s2", b.burden]].map(([c, v]) => `<i class="${c}" style="height:${(v / max) * 100}%"></i>`).join("")}</div><small>${b.name}</small></div>`).join("")}</div></div>`;
  }

  // Both axes are logarithmic: runs last from seconds to hours.
  const XT = [[10, "10秒"], [60, "1分"], [300, "5分"], [1800, "30分"], [7200, "2時間"]], YT = [[10, "10秒"], [60, "1分"], [300, "5分"], [1800, "30分"]];
  function length(rows, S) {
    const span = (v, a, z) => Math.min(100, Math.max(0, (Math.log(Math.max(a, v) / a) / Math.log(z / a)) * 100)), x = (v) => span(v, 5, 14400), y = (v) => 100 - span(v, 5, 3600);
    const r = L.relatedRange(rows, (t) => t[3], L.seconds), shown = rows.slice(-600);
    const word = r.rho == null ? "" : r.low == null ? "会話が少ないため、関係はまだ言えません" : r.low > 0 ? "AI の実行が長いほど、本人の時間も長い傾向があります" : r.high < 0 ? "AI の実行が長いほど、本人の時間は短い傾向があります" : "実行の長さと本人の時間の関係は、まだ分かりません";
    return `<div class="ds-card"><h2 class="ds-h">AI の実行の長さと本人の時間</h2><p>${word}</p>
      <div class="ab-keys"><span class="ab-key s1">呼び戻しなし</span><span class="ab-key s2">呼び戻された</span></div>
      <div class="ab-plot grid" style="height:260px"><span class="ab-axis">本人の時間</span>${YT.map(([v, t]) => `<em style="top:${y(v)}%"><small>${t}</small></em>`).join("")}
        ${shown.map((t) => `<b class="ab-dot ${t[7] ? "s2" : "s1"}" style="left:${x(t[3])}%;top:${y(L.seconds(t))}%" ${V.point(S.points.models[t[1]][1] || S.points.models[t[1]][0] || "不明", `AI の実行 ${V.time(t[3])}`, `本人の時間 ${V.time(L.seconds(t))}`, `割り込み ${t[7]}回`)}></b>`).join("")}</div>
      <div class="ab-ticks">${XT.map(([v, t]) => `<small style="left:${x(v)}%">${t}</small>`).join("")}</div>
      <p class="ab-note">横は AI の実行の長さ。目盛りは等間隔ではありません${r.rho == null ? "" : `。順位相関 ${r.rho.toFixed(2)}${r.low == null ? "" : `（95%の範囲 ${r.low.toFixed(2)}〜${r.high.toFixed(2)}）`}`}</p></div>`;
  }

  function hours(rows) {
    const cells = new Map();
    for (const r of rows) { const d = new Date(r[0] * 1000), k = `${d.getDay()}/${Math.floor(d.getHours() / 3)}`; (cells.get(k) || cells.set(k, []).get(k)).push(r); }
    const mean = (v) => v.reduce((a, r) => a + L.cost(r), 0) / v.length, max = Math.max(...[...cells.values()].map(mean));
    return `<div class="ds-card"><h2 class="ds-h">曜日と時間帯ごとの1回の負担</h2>
      <div class="ab-scroll"><table class="ab-map"><thead><tr><th></th>${Array.from({ length: 8 }, (_, i) => `<th>${i * 3}時〜</th>`).join("")}</tr></thead><tbody>
      ${[..."日月火水木金土"].map((day, d) => `<tr><th>${day}</th>${Array.from({ length: 8 }, (_, h) => { const v = cells.get(`${d}/${h}`); return v ? `<td class="heat" style="--p:${Math.round(8 + (mean(v) / max) * 47)}%" ${V.point(`${day}曜 ${h * 3}時〜${h * 3 + 3}時`, `1回の負担 ${V.time(mean(v))}`, `送信 ${v.length}回`, `割り込み ${v.reduce((a, r) => a + r[7], 0)}回`)}>${mean(v) >= 60 ? `${Math.round(mean(v) / 60)}分` : V.time(mean(v))}</td>` : `<td class="off"></td>`; }).join("")}</tr>`).join("")}</tbody></table></div>
      <p class="ab-note">濃いほど1回の負担が重い時間帯です</p></div>`;
  }

  const hm = (s) => `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, "0")}`;
  function blocks(S) {
    const days = (S.stats.free || []).filter((f) => f.day >= S.stats.spans[S.span].daily[0].day);
    if (!days.length) return `<div class="ds-card"><h2 class="ds-h">まとまった時間</h2><p>記録はこれからたまります</p></div>`;
    const shown = days.slice(-14).reverse(), avg = (f) => days.reduce((a, d) => a + f(d), 0) / days.length;
    const from = Math.min(8, ...shown.map((d) => Math.floor(d.busy[0][0] / 3600))) * 3600, to = Math.max(20, ...shown.map((d) => Math.ceil(d.busy.at(-1)[1] / 3600))) * 3600, x = (s) => ((s - from) / (to - from)) * 100;
    return `<div class="ds-card"><h2 class="ds-h">まとまった時間</h2>
      <p>20分以上チャットを使わなかった区間は、1日平均 ${avg((d) => d.blocks).toFixed(1)}個。加点は平均 ${avg((d) => d.points).toFixed(1)}点</p>
      <div class="ab-keys"><span class="ab-key s1">チャットを使っていた</span><span class="ab-key s3">20分以上のまとまり</span></div>
      <div class="ab-days">${shown.map((d) => { const gaps = d.busy.slice(1).map((b, i) => [d.busy[i][1], b[0]]).filter(([a, b]) => b - a >= 1200);
        return `<div class="ab-day" ${V.point(date.mdw(d.day), `使っていた時間 ${V.long(d.used)}`, `20分以上のまとまり ${d.blocks}個`, `いちばん長い ${V.long(d.longest)}`, `加点 ${d.points}点`)}><small>${esc(date.mdw(d.day))}</small>
          <div class="ab-line">${gaps.map(([a, b]) => `<i class="s3" style="left:${x(a)}%;width:${x(b) - x(a)}%"></i>`).join("")}${d.busy.map(([a, b]) => `<i class="s1" style="left:${x(a)}%;width:${x(b) - x(a)}%"></i>`).join("")}</div><b class="n">${Math.round(d.points)}点</b></div>`; }).join("")}
        <div class="ab-day ab-hours"><span></span><div>${[0, 1, 2, 3, 4].map((i) => `<small>${hm(from + ((to - from) * i) / 4)}</small>`).join("")}</div><span></span></div></div>
      <p class="ab-note">その日に最初と最後に使った間だけを見ます。会議や食事も入ります。20分を超えた分を1分0.5点で数えます</p></div>`;
  }
  return { draw };
})();
