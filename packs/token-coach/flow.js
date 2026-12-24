// The steps of one conversation, and who should do which kind of work.
const CoachFlow = (() => {
  const { esc, date } = DSUI, C = Coach;
  const PARTS = [
    { key: "think", mark: "-", slot: 1, label: "考える・書く", how: "今の AI のまま", what: "書いた手、長く答えた手、どちらとも分けられなかった手です。" },
    { key: "gather", mark: "g", slot: 3, label: "読む・探すだけ", how: "軽い AI に集めてもらい、要点だけ受け取る", what: "ファイル・Web・画像を見て、短く次へ進んだ手です。上位の AI が、会話の全体を読み直しながら1つずつ見ています。" },
    { key: "run", mark: "r", slot: 2, label: "決まった実行", how: "スクリプトでまとめて動かし、失敗だけを AI に見せる", what: "試験・変更の確認・記録・待つなど、AI が動かしただけの手です。" },
  ];
  const partOf = (step) => PARTS.find((p) => p.mark === step[7][0]);   // step[7]: the part, then its flags
  const flags = (step) => step[7].slice(1);
  const FLAGS = { r: "キャッシュの作り直し", b: "大きな出力", c: "会話の圧縮" };
  const money = (v) => C.usd(v, v < 10 ? 2 : 0);
  const cost = (steps) => steps.reduce((a, x) => a + x[5], 0) / 1e4;
  const split = (steps) => PARTS.map((p) => ({ ...p, cost: cost(steps.filter((x) => partOf(x) === p)) }));
  const stack = (parts, total) => `<span class="tc-split" aria-hidden="true">${parts.filter((p) => p.cost > 0).map((p) => `<i class="s${p.slot}" style="flex-grow:${p.cost / total}"></i>`).join("")}</span>`;
  const legend = (parts, total) => `<div class="tc-legend">${parts.map((p) => `<span class="tc-key s${p.slot}">${p.label} ${money(p.cost)}（${(p.cost / total * 100).toFixed(0)}%）</span>`).join("")}</div>`;

  // Requests with the steps that followed them.
  function turns(t) {
    const list = t.turns.map(([at, text], i) => ({ i, at, text, end: t.turns[i + 1]?.[0] ?? Infinity, steps: [] }));
    const before = { i: -1, at: -Infinity, text: "（最初の依頼より前）", end: list[0]?.at ?? Infinity, steps: [] };
    for (const x of t.steps) (list.findLast((q) => x[0] >= q.at) || before).steps.push(x);
    return [before, ...list].filter((q) => q.steps.length).map((q) => ({ ...q, cost: cost(q.steps) }));
  }
  function notes(t, list, total) {
    const out = [], share = (v) => `${(v / total * 100).toFixed(0)}%`, top = [...list].sort((a, b) => b.cost - a.cost)[0], parts = split(t.steps);
    if (list.length > 2 && top.cost >= total * .25) out.push(`「${top.text || "名前のない依頼"}」だけで ${money(top.cost)}（${share(top.cost)}）使いました。`);
    if (parts[1].cost >= total * .3) out.push(`読む・探すだけの手が ${money(parts[1].cost)}（${share(parts[1].cost)}）です。`);
    const late = cost(t.steps.filter((x) => x[2] > 150000));
    if (late >= total * .4) out.push(`会話が15万トークンを超えてからの手が ${money(late)}（${share(late)}）です。`);
    const again = t.steps.filter((x) => flags(x).includes("r"));
    if (again.length && cost(again) >= total * .08) out.push(`キャッシュの作り直しが ${again.length}回あり、その手に ${money(cost(again))} かかりました。`);
    let run = 0, longest = 0;
    for (const x of t.steps) { run = partOf(x) === PARTS[1] ? run + 1 : 0; longest = Math.max(longest, run); }
    if (longest >= 8) out.push(`読む・探すだけの手が、最も長い所で ${longest}手続きました。`);
    return out.slice(0, 4);
  }
  function chart(t) {
    const n = t.steps.length, bins = Math.min(n, innerWidth < 560 ? 60 : 120), size = n / bins, max = Math.max(...t.steps.map((x) => x[2]), 1), starts = new Set();
    for (const [at] of t.turns) { const i = t.steps.findIndex((x) => x[0] >= at); if (i > 0) starts.add(Math.floor(i / size)); }
    const cols = [...Array(bins)].map((_, b) => {
      const from = Math.floor(b * size), xs = t.steps.slice(from, Math.max(from + 1, Math.floor((b + 1) * size))), parts = split(xs), main = [...parts].sort((x, y) => y.cost - x.cost)[0], high = Math.max(...xs.map((x) => x[2]));
      const marks = [...new Set(xs.flatMap((x) => [...flags(x)]))].map((f) => FLAGS[f]), names = [...new Set(xs.map((x) => t.labels[x[6]]))];
      const tip = `${(t.cut || 0) + from + 1}${xs.length > 1 ? `〜${(t.cut || 0) + from + xs.length}` : ""}手目・${money(cost(xs))}\n${C.tok(high)}トークンを読む\n${names.slice(0, 3).join("、")}${names.length > 3 ? " ほか" : ""}${marks.length ? `\n${marks.join("、")}` : ""}`;
      return `<div class="tc-step${starts.has(b) ? " start" : ""}" tabindex="0" data-tip="${esc(tip)}"><i class="s${main.slot}" style="height:${high / max * 100}%"></i></div>`;
    });
    return `<section class="ds-card"><h3 class="ds-h">1手ごとに読んだ量</h3><div class="tc-steps" role="img" aria-label="1手ごとに読んだ量。最大は${C.tok(max)}トークン。内訳は下の依頼ごとの一覧にあります"><span class="tc-max">${C.tok(max)}トークン</span>${cols.join("")}</div>
      <p class="ds-muted tc-note">左から順に進みます。高いほど、その1手で多く読み直しています。縦の線は新しい依頼です。</p></section>`;
  }
  const skills = (t, steps) => [...new Set(steps.filter((x) => t.kinds[x[1]] === "skill").flatMap((x) => t.labels[x[6]].split("＋")))];
  function flow(s) {
    const x = s.open, t = s.trace, total = cost(t.steps) || 1, list = turns(t), parts = split(t.steps), found = notes(t, list, total), used = skills(t, t.steps);
    const shown = s.order === "cost" ? [...list].sort((a, b) => b.cost - a.cost) : list;
    return `<div class="tc-back">${DSUI.iconButton("left", "一覧に戻る", { data: { back: "" } })}</div>
      <div><h2 class="tc-title">${esc(x.title || "名前のない会話")}</h2><p class="tc-meta">${esc(x.ai)}・${esc(C.model(x.model))}・${esc(x.folder)}・${esc(date.mdw(x.to))}</p></div>
      <div class="ds-kpis"><div class="ds-kpi"><span>代金の目安</span><b>${money(x.cost)}</b></div><div class="ds-kpi"><span>依頼と手数</span><b>${x.turns}往復 ${x.calls.toLocaleString()}手</b></div><div class="ds-kpi"><span>最も多く読んだ量</span><b>${C.tok(x.max)}</b></div></div>
      ${t.cut || x.sub >= .01 ? `<p class="ds-muted tc-note">${t.cut ? `長い会話なので、終わりの${t.steps.length.toLocaleString()}手を表示しています。` : ""}${x.sub >= .01 ? `サブエージェントの ${money(x.sub)} は、下の流れに入っていません。` : ""}</p>` : ""}
      <section class="ds-card tc-find"><h3 class="ds-h">何に使ったか</h3>${stack(parts, total)}${legend(parts, total)}${found.length ? `<ul class="tc-notes">${found.map((n) => `<li>${esc(n)}</li>`).join("")}</ul>` : ""}
      ${used.length ? `<div class="tc-tags left"><small>使ったスキル</small>${used.map((k) => `<span class="ds-tag">${esc(k)}</span>`).join("")}</div>` : ""}</section>
      ${chart(t)}
      <section class="ds-card"><div class="ds-bar"><h3 class="ds-h">依頼ごとの流れ</h3><span class="ds-spacer"></span><div id="order"></div></div><div class="tc-turns">${shown.map((q) => `<details data-turn="${q.i}"><summary><span class="tc-name"><b>${esc(q.text || "（文字のない依頼）")}</b><small>${q.steps.length}手${skills(t, q.steps).slice(0, 3).map((k) => `・${esc(k)}`).join("")}</small></span>${stack(split(q.steps), q.cost || 1)}<b>${money(q.cost)}</b></summary><div class="tc-runs"></div></details>`).join("")}</div></section>`;
  }
  // The same work in a row becomes one line, and so does looking around with different tools.
  function runs(s, i) {
    const t = s.trace, q = turns(t).find((x) => x.i === i), out = [];
    for (const x of q?.steps || []) {
      const last = out.at(-1), part = partOf(x), f = flags(x), skill = t.kinds[x[1]] === "skill", name = (skill ? "スキル " : "") + t.labels[x[6]];
      if (last && last.part === part && (last.names.has(name) || (part.key === "gather" && !skill && !last.skill))) { last.names.add(name); last.n++; last.cost += x[5]; last.added += x[3]; last.f += f; } else out.push({ skill, names: new Set([name]), part, n: 1, cost: x[5], added: x[3], f });
    }
    return out.map((r) => `<div><span class="tc-key s${r.part.slot}">${esc([...r.names].slice(0, 3).join("・"))}${r.names.size > 3 ? " ほか" : ""}${r.n > 1 ? ` ×${r.n}` : ""}</span><span class="tc-tags">${[...new Set(r.f)].map((f) => `<span class="ds-tag">${FLAGS[f]}</span>`).join("")}</span><small>${r.added >= 1000 ? `＋${C.tok(r.added)}` : ""}</small><b>${money(r.cost / 1e4)}</b></div>`).join("");
  }

  function share(s) {
    const cur = C.range(s.span), a = C.sum(s.days.filter((r) => C.inside(r, cur, s.ai)));
    if (!a.cost) return DSUI.empty({ title: "この期間の記録はありません", body: "期間か AI を変えてください" });
    const parts = PARTS.map((p) => ({ ...p, cost: p.key === "think" ? a.cost - (a.run || 0) - (a.gather || 0) : a[p.key] || 0 }));
    const rows = new Map();
    for (const r of (s.work?.chores || []).filter((x) => C.inside(x, cur, s.ai))) { const o = rows.get(r.l) || { l: r.l, n: 0, cost: 0, in: new Set() }; o.n += r.n; o.cost += r.cost; r.in.forEach((x) => o.in.add(x)); rows.set(r.l, o); }
    const chores = [...rows.values()].filter((r) => r.in.size >= 3).sort((x, y) => y.cost - x.cost).slice(0, 10);
    const fit = (s.work?.light || []).filter((x) => x.to >= cur.from && (!s.ai || x.ai === s.ai)), sum = (k) => fit.reduce((n, x) => n + x[k], 0);
    return `<section class="ds-card tc-find"><h3 class="ds-h">どんな手に使ったか</h3>${stack(parts, a.cost)}<div class="tc-parts">${parts.map((p) => { const plan = s.plans.find((x) => x.measure === p.key && x.state === "trying");
      return `<div><div class="tc-find-h"><span class="tc-key s${p.slot}">${p.label}</span><b>${C.usd(p.cost)}<small> ${(p.cost / a.cost * 100).toFixed(0)}%</small></b></div><p>${p.what}</p>
      ${p.key === "think" ? "" : `<div class="tc-do"><span><small>任せ方</small>${p.how}</span>${plan ? `<button type="button" class="ds-btn sm ghost" data-go="try">試しています</button>` : `<button type="button" class="ds-btn sm" data-try="${p.key}">試す</button>`}</div>`}</div>`; }).join("")}</div>
      <p class="ds-muted tc-note">コマンドの種類と答えの長さで分けた目安です。中で判断していた手も混ざります。</p></section>
      <section class="ds-card"><h3 class="ds-h">いくつもの会話でくり返す実行</h3>${chores.length ? `<div class="tc-scroll"><table class="ds-table"><thead><tr><th>実行</th><th class="n">回数</th><th class="n">会話</th><th class="n">代金</th></tr></thead><tbody>${chores.map((r) => `<tr><td>${esc(r.l)}</td><td class="n">${r.n.toLocaleString()}</td><td class="n">${r.in.size}</td><td class="n">${money(r.cost)}</td></tr>`).join("")}</tbody></table></div>` : `<div class="ds-empty-line">3つ以上の会話でくり返した実行はありません</div>`}</section>
      <section class="ds-card"><h3 class="ds-h">DayShirube AI の道具で足りた会話</h3>${fit.length ? `<p>${fit.length}件で ${money(sum("cost"))}。同じ量を DayShirube AI で使うと ${money(sum("light"))} の計算です。</p>
      <div class="tc-talks">${fit.slice(0, 8).map((x) => `<div><span class="tc-name"><b>${esc(x.title || "名前のない会話")}</b><small>${esc(x.ai)}・${esc(date.mdw(x.to))}・${x.turns}往復 ${x.calls}手</small></span><span></span><b>${money(x.cost)}</b></div>`).join("")}</div>` : `<div class="ds-empty-line">この期間にはありません</div>`}
      <p class="ds-muted tc-note">読む・書く・タスク・Web 検索だけで終わり、1つの依頼が24手以内の会話です。仕上がりの良し悪しは、ここでは分かりません。</p></section>`;
  }
  return { flow, runs, share, PARTS };
})();
