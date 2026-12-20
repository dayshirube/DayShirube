/* 日別の記録だけをパックストアで開く。ダッシュボード全体の data.js には計測値を含めない。 */
(() => {
  "use strict";
  const M = BodyMetrics, id = "body-make", group = "days";
  const {t: tr, esc} = DSUI;   // 訳・空のとき・選ぶメニューは部品（DSUI）
  const cube = '<path d="m12 2.8 8.2 4.6v9.2L12 21.2l-8.2-4.6V7.4z"/><path d="m3.8 7.4 8.2 4.7 8.2-4.7M12 12.1v9.1"/>';
  const icon = path => `<svg viewBox="0 0 24 24" aria-hidden="true">${path}</svg>`;
  const wave = icon('<path d="M3 16.5 8.6 11l4.2 3L21 5.9"/><path d="M15.5 5.9H21v5.5"/>');
  const drop = icon('<path d="M12 2.5c-1.5 3-6.7 8.2-6.7 12.1a6.7 6.7 0 1 0 13.4 0C18.7 10.7 13.5 5.5 12 2.5Z"/><path d="M9 15.3c.2 1.6 1 2.5 2.7 2.9"/>');
  const state = {rows:[], ready:false, error:"", seq:0, period:"30", chartDay:"", mode:"pair", day:"", comparison:"previous", part:"waist", angle:24, history:0};
  const pageSize = 8;
  let mountedModel, stopChart;
  const menus = {};   // 描いた選ぶメニュー（name → 中身）。描いたあと DSUI.pick をつける
  const refresh = () => {if (route() === id) render(false);};
  const store = (action, args = {}) => api("/api/pack-store", {id, group, action, ...args});
  function synchronize(key, value) {
    state.rows = state.rows.filter(r => r.date !== key);
    if (value?.index) {state.rows.push({...value.index, date:key}); state.rows.sort((a,b) => a.date.localeCompare(b.date));}
  }
  const editor = {
    rows:() => state.rows, read:async key => (await store("get",{key})).value,
    write:async (key, value, expected) => {
      await store("set",{key,value,expected});
      ++state.seq; synchronize(key, value); state.ready = true; state.error = "";
      if (M.shaped(value?.index)) {
        state.day = key;
        if (!M.measured(value.index,state.part)) state.part = Object.keys(M.parts).find(p => M.measured(value.index,p));
      }
      state.history = 0; refresh();
    },
  };
  async function load() {
    const seq = ++state.seq;
    try {
      const {records} = await store("list");
      if (seq !== state.seq) return;
      if (!records) throw Error(tr("画面を再読み込みして記録を取得してください。"));
      state.rows = Object.keys(records).sort().filter(key => /^\d{4}-\d{2}-\d{2}$/.test(key) && records[key])
        .map(date => ({...records[date], date}));
      state.ready = true; state.error = "";
    } catch (err) {if (seq === state.seq) state.error = err.message;}
    if (seq === state.seq) refresh();
  }
  function selection() {
    const shaped = state.rows.filter(M.shaped);
    const row = shaped.find(r => r.date === state.day) || shaped.at(-1);
    const older = row ? shaped.filter(r => r.date < row.date) : [];
    const previous = state.comparison === "previous" ? older.at(-1) : older.find(r => r.date === state.comparison);
    return {shaped, row, older, previous};
  }
  function menu(name, cap, choices, value) {
    menus[name] = {cap:tr(cap), value, items:choices.map(([key, text]) => ({value:key, name:text}))};
    return `<div class="bm-pick" data-bm-menu="${name}" title="${esc(tr(cap))}"><div></div></div>`;
  }
  function pick(name, v) {
    if (name === "period") state.period = v;
    if (name === "date") {state.day = v; state.comparison = "previous";}
    if (name === "comparison") state.comparison = v;
    refresh();
  }
  function weightPanel() {
    const periods = [["7",tr("7日間")],["30",tr("30日間")],["90",tr("90日間")],["all",tr("全期間")]];
    const range = menu("period","グラフの期間",periods,state.period);
    const weights = state.rows.filter(r => M.measured(r,"weight")), latest = weights.at(-1);
    const points = M.weightSeries(weights,state.period,M.today());
    const delta = points.length >= 2 ? M.signed(points.at(-1).weight-points[0].weight) : null;
    const step = (by,label,path) => `<button type="button" data-bm-step="${by}" aria-label="${tr(label)}" title="${tr(label)}">${icon(path)}</button>`;
    const dateLabel = `<span data-bm-weight-date aria-live="polite">${latest ? tr("{date}の計測",{date:M.formatDay(latest.date,true)}) : tr("最初の体重を記録しましょう")}</span>`;
    const dateControls = points.length > 1 ? `<div class="bm-weight-dates" role="group" aria-label="${tr("体重の計測日")}">
      ${step(-1,"前の体重記録",'<path d="m14.5 6.5-5.5 5.5 5.5 5.5"/>')}${dateLabel}${step(1,"次の体重記録",'<path d="m9.5 6.5 5.5 5.5-5.5 5.5"/>')}</div>` : dateLabel;
    return `<section class="bm-card bm-trend" aria-labelledby="bm-weight-h"><header class="bm-card-head">
      <h2 id="bm-weight-h">${wave}${tr("体重の推移")}</h2><div class="bm-head-tools">
      <button type="button" class="btn sm primary bm-add" data-bm-edit="${M.today()}">${I.plus}${tr("計測を記録")}</button>${range}</div></header>
      <div class="bm-weight-value"><strong><span data-bm-weight>${latest ? M.reading(latest.weight) : "—"}</span><small>kg</small></strong>
      ${dateControls}
      <button type="button" class="bm-text-btn" data-bm-latest hidden>${tr("最新の点へ")}</button></div>
      ${points.length ? `<div class="bm-chart"><svg role="slider" tabindex="0" aria-label="${tr("体重グラフの日付を選ぶ")}" aria-describedby="bm-chart-readout"></svg>
        <div class="bm-chart-key"><span class="bm-key-line">${tr("体重")}</span><span class="bm-key-dash">${tr("7日移動平均")}</span>
        ${delta !== null ? `<span class="bm-delta">${tr("期間内")} <b>${delta} kg</b></span>` : ""}</div>
        <span id="bm-chart-readout" class="bm-sr" data-bm-chart-read></span>
        <section class="bm-weeks" aria-label="${tr("7日平均の比較")}"></section></div>`
        : `<div class="bm-empty-chart">${DSUI.empty({icon:wave, body:tr(latest ? "この期間の体重記録はありません。" : "記録した日の体重と7日平均がここに並びます。"),
          button:latest ? {label:tr("全期間を見る"), primary:false, data:{bmPick:"period", v:"all"}} : null})}</div>`}</section>`;
  }
  function fatPanel() {
    const row = state.rows.findLast(r => M.fatValue(r));
    const value = M.fatValue(row), estimate = M.estimate(row);
    return `<section class="bm-card bm-fat"><header class="bm-card-head"><h2>${drop}${tr("体脂肪率")}</h2>
      ${row ? `<span class="bm-sub">${M.formatDay(row.date,true)}</span>` : ""}</header>
      ${value ? `<div class="bm-fat-values"><div><small>${tr(value.source)}</small><strong>${value.source === "RFM推定" ? `<em>${tr("約")}</em>` : ""}${value.value}<small>%</small></strong></div>
        ${M.measured(row,"fat") && estimate !== null ? `<div><small>${tr("RFM推定")}</small><strong><em>${tr("約")}</em>${Math.round(estimate)}<small>%</small></strong></div>` : ""}</div>` :
        `<p>${tr("体組成計の値を記録するか、身長・腹囲と成人向けの推定式から概算できます。")}</p>`}
      <details class="bm-method"><summary>${tr("推定方法を見る")}</summary><p>${tr("RFMは20歳以上の成人のデータに基づく体脂肪率の目安です。身長と腹囲の比から計算するため、個人差があります。")}
      <a href="https://pubmed.ncbi.nlm.nih.gov/30030479/" target="_blank" rel="noopener noreferrer">${tr("出典：RFMの原著論文")}</a></p></details></section>`;
  }
  function groupsPanel({row, previous}) {
    return `<section class="bm-card bm-parts"><header class="bm-card-head"><h2>${I.list}${tr("部位別の変化")}</h2>
      <span class="bm-sub">${previous ? tr("{from} → {to}",{from:M.formatDay(previous.date),to:M.formatDay(row.date)}) : tr("部位を選ぶとモデルに表示")}</span></header>
      <div class="bm-part-grid">${Object.entries(M.parts).map(([key,name]) => {
        const v = row?.[key], p = previous?.[key], change = v && p ? M.signed(v-p) : null;
        return `<button type="button" class="bm-part" data-bm-part="${key}" aria-pressed="${key === state.part}"><span>${tr(name)}</span>
          <strong>${v ? M.reading(v) : "—"}<small>cm</small></strong><small>${change === null ? tr(v ? "比較値なし" : "未計測") : tr("差 {delta} cm",{delta:change})}</small></button>`;
      }).join("")}</div></section>`;
  }
  function history() {
    const total = state.rows.length, pages = Math.max(1,Math.ceil(total/pageSize));
    state.history = Math.min(state.history,pages-1);
    const rows = state.rows.slice().reverse().slice(state.history*pageSize,(state.history+1)*pageSize);
    const measure = (r,field) => M.measured(r,field) ? M.reading(r[field]) + " " + M.units(field) : "—";
    return `<section class="bm-card bm-history"><header class="bm-card-head"><h2>${I.clock}${tr("計測履歴")}</h2><small>${tr("{n}日分",{n:total})}</small></header>
      ${rows.length ? `<div class="bm-history-scroll"><table><thead><tr>${["計測日","体重","体脂肪率","腹囲","ひとことメモ",""].map(s => `<th scope="col">${tr(s)}</th>`).join("")}</tr></thead><tbody>
        ${rows.map(r => {
          const fat = M.fatValue(r);
          return `<tr><th scope="row">${M.formatDay(r.date,true)}</th><td>${measure(r,"weight")}</td><td>${fat ? `${fat.value}% <small>${tr(fat.source)}</small>` : "—"}</td>
            <td>${measure(r,"waist")}</td><td class="bm-cell-note">${esc(r.note || "—")}</td>
            <td><button type="button" class="bm-text-btn" data-bm-edit="${r.date}" aria-label="${tr("{date}の計測を編集",{date:r.date})}">${I.edit}${tr("編集")}</button></td></tr>`;
        }).join("")}</tbody></table></div>` : DSUI.empty({icon:false, body:tr("記録した日をここから開いて、追記や修正ができます。")})}
      ${pages > 1 ? `<div class="bm-pager">
        <button type="button" class="icon-btn" data-bm-page="-1" aria-label="${tr("前のページ")}" title="${tr("前のページ")}" ${state.history === 0 ? "disabled" : ""}>${I.left}</button>
        <span>${state.history + 1} / ${pages}</span>
        <button type="button" class="icon-btn" data-bm-page="1" aria-label="${tr("次のページ")}" title="${tr("次のページ")}" ${state.history === pages - 1 ? "disabled" : ""}>${I.right}</button>
      </div>` : ""}</section>`;
  }
  function view() {
    for (const k of Object.keys(menus)) delete menus[k];
    const info = !SERVED ? tr("編集サーバーで開くと、毎日の計測を記録できます。") : state.error;
    if (info) return `<div class="bm-app"><div class="bm-card bm-message" role="status">${esc(info)} ${state.error ? `<button class="btn sm" data-bm-reload>${tr("読み直す")}</button>` : ""}</div></div>`;
    if (!state.ready) return `<div class="bm-app">${DSUI.loading("stats")}</div>`;
    const chosen = selection();
    return `<div class="bm-app"><div class="bm-dashboard">${BodyComparison.render(chosen,state,menu,icon(cube))}<div class="bm-trend-col">${weightPanel()}${fatPanel()}</div>
      ${groupsPanel(chosen)}</div>${history()}</div>`;
  }
  function cleanup() {mountedModel?.destroy?.(); mountedModel = null; stopChart?.(); stopChart = null;}
  packView({route:id,title:"ボディメイク",group:"record",render:view,icon:cube});
  VIEW_AFTER[id] = ({el,quiet}) => {
    cleanup();
    const canvas = el.querySelector(".bm-stage canvas"), chosen = selection();
    if (canvas) mountedModel = BodyModel.mount(canvas, chosen.row, chosen.previous, {paired:state.mode==="pair",angle:state.angle,part:state.part,onAngle(a){
      state.angle = a;
      el.querySelectorAll("[data-bm-angle]").forEach(b => b.setAttribute("aria-pressed",Number(b.dataset.bmAngle)===Math.round(a)));
    }});
    el.querySelectorAll(".bm-pick[data-bm-menu]").forEach(box => {
      const name = box.dataset.bmMenu, m = menus[name]; if (!m) return;
      DSUI.pick(box.firstElementChild, {items:m.items, value:m.value, right:true, onChange:v => {
        pick(name, v);
        document.querySelector(`.bm-pick[data-bm-menu="${name}"] .ds-pick-btn`)?.focus({preventScroll:true});
      }});
      box.querySelector(".ds-pick-btn")?.setAttribute("aria-label", `${m.cap}: ${m.items.find(x => x.value === m.value)?.name || "—"}`);
    });
    const chart = el.querySelector(".bm-chart");
    if (chart) stopChart = BodyChart.mount(chart,state.rows,state.period,state.chartDay,date => {state.chartDay=date;});
    if (!quiet && SERVED) load();
  };
  addEventListener("hashchange",() => {if (route() !== id) cleanup();});
  document.addEventListener("click",e => {
    const b = e.target.closest?.(".bm-app button");
    if (!b) return;
    if (b.hasAttribute("data-bm-edit")) {BodyEditor.open(b.dataset.bmEdit,editor); return;}
    if (b.hasAttribute("data-bm-mode")) {
      state.mode = b.dataset.bmMode;
      if (state.mode==="pair" && state.comparison==="off") state.comparison="previous";
      refresh();
      document.querySelector(`[data-bm-mode="${state.mode}"]`)?.focus({preventScroll:true});
      return;
    }
    if (b.hasAttribute("data-bm-angle")) {mountedModel?.turn?.(Number(b.dataset.bmAngle)); return;}
    if (b.hasAttribute("data-bm-reload")) {load(); return;}
    if (b.hasAttribute("data-bm-part")) {
      state.part = b.dataset.bmPart; refresh();
      document.querySelector(`[data-bm-part="${state.part}"]`)?.focus({preventScroll:true}); return;
    }
    if (b.hasAttribute("data-bm-page")) {
      const keepFocus = document.activeElement === b;
      const step = Number(b.dataset.bmPage);
      state.history += step;
      refresh();
      if (keepFocus) {
        const pager = document.querySelector(".bm-pager");
        const next = pager?.querySelector(`[data-bm-page="${step}"]:enabled`) || pager?.querySelector("button:enabled");
        next?.focus({preventScroll:true});
      }
      return;
    }
    if (b.hasAttribute("data-bm-pick")) pick(b.dataset.bmPick, b.dataset.v);   // 空のときの「全期間を見る」
  });
})();
