/* 選んだ計測日の対応を、全身・断面・数値で明示する。 */
const BodyComparison = (() => {
  "use strict";
  const {t: tr} = DSUI;
  const M = BodyMetrics;
  function crossSection(row, prior, part) {
    if (!M.measured(row,part)) return "";
    const shape = M.section(row,part), before = M.measured(prior,part) ? M.section(prior,part) : null;
    const scale = 74 / Math.max(shape.width,shape.depth,before?.width || 0,before?.depth || 0);
    const ellipse = (s,cls) => `<ellipse class="${cls}" cx="50" cy="47" rx="${s.width*scale/2}" ry="${s.depth*scale/2}"/>`;
    return `<div class="bm-section-inset"><span>${tr("水平断面")}</span>
      <svg viewBox="0 0 100 94" role="img" aria-label="${tr("{part}の断面",{part:tr(M.parts[part])})}">
        <path d="M3 47h94M50 3v88"/>${ellipse(shape,"current")}${before ? ellipse(before,"prior") : ""}</svg>
      <small>${tr("横幅")} <b>≈ ${M.decimal(shape.width)} cm</b></small>
      <small>${tr("厚み")} <b>${shape.measuredDepth ? M.reading(shape.depth) : "≈ "+M.decimal(shape.depth)} cm</b></small></div>`;
  }
  function solo(row, previous, part) {
    const count = Object.keys(M.parts).filter(k => M.measured(row,k)).length;
    return `<div class="bm-stage-info"><span class="bm-stage-status">${tr(row ? "採寸モデル" : "参考モデル")}</span>
      <small>${tr("採寸 {n} / 5 部位",{n:count})}</small></div>${crossSection(row,previous,part)}
      <div class="bm-stage-metric"><span>${tr(M.parts[part])}</span>
        <strong>${M.measured(row,part) ? M.reading(row[part]) + "<small> cm</small>" : "—"}</strong>
        ${M.measured(previous,part) && M.measured(row,part) ? `<small class="bm-prev-mark">${tr("比較日の値")} ${M.reading(previous[part])} cm</small>` : ""}</div>`;
  }
  function pair(row, previous, part) {
    const both = [previous,row];
    const full = row.date.slice(0,4)!==previous.date.slice(0,4);
    const dates = both.map((r,i) => `<div class="${i ? "bm-later" : "bm-earlier"}"><span>${tr(i ? "表示日" : "比較日")}</span>
      <time datetime="${r.date}">${M.formatDay(r.date,full)}</time></div>`).join("");
    const values = both.map(r => `<div><span>${tr(M.parts[part])}</span>
      ${M.measured(r,part) ? `<strong>${M.reading(r[part])}<small> cm</small></strong>` : `<strong class="bm-unmeasured">${tr("未計測")}</strong>`}</div>`).join("");
    return `<div class="bm-pair-dates">${dates}</div><div class="bm-pair-values">${values}</div>`;
  }
  function difference(row, previous, part) {
    if (!M.measured(row,part) || !M.measured(previous,part)) return "";
    return `<span class="bm-pair-change"><small>${tr("{part}の差",{part:tr(M.parts[part])})}</small>
      <strong>${M.signed(row[part]-previous[part])} <small>cm</small></strong></span>`;
  }
  function assumptions(row, previous) {
    if (!row) return `<p class="bm-caption">${tr("採寸を記録すると、その寸法をモデルに反映します。")}</p>`;
    let heightNote = "";
    if (previous && (!!previous.height !== !!row.height)) heightNote = tr("身長が未入力の日には、もう一方の日の身長を使っています。");
    else if (!row.height) heightNote = tr("身長が未入力のため、参考身長170 cmで表示しています。");
    const scaleNote = previous ? tr("2日分のモデルは同じ縮尺で表示します。") : "";
    return `<details class="bm-model-notes"><summary>${tr("モデルの見方")}</summary><p>${[scaleNote,
      tr("輪郭は採寸から求めた概形です。厚みを測った部位は実測の前後幅で表示します。≈ は推定寸法です。"),
      tr("未採寸の部位には参考形状を使います。"),heightNote].filter(Boolean).join(" ")}</p></details>`;
  }
  function render({row,shaped,older,previous}, state, menu, icon) {
    const {part,angle} = state, paired = state.mode === "pair" && !!previous;
    const selected = state.comparison === "previous" || older.some(r => r.date===state.comparison) ? state.comparison : "off";
    const dateMenu = shaped.length > 1 ? menu("date","モデルの計測日",shaped.slice().reverse().map(r => [r.date,M.formatDay(r.date,true)]),row.date)
      : `<span class="bm-sub">${row ? M.formatDay(row.date,true) : tr("採寸前")}</span>`;
    const compareMenu = older.length ? menu("comparison","比較する日",[["previous",tr("前回の採寸")],["off",tr("比較なし")],
      ...older.slice().reverse().map(r => [r.date,M.formatDay(r.date,true)])],selected) : "";
    const toolbar = older.length ? `<div class="bm-model-tools">
      <div class="bm-switch" role="group" aria-label="${tr("モデルの表示方法")}">
        <button type="button" data-bm-mode="single" aria-pressed="${!paired}">${tr("断面を見る")}</button>
        <button type="button" data-bm-mode="pair" aria-pressed="${paired}">${tr("2日を並べる")}</button></div>${compareMenu}</div>` : "";
    const directions = [[0,"正面"],[90,"側面"],[180,"背面"]].map(([a,name]) =>
      `<button type="button" data-bm-angle="${a}" aria-pressed="${angle===a}">${tr(name)}</button>`).join("");
    const hint = tr(paired ? "ドラッグ・左右キーで2体を同時に回転" : "ドラッグ・左右キーで回転");
    return `<section class="bm-card bm-model-card" aria-labelledby="bm-model-h"><header class="bm-card-head">
      <h2 id="bm-model-h">${icon}${tr("体型モデル")}</h2>${dateMenu}</header>${toolbar}
      <div class="bm-stage${paired ? " bm-paired" : ""}">${paired ? pair(row,previous,part) : solo(row,previous,part)}
        <canvas tabindex="0" role="slider" aria-label="${tr(paired ? "2体共通の回転角" : "体型モデルの回転角")}" aria-valuemin="0" aria-valuemax="359" aria-describedby="bm-rotate-hint">${tr("部位ごとの採寸値は下の表で確認できます。")}</canvas>
        <span class="bm-stage-degree">↻ <span class="bm-angle"></span></span></div>
      <div class="bm-views"><div role="group" aria-label="${tr("モデルの向き")}">${directions}</div>${difference(row,previous,part)}</div>
      <div class="bm-stage-notes"><span id="bm-rotate-hint">${hint}</span>${assumptions(row,previous)}</div></section>`;
  }
  return {render};
})();
