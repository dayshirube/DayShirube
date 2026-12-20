/* Last observed subscription windows. No calls to providers or routing changes. */
"use strict";

for (const [key, [en, ...rest]] of Object.entries({
  "リセット予定": ["Next reset","预计重置","預計重設","초기화 예정","Đặt lại dự kiến","Próximo reinicio","Próxima renovação","Nächste Erneuerung","Réinitialisation prévue"],
  "更新待ち": ["Awaiting update","等待更新","等待更新","업데이트 대기","Chờ cập nhật","Esperando actualización","Aguardando atualização","Aktualisierung ausstehend","En attente de mise à jour"],
  "月額分": ["Monthly allowance","月度额度","每月額度","월간 한도","Hạn mức tháng","Cuota mensual","Cota mensal","Monatskontingent","Quota mensuel"],
  "リセット時の残り予測": ["Estimated left at reset","重置时预计剩余","重設時預估剩餘","초기화 시 예상 잔여량","Dự kiến còn khi đặt lại","Restante previsto al reiniciar","Saldo previsto na renovação","Voraussichtlicher Rest","Solde estimé au renouvellement"],
  "予測は残り24時間から": ["Forecast in the last 24 hours","最后24小时开始预测","最後24小時開始預測","마지막 24시간에 예상","Dự báo trong 24 giờ cuối","Previsión en las últimas 24 h","Previsão nas últimas 24 h","Prognose in den letzten 24 Std.","Prévision dans les dernières 24 h"],
  "このペースが続く場合": ["At this pace","按当前速度","依目前速度","현재 속도 기준","Với tốc độ này","A este ritmo","Neste ritmo","Bei gleichem Verbrauch","À ce rythme"],
  "予測に必要な記録が不足しています": ["Not enough recent data","近期记录不足","近期紀錄不足","최근 기록 부족","Chưa đủ dữ liệu","Datos insuficientes","Dados insuficientes","Zu wenige aktuelle Daten","Données insuffisantes"],
  "AIの残り枠": ["AI quota left", "AI 剩余额度", "AI 剩餘額度", "AI 잔여 한도", "Hạn mức AI còn lại", "Cuota de IA restante", "Cota de IA restante", "Verfügbares KI-Kontingent", "Quota IA restant"],
  "直近24時間の変化（最大24件）": ["Changes in 24h (up to 24)", "近24小时的变化（最多24条）", "近24小時的變化（最多24筆）", "24시간 변화 (최대 24건)", "Thay đổi trong 24 giờ (tối đa 24)", "Cambios en 24 h (hasta 24)", "Mudanças em 24 h (até 24)", "Änderungen in 24 Std. (max. 24)", "Évolution sur 24 h (24 max.)"],
  "最終確認": ["Last checked", "上次检查", "上次確認", "마지막 확인", "Kiểm tra lần cuối", "Última consulta", "Última verificação", "Zuletzt geprüft", "Dernière vérification"],
})) {
  UI_MESSAGES_EN[key] = en;
  if (typeof UI_TRANSLATIONS !== "undefined") UI_TRANSLATIONS[key] = rest;
}

function allowancePeriod(period) {
  return period === "5h" ? tr("5時間") : period === "7d" ? tr("7日間") : period === "monthly" ? tr("月額分") : period;
}

