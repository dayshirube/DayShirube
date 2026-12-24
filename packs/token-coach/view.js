// HTML for each tab. No storage access here.
const CoachView = (() => {
  const { esc, date } = DSUI, C = Coach;
  const SERIES = { "Claude Code": 1, Codex: 2 };
  const slot = (ai) => SERIES[ai] || 3;
  const bar = (v, max) => `<span class="ds-track"><i style="width:${max ? Math.max(v / max * 100, 1) : 0}%"></i></span>`;
  const delta = (now, prev) => {
    if (now == null || !prev) return `<small>前の期間の記録なし</small>`;
    const r = (now - prev) / prev;
    return Math.abs(r) < .01 ? `<small>前と同じ</small>` : `<small>前より ${r > 0 ? "＋" : "−"}${Math.abs(r * 100).toFixed(0)}%</small>`;
  };
  const kpi = (label, value, d) => `<div class="ds-kpi"><span>${label}</span><b>${value}</b>${d}</div>`;

  function why(w) {
    if (!w) return "";
    const max = Math.max(...w.parts.map((p) => Math.abs(p.value)), 1), sign = (v) => Math.abs(v) < .5 ? "$0" : `${v > 0 ? "＋" : "−"}${C.usd(Math.abs(v))}`;
    return `<section class="ds-card"><h3 class="ds-h">${Math.abs(w.diff) < .5 ? "前の期間とほぼ同じです" : `前の期間から ${sign(w.diff)}。どこで${w.diff >= 0 ? "増えた" : "減った"}か`}</h3><div class="tc-why">${w.parts.map((p) => `
      <div class="tc-why-row"><span>${p.label}<small>${esc(p.was)} → ${esc(p.is)}</small></span>
      <span class="tc-axis"><i class="${p.value >= 0 ? "up" : "down"}" style="width:${Math.abs(p.value) / max * 50}%"></i></span><b>${sign(p.value)}</b></div>`).join("")}</div></section>`;
  }

  function days(rows, span) {
    const list = []; for (let d = span.from; d <= date.today(); d = date.addDays(d, 1)) list.push(d);
    const ais = [...new Set(rows.map((r) => r.ai))].filter((a) => rows.some((r) => r.ai === a && r.cost >= .5)).sort((a, b) => slot(a) - slot(b));
    const at = Object.fromEntries(list.map((d) => [d, Object.fromEntries(rows.filter((r) => r.d === d).map((r) => [r.ai, r]))]));
    const total = (d) => ais.reduce((a, x) => a + (at[d][x]?.cost || 0), 0), max = Math.max(...list.map(total), 1);
    const step = Math.ceil(list.length / 7), short = (d) => `${+d.slice(5, 7)}/${+d.slice(8)}`;
    return `<section class="ds-card"><div class="ds-bar"><h3 class="ds-h">日ごとの代金</h3><span class="ds-spacer"></span>
      ${ais.length > 1 ? ais.map((a) => `<span class="tc-key s${slot(a)}">${esc(a)}</span>`).join("") : ""}</div>
      <div class="tc-chart" role="img" aria-label="日ごとの代金。最大は${C.usd(max)}。数字は下の表にあります"><span class="tc-max">${C.usd(max)}</span>${list.map((d, i) => `
        <div class="tc-col" tabindex="0" data-tip="${esc(`${date.mdw(d)}${d === date.today() ? "（途中）" : ""}|${ais.map((a) => `${a} ${C.usd(at[d][a]?.cost || 0)}・${at[d][a]?.turns || 0}往復`).join("\n")}`)}">
        <div class="tc-stack${d === date.today() ? " part" : ""}">${ais.map((a) => { const v = at[d][a]?.cost || 0; return v ? `<i class="s${slot(a)}" style="height:${v / max * 100}%"></i>` : ""; }).reverse().join("")}</div>
        <small>${(list.length - 1 - i) % step === 0 ? short(d) : ""}</small></div>`).join("")}</div>
      <details class="tc-more"><summary>表で見る</summary><div class="tc-scroll"><table class="ds-table"><thead><tr><th>日</th>${ais.map((a) => `<th class="n">${esc(a)}</th>`).join("")}<th class="n">往復</th></tr></thead><tbody>
      ${[...list].reverse().map((d) => `<tr><td>${esc(date.mdw(d))}</td>${ais.map((a) => `<td class="n">${C.usd(at[d][a]?.cost || 0)}</td>`).join("")}<td class="n">${ais.reduce((n, a) => n + (at[d][a]?.turns || 0), 0)}</td></tr>`).join("")}</tbody></table></div></details></section>`;
  }

  const rank = (items, note) => {
    const max = Math.max(...items.map((x) => x.cost), 1);
    return items.length ? `<div class="tc-rank">${items.slice(0, 8).map((x) => `<div><span class="tc-name" title="${esc(x.name)}">${esc(x.name)}<small>${note(x)}</small></span>${bar(x.cost, max)}<b>${C.usd(x.cost)}</b></div>`).join("")}</div>` : `<div class="ds-empty-line">この期間の記録はありません</div>`;
  };

  function now(s) {
    const cur = C.range(s.span), old = C.range(s.span, 1), rows = s.days.filter((r) => C.inside(r, { from: cur.from, to: date.today() }, s.ai));
    const a = C.sum(s.days.filter((r) => C.inside(r, cur, s.ai))), b = C.sum(s.days.filter((r) => C.inside(r, old, s.ai)));
    if (!a.calls && !rows.length) return DSUI.empty({ title: "この期間の記録はありません", body: "期間か AI を変えてください" });
    const m = (k) => { const v = C.ratio(a, k); return kpi(C.MEASURES[k].label, v == null ? "—" : C.MEASURES[k].fmt(v), delta(v, C.ratio(b, k))); };
    return `<div class="ds-kpis">${kpi("代金の目安", C.usd(a.cost || 0), delta(a.cost || 0, b.cost))}${m("turn")}${m("steps")}${m("ctx")}</div>
      <p class="ds-muted tc-note">${esc(date.mdw(cur.from))}〜${esc(date.mdw(cur.to))}と、その前の${s.span}日を比べています。代金は API の単価で計算した目安で、プランの請求額ではありません。</p>
      ${why(C.why(a, b))}${days(rows, cur)}
      <section class="ds-card"><div class="ds-bar"><h3 class="ds-h">何に使ったか</h3><span class="ds-spacer"></span><div id="by"></div></div><div id="rank">${breakdown(s)}</div></section>
      <section class="ds-card"><h3 class="ds-h">代金の大きい会話</h3>${talks(s, cur)}</section>`;
  }
  function breakdown(s) {
    const cur = C.range(s.span);
    if (s.by === "folder") return rank(C.group(s.latest.folders.filter((r) => C.inside(r, cur)), "f", ["cost"]), () => "") + (s.ai ? `<p class="ds-muted tc-note">フォルダは、すべての AI の合計です。</p>` : "");
    if (s.by === "tool") return rank(C.group(s.latest.tools.filter((r) => C.inside(r, cur, s.ai)), "t", ["cost", "n", "tok"]), (x) => `${x.n.toLocaleString()}回・${C.tok(x.tok)}トークン`) + `<p class="ds-muted tc-note">読み込んだ結果と、それを会話の終わりまで持ち運んだ分です。</p>`;
    return rank(C.group(s.latest.models.filter((r) => C.inside(r, cur, s.ai)), "m", ["cost", "calls"]).map((x) => ({ ...x, name: C.model(x.name) })), (x) => `${x.calls.toLocaleString()}手`);
  }
  function talks(s, cur) {
    const list = s.latest.sessions.filter((x) => x.to >= cur.from && (!s.ai || x.ai === s.ai)).slice(0, 10);
    if (!list.length) return `<div class="ds-empty-line">この期間の会話はありません</div>`;
    return `<div class="tc-talks">${list.map((x) => { const tags = [["long", "長い"], ["rebuild", "作り直し"], ["big", "大きな出力"]].filter(([k]) => x[k] >= Math.max(1, x.cost * .08));
      return `<${x.steps ? `button type="button" data-open="${esc(x.id)}"` : "div"} class="tc-talk"><span class="tc-name"><b>${esc(x.title || "名前のない会話")}</b><small>${esc(x.ai)}・${esc(x.folder)}・${esc(date.mdw(x.to))}・${x.turns}往復 ${x.calls.toLocaleString()}手・最大${C.tok(x.max)}</small></span>
      <span class="tc-tags">${tags.map(([k, l]) => `<span class="ds-tag">${l} ${C.usd(x[k])}</span>`).join("")}</span><b>${C.usd(x.cost)}</b></${x.steps ? "button" : "div"}>`; }).join("")}</div>
      <p class="ds-muted tc-note">押すと、1手ごとの流れが開きます。金額は会話全体の合計で、期間の前に使った分も入ります。</p>`;
  }

  function review(s) {
    const cur = C.range(s.span), a = C.sum(s.days.filter((r) => C.inside(r, cur, s.ai))), b = C.sum(s.days.filter((r) => C.inside(r, C.range(s.span, 1), s.ai)));
    const list = C.FINDINGS.map((f) => ({ ...f, value: a[f.key] || 0, label: f.label || C.MEASURES[f.measure].label })).filter((f) => f.value >= .5).sort((x, y) => y.value - x.value);
    if (!list.length) return DSUI.empty({ title: "見直すところは見つかりませんでした", body: "期間か AI を変えると、別の傾向が見えることがあります" });
    return `<p class="ds-muted tc-note">その使い方に関わった代金です。全部は減らせず、同じ代金が2つに入ることもあります。</p>${list.map((f) => {
      const share = f.value / a.cost * 100, was = b.cost ? (b[f.key] || 0) / b.cost * 100 : null;
      const plan = s.plans.find((p) => p.measure === f.measure && p.state === "trying" && (!p.ai || !s.ai || p.ai === s.ai));
      return `<section class="ds-card tc-find"><div class="tc-find-h"><h3 class="ds-h">${esc(f.label)}</h3><b>${C.usd(f.value)}</b></div>
        <div class="tc-share">${bar(share, 100)}<small>全体の${C.pct(share)}${was == null ? "" : `（前は${C.pct(was)}）`}</small></div>
        <p>${esc(f.what)}</p><div class="tc-do"><span><small>試せること</small>${esc(f.how)}</span>${plan ? `<button type="button" class="ds-btn sm ghost" data-go="try">試しています</button>` : `<button type="button" class="ds-btn sm" data-try="${f.key}">試す</button>`}</div></section>`; }).join("")}`;
  }

  function result(p, r) {
    const m = C.MEASURES[p.measure];
    if (!r) return `<p class="ds-muted tc-note">次の集計で、始める前と比べます。</p>`;
    const v = C.VERDICTS[r.verdict], val = (x) => x == null ? "—" : m.fmt(x);
    return `<p class="tc-meta">${esc(m.label)}${m.fmt === C.pct ? "（代金に占める割合）" : ""}</p><div class="tc-result"><span><small>始める前</small><b>${val(r.before)}</b></span><i aria-hidden="true">→</i><span><small>始めた後</small><b>${val(r.after)}</b></span>
      <span class="tc-verdict ${v.cls}">${v.label}${r.change != null && r.verdict !== "same" ? ` ${Math.abs(r.change * 100).toFixed(0)}%` : ""}</span></div>
      <p class="ds-muted tc-note">始めた後の${r.days}日 ${r.turns}往復${r.verdict === "wait" ? "（3日・30往復から判定）" : ""}${r.also?.length ? `<br>近い時期に「${esc(r.also[0])}」も始めたので、どちらの効果かは分けられません。` : ""}</p>`;
  }
  const card = (p, r, buttons) => `<section class="ds-card tc-plan"><div class="tc-find-h"><h3 class="ds-h">${esc(p.title)}</h3>${DSUI.iconButton("edit", "直す", { data: { edit: p.id } })}</div>
    <p class="tc-meta">${esc(p.ai || "すべての AI")}${p.start ? `・${esc(date.mdw(p.start))}から` : ""}</p>${p.why ? `<p>${esc(p.why)}</p>` : ""}${p.how ? `<p class="tc-how">${esc(p.how)}</p>` : ""}
    ${p.state === "idea" ? "" : result(p, r)}${p.applied ? `<p class="tc-meta">入れた場所: ${esc(p.applied)}</p>` : ""}${p.learned ? `<p class="tc-learned">${esc(p.learned)}</p>` : ""}${buttons ? `<div class="tc-buttons">${buttons}</div>` : ""}</section>`;

  function trying(s) {
    const pick = (st) => s.plans.filter((p) => p.state === st), on = pick("trying"), ideas = pick("idea");
    if (!on.length && !ideas.length) return DSUI.empty({ title: "まだ試していません", body: "「見直し」から選ぶか、AI に案を出してもらいます", button: { label: "見直しを開く", data: { go: "review" } } });
    return `${on.length ? `<h2 class="tc-sec">試している</h2>${on.map((p) => card(p, s.latest.plans?.[p.id], `<button type="button" class="ds-btn sm" data-state="kept" data-id="${esc(p.id)}">続ける</button><button type="button" class="ds-btn sm ghost" data-state="dropped" data-id="${esc(p.id)}">やめる</button>`)).join("")}` : ""}
      ${ideas.length ? `<h2 class="tc-sec">案</h2>${ideas.map((p) => card(p, null, `<button type="button" class="ds-btn sm primary" data-apply="${esc(p.id)}">AI に入れてもらう</button><button type="button" class="ds-btn sm ghost" data-state="trying" data-id="${esc(p.id)}">自分で始めた</button>`)).join("")}` : ""}`;
  }
  function learned(s) {
    const kept = s.plans.filter((p) => p.state === "kept"), dropped = s.plans.filter((p) => p.state === "dropped");
    if (!kept.length && !dropped.length) return DSUI.empty({ title: "学びはまだありません", body: "試したことを「続ける」か「やめる」にすると、効果と一緒にここに残ります" });
    return `${kept.length ? `<h2 class="tc-sec">続ける使い方</h2>${kept.map((p) => card(p, s.latest.plans?.[p.id], "")).join("")}` : ""}${dropped.length ? `<h2 class="tc-sec">やめたこと</h2>${dropped.map((p) => card(p, s.latest.plans?.[p.id], "")).join("")}` : ""}`;
  }
  return { now, breakdown, review, trying, learned };
})();
