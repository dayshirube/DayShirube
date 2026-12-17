"use strict";
// Shared cost widgets for every environment: month landing card, daily chart, service breakdown.
const CloudParts = (() => {
  const {esc, yen} = DSUI;
  const fin = n => Number.isFinite(n);
  const fmt = n => fin(n) ? yen(Math.round(n)) : "—";
  const exact = n => fin(n) ? "¥" + n.toLocaleString("ja-JP", {minimumFractionDigits: 0, maximumFractionDigits: 2}) : "—";
  const pct = (n, d) => Math.max(0, Math.min(100, d > 0 ? n / d * 100 : 0)).toFixed(2);

  // parts: [{label, cls, actual, forecast}] — forecast may equal actual (fixed costs) or be null.
  function landing({closed = false, parts, budget = 0, title = "", caption = "", notes = [], compare = ""}) {
    const known = parts.filter(p => fin(p.actual));
    const actual = known.reduce((n, p) => n + p.actual, 0);
    const forecastOk = parts.every(p => fin(p.forecast ?? p.actual));
    const forecast = forecastOk ? parts.reduce((n, p) => n + (p.forecast ?? p.actual), 0) : null;
    const goal = closed ? actual : forecast;
    const scale = Math.max(goal || actual, budget || 0, 1) * 1.04;
    const ratio = budget > 0 && fin(goal) ? goal / budget : null;
    const state = ratio == null ? "" : ratio > 1 ? "bad" : ratio > .8 ? "warn" : "good";
    let left = 0;
    const segs = parts.map(p => {
      const a = fin(p.actual) ? p.actual : 0, f = closed ? a : fin(p.forecast) ? p.forecast : a;
      const html = `<i class="seg ${esc(p.cls || "")}" style="left:${pct(left, scale)}%;width:${pct(a, scale)}%"></i>`
        + (f > a ? `<i class="seg est ${esc(p.cls || "")}" style="left:${pct(left + a, scale)}%;width:${pct(f - a, scale)}%"></i>` : "");
      left += f;
      return html;
    }).join("");
    const marker = budget > 0 ? `<i class="cc-budget" style="left:${pct(budget, scale)}%" title="予算 ${esc(fmt(budget))}"></i>` : "";
    const rows = parts.map(p => `<div class="cc-part"><span><i class="dot ${esc(p.cls || "")}"></i>${esc(p.label)}</span>
      <b>${fin(p.actual) ? esc(fmt(p.actual)) : "未取得"}</b>${!closed && fin(p.forecast) && Math.round(p.forecast) !== Math.round(p.actual) ? `<small>→ ${esc(fmt(p.forecast))}</small>` : p.note ? `<small>${esc(p.note)}</small>` : ""}</div>`).join("");
    const head = closed
      ? `<div class="cc-big"><small>月合計</small><b>${esc(fmt(actual))}</b></div>`
      : `<div class="cc-big"><small>月末の見込み</small><b>${fin(forecast) ? esc(fmt(forecast)) : "試算待ち"}</b></div>
         <div class="cc-big sub"><small>ここまでの実績</small><b>${esc(fmt(actual))}</b></div>`;
    const budgetTag = ratio == null ? ""
      : `<span class="cc-pill ${state}">予算 ${esc(fmt(budget))} の ${Math.round(ratio * 100)}%</span>`;
    return `<section class="ds-card cc-landing">
      <div class="ds-h">${esc(title)}<small>${esc(caption)}</small></div>
      <div class="cc-land-top">${head}<div class="cc-land-tags">${budgetTag}${compare ? `<span class="cc-pill">${esc(compare)}</span>` : ""}</div></div>
      <div class="cc-meter" role="img" aria-label="実績 ${esc(fmt(actual))}${fin(forecast) && !closed ? "、見込み " + esc(fmt(forecast)) : ""}${budget > 0 ? "、予算 " + esc(fmt(budget)) : ""}">${segs}${marker}</div>
      <div class="cc-meter-key"><span><i class="k solid"></i>実績</span>${closed ? "" : '<span><i class="k est"></i>見込み</span>'}${budget > 0 ? '<span><i class="k line"></i>予算</span>' : ""}</div>
      <div class="cc-parts">${rows}</div>
      ${notes.filter(Boolean).map(t => `<p class="cc-note">${esc(t)}</p>`).join("")}
    </section>`;
  }

  // days: total days in month; series: [{date, values:{key:number}}]; pace: {key:number}; keys: [{key,label,cls}]
  function daily({days, series, pace = {}, keys, budgetPerDay = 0, title = "日ごとの額", count = false}) {
    const fmt = count ? n => Math.round(n).toLocaleString("ja-JP") + " 回" : CloudParts_fmt, exact = count ? fmt : CloudParts_exact;
    const sum = o => keys.reduce((n, k) => n + (fin(o?.[k.key]) ? o[k.key] : 0), 0);
    const paceSum = sum(pace);
    const max = Math.max(.01, ...series.map(d => sum(d.values)), series.length < days ? paceSum : 0, budgetPerDay);
    const nice = niceMax(max);
    const month = series[0]?.date?.slice(0, 7);
    const label = (i, v, est) => `${month ? Number(month.slice(5)) + "/" : ""}${i + 1}${est ? "（見込み）" : ""} ${exact(sum(v))}` +
      (keys.length > 1 ? "　" + keys.map(k => `${k.label} ${exact(v?.[k.key] || 0)}`).join("・") : "");
    const bars = Array.from({length: days}, (_, i) => {
      const d = series[i], est = !d, v = d ? d.values : pace;
      const stack = keys.map(k => `<i class="${esc(k.cls)}" style="height:${pct(fin(v?.[k.key]) ? v[k.key] : 0, nice)}%"></i>`).join("");
      return `<button type="button" class="cc-day${est ? " est" : ""}" data-tip="${esc(label(i, v, est))}" aria-label="${esc(label(i, v, est))}">${stack}</button>`;
    }).join("");
    const last = series.length ? label(series.length - 1, series[series.length - 1].values, false) : "";
    const line = budgetPerDay > 0 ? `<i class="cc-budget-line" style="bottom:${pct(budgetPerDay, nice)}%"><em>予算の日割り ${esc(fmt(budgetPerDay))}</em></i>` : "";
    return `<section class="ds-card cc-chart">
      <div class="ds-h">${esc(title)}<small class="cc-readout" aria-live="polite">${esc(last)}</small></div>
      <div class="cc-plot"><div class="cc-yaxis"><span>${esc(fmt(nice))}</span><span>${esc(fmt(nice / 2))}</span><span>${count ? "0" : "¥0"}</span></div>
        <div class="cc-daily">${bars}${line}</div></div>
      <div class="cc-axis"><span>1日</span><span>${Math.ceil(days / 2)}日</span><span>${days}日</span></div>
      <div class="cc-legend">${keys.length > 1 ? keys.map(k => `<span><i class="${esc(k.cls)}"></i>${esc(k.label)}</span>`).join("") : ""}${series.length < days ? '<span><i class="k est"></i>見込み（直近の平均）</span>' : ""}</div>
    </section>`;
  }
  function CloudParts_fmt(n) { return fmt(n); }
  function CloudParts_exact(n) { return exact(n); }
  function niceMax(v) {
    const p = Math.pow(10, Math.floor(Math.log10(v))), n = v / p;
    return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * p;
  }

  // rows: [{service, yen, by:{env:yen}}]; envs: [{key,label,cls}] (omit for a single environment)
  function services({rows, total, envs = null, title = "サービス別", caption = "", prior = null}) {
    const merged = new Map();
    for (const r of rows) {
      const name = r.service || "未分類", m = merged.get(name) || {service: name, yen: 0, by: {}};
      m.yen += r.yen || 0;
      if (r.env) m.by[r.env] = (m.by[r.env] || 0) + (r.yen || 0);
      merged.set(name, m);
    }
    const list = [...merged.values()].sort((a, b) => b.yen - a.yen);
    const sum = fin(total) && total > 0 ? total : list.reduce((n, r) => n + r.yen, 0);
    const shown = list.filter(r => r.yen >= .5), rest = list.filter(r => r.yen < .5);
    const restSum = rest.reduce((n, r) => n + r.yen, 0);
    const row = r => {
      const stack = envs ? envs.map(e => r.by[e.key] ? `<i class="${esc(e.cls)}" style="width:${pct(r.by[e.key], sum)}%"></i>` : "").join("")
        : `<i class="env-0" style="width:${pct(r.yen, sum)}%"></i>`;
      const split = envs && Object.keys(r.by).length > 1 ? envs.filter(e => r.by[e.key]).map(e => `${e.label} ${fmt(r.by[e.key])}`).join("・") : envs ? envs.find(e => r.by[e.key])?.label || "" : "";
      const was = prior?.get(r.service);
      const diff = fin(was) ? r.yen - was : null;
      return `<div class="cc-svc"><div class="cc-svc-name"><b>${esc(r.service)}</b>${split ? `<small>${esc(split)}</small>` : ""}</div>
        <div class="cc-svc-bar">${stack}</div>
        <div class="cc-svc-num"><b>${esc(exact(Math.round(r.yen * 100) / 100))}</b><small>${sum > 0 ? (r.yen / sum * 100).toFixed(1) + "%" : ""}${fin(diff) && Math.abs(diff) >= 1 ? ` ・ 前月同期 ${diff > 0 ? "+" : ""}${esc(fmt(diff))}` : ""}</small></div></div>`;
    };
    return `<section class="ds-card cc-svcs"><div class="ds-h">${esc(title)}<small>${esc(caption)}</small></div>
      ${shown.map(row).join("") || '<p class="cc-note">費用のあるサービスはまだありません。</p>'}
      ${rest.length ? `<details class="cc-rest"><summary>ほか ${rest.length} 件（¥1 未満${restSum ? "・計 " + esc(exact(Math.round(restSum * 100) / 100)) : ""}）</summary>${rest.map(r => `<span>${esc(r.service)}</span>`).join("")}</details>` : ""}
    </section>`;
  }

  // One listener for every chart: show the hovered / focused / tapped day in the readout.
  const show = ev => {
    const day = ev.target.closest?.(".cc-day[data-tip]"); if (!day) return;
    const chart = day.closest(".cc-chart"), out = chart?.querySelector(".cc-readout");
    if (!out) return;
    chart.querySelectorAll(".cc-day.on").forEach(n => n.classList.remove("on"));
    day.classList.add("on"); out.textContent = day.dataset.tip;
  };
  document.addEventListener("mouseover", show);
  document.addEventListener("focusin", show);
  document.addEventListener("click", show);

  return {landing, daily, services, fmt, exact};
})();