const allowanceState = { rows: [], at: 0, loading: false };
function loadAllowanceRows() {
  const state = allowanceState;
  if (SERVED && !state.loading && Date.now() - state.at > 60000) {
    state.loading = true;
    apiGet("/api/claude?allowances=1").then(data => { state.rows = data.rows || []; state.watch = data.watch; })
      .catch(() => { state.rows = []; state.watch = {state:"failed"}; }).finally(() => {
        state.loading = false;
        state.at = Date.now();
        if (["claude","today"].includes(route()) && !document.activeElement?.closest(".spare-form")) render(false);
      });
  }
  return state.rows;
}
function allowanceOverview({compact=false, reserve=20, sort="reset", footer=""}={}) {
  const rows = loadAllowanceRows();
  const now = Date.now() / 1000;
  const recent = (rows || []).filter(x => now - x.at < 86400);
  const current = x => x.reset > now && x.at <= now && now - x.at <= 3600;
  if (!recent.length) return compact ? footer : "";
  const stamp = ts => esc(new Date(ts * 1000).toLocaleString(uiLocale(), { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" }));
  const card = x => {
    const expired = x.reset && x.reset <= now;
    const period = allowancePeriod(x.period);
    const reset = x.reset && !expired ? `<div>${tr("リセット予定")} ${stamp(x.reset)}</div>` : x.previousReset > now ? `<div class="sub">${tr("前回確認した更新予定")} ${stamp(x.previousReset)} · ${tr("更新待ち")}</div>`
      : !x.reset ? `<div class="sub">${tr("リセット予定")} · ${tr("更新待ち")}</div>` : "";
    const f = x.forecast;
    let estimate = "";
    if (expired) estimate = "";
    else if (f && now - x.at <= 3600) {
      estimate = `<details data-detail-key="estimate-${esc(x.name+"-"+x.period)}"><summary style="cursor:pointer">${tr("リセット時の残り予測")} <b>≈${esc(f.left)}%</b></summary>
        <div class="sub">${tr("このペースが続く場合")}<br>${stamp(f.start)} · ${esc(f.initial)}% → ${stamp(x.at)} · ${esc(x.left)}%</div></details>`;
    } else if (x.reset && x.left > 0) {
      estimate = tr(x.reset - now > 86400 ? "予測は残り24時間から" : "予測に必要な記録が不足しています");
    }
    const points = x.points;
    const changes = points.length < 2 ? "" : `<details data-detail-key="changes-${esc(x.name+"-"+x.period)}"><summary class="sub" style="cursor:pointer">${points.slice(-4).map(p => esc(p[1]) + "%").join(" → ")}</summary>
      ${points.map(([ts, v]) => `<div class="sub">${stamp(ts)} · ${esc(v)}%</div>`).join("")}</details>`;
    if (compact) {
      const stale = !current(x);
      const low = !stale && x.left<=reserve;
      const state = stale ? "waiting" : low ? "limited" : "ready";
      const minutes = Math.ceil((x.reset-now)/60);
      const countdown = minutes>=1440 ? stamp(x.reset) : minutes>=60 ?
        tr("あと{0}時間{1}分",{0:Math.floor(minutes/60),1:minutes%60}) : tr("あと{0}分",{0:minutes});
      const id=esc(x.name+"-"+x.period);
      const hint=stale ? tr("更新待ち") : low ? tr("温存ライン以下") : "";
      return `<article class="ai-window ${state}">
        <div class="ai-window-name"><b>${esc(x.name)}</b><span>${esc(period)}</span></div>
        <div class="ai-balance">
          <strong>${stale?"—":esc(x.left)+"%"}</strong>
          <div class="ai-track" aria-hidden="true">${stale?"":`<i style="width:${Math.min(100,Math.max(0,Number(x.left)))}%"></i><em></em>`}</div>
        </div>
        <div class="ai-reset">${hint ? `<b>${hint}</b>` : ""}${stale ? "" : `<span title="${stamp(x.reset)}">${tr("リセット予定")} · ${esc(countdown)}</span>`}</div>
        <div class="ai-window-info">
          <details data-detail-key="window-${id}"><summary>${!stale && f ? `${tr("リセット時の残り予測")} <b>≈${esc(f.left)}%</b>` : `${tr("最終確認")} ${stamp(x.at)}`}</summary>
            ${stale ? `<div>${esc(tr("残り {0}%", {0:x.left}))}</div>` : ""}${reset}
            ${stale ? "" : f ? `<div>${tr("このペースが続く場合")} · ${stamp(f.start)} · ${esc(f.initial)}% → ${stamp(x.at)} · ${esc(x.left)}%</div>` : `<div>${estimate}</div>`}
            ${points.length<2 ? "" : `<div>${points.slice(-4).map(p=>esc(p[1])+"%").join(" → ")}</div>`}</details></div>
      </article>`;
    }
    return `<div class="quota-card${expired ? " expired" : x.left <= 10 ? " low" : ""}">
      <div class="quota-title"><b>${esc(x.name)}</b><span>${esc(period)}</span></div>
      <strong>${expired ? tr("更新待ち") : esc(tr("残り {0}%", {0:x.left}))}</strong>
      ${expired ? "" : `<progress aria-label="${esc(x.name)} ${esc(period)}" value="${esc(x.left)}" max="100"></progress>`}
      ${reset}<div class="sub">${estimate}</div>
      <div class="sub">${tr("最終確認")} ${stamp(x.at)}</div>${changes}</div>`;
  };
  if (compact) {
    const order=sort==="left" ? x=>x.left : x=>x.reset;
    const rank=x=>current(x) ? order(x) : Infinity;
    recent.sort((a,b)=>rank(a)-rank(b));
    return `<section id="ai-allowances" class="panel ai-compare" style="--reserve:${reserve}%">
      <div class="ai-line"><h2>${I.clock}${tr("AIの残り枠")}</h2>
        <span class="ai-legend sub">${tr("縦線は温存ライン（残り{0}%）です",{0:reserve})}</span>
        <div class="seg" role="group" aria-label="${tr("利用枠の並び順")}">
          ${[["reset","更新が近い順","更新順"],["left","残りが少ない順","残量順"]].map(([key,label,short])=>
            `<button type="button" data-ai-sort="${key}" aria-label="${esc(tr(label))}" aria-pressed="${sort===key}" class="${sort===key?"on":""}"><span>${tr(label)}</span><span>${tr(short)}</span></button>`).join("")}
        </div></div>
      ${recent.map(card).join("")}
      <div class="ai-line ai-compare-footer">${footer}<a href="#/claude?tab=usage&amp;focus=trend">${tr("利用枠の消費推移")} →</a></div>
    </section>`;
  }
  return `<section id="ai-allowances" class="panel reveal cl-lim"><div class="panel-head"><h2>${I.clock}${tr("AIの残り枠")}</h2>
    <a class="btn sm" href="#/settings?tab=usage">DayShirube AI ↗</a></div>
    <p class="sub">${tr("直近24時間の変化（最大24件）")}</p>
    <div class="quota-grid">${recent.map(card).join("")}</div></section>`;
}
