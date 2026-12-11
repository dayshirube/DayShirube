/* DayShirube — plan health on the retro screen (tools/plan_health.py, payload retro.health).
 * Four tiles against the targets (plan days, made the night before, overdue share, plan followed)
 * and one dot per workday: plan made the night before / on the day / no plan.
 * Plain JS (no build). Loaded by index.html; top-level names are shared across files. */
"use strict";

function planHealthStyle() {
  if (document.getElementById("plan-health-style")) return;
  const s = document.createElement("style");
  s.id = "plan-health-style";
  s.textContent = `
.ph-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 10px; }
.ph-tile { padding: 12px 14px; border-radius: 14px; background: var(--surface-2); display: grid; gap: 6px; }
.ph-label { display: flex; align-items: center; gap: 6px; font-size: calc(12.5px * var(--fs, 1)); color: var(--ink-2); font-weight: 600; }
.ph-label svg { width: 14px; height: 14px; }
.ph-val { font-size: calc(26px * var(--fs, 1)); font-weight: 700; font-variant-numeric: tabular-nums; line-height: 1.1; }
.ph-val u { text-decoration: none; font-size: .6em; font-weight: 600; margin-left: 1px; }
.ph-val small { font-size: calc(12px * var(--fs, 1)); font-weight: 500; color: var(--ink-3); margin-left: 6px; }
.ph-tile.good .ph-val { color: var(--good); }
.ph-tile.bad .ph-val { color: var(--critical); }
.ph-bar { position: relative; height: 6px; border-radius: 99px; background: color-mix(in srgb, var(--ink) 8%, transparent); }
.ph-bar i { position: absolute; inset: 0 auto 0 0; border-radius: 99px; background: var(--accent); }
.ph-tile.good .ph-bar i { background: var(--good); }
.ph-tile.bad .ph-bar i { background: var(--critical); }
.ph-bar b { position: absolute; top: -3px; bottom: -3px; width: 2px; border-radius: 2px; background: var(--ink-2); }
.ph-goal { font-size: calc(11.5px * var(--fs, 1)); color: var(--ink-3); }
.ph-days { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin-top: 12px; font-size: calc(11.5px * var(--fs, 1)); color: var(--ink-3); }
.ph-dot { width: 14px; height: 14px; border-radius: 50%; background: color-mix(in srgb, var(--ink) 10%, transparent); cursor: pointer; }
.ph-dot.night { background: var(--good); }
.ph-dot.day { background: color-mix(in srgb, var(--warning) 70%, transparent); }
.ph-dot.plan { background: color-mix(in srgb, var(--accent) 60%, transparent); }
.ph-key { display: inline-flex; align-items: center; gap: 4px; margin-left: 8px; }
.ph-key .ph-dot { width: 10px; height: 10px; cursor: default; }`;
  document.head.appendChild(s);
}

function healthPanel(H) {
  if (!H || !H.days) return "";
  planHealthStyle();
  const pct = (v) => v == null ? "—" : `${Math.round(v * 100)}<u>%</u>`;
  // lower: smaller is better (overdue). tone only when there is a target.
  const tile = (icon, label, v, target, lower, note) => {
    const tone = v == null || target == null ? "" : (lower ? v < target : v >= target) ? "good" : "bad";
    const goal = target == null ? tr("まず測る") : target >= 1 ? tr("目標 毎日") : tr(lower ? "目標 {0}%未満" : "目標 {0}%以上", { 0: Math.round(target * 100) });
    return `<div class="ph-tile ${tone}"><div class="ph-label">${icon}${label}</div><div class="ph-val">${pct(v)}<small>${note}</small></div>
      <div class="ph-bar"><i style="width:${Math.round((v || 0) * 100)}%"></i>${target != null ? `<b style="left:${Math.round(target * 100)}%"></b>` : ""}</div><div class="ph-goal">${goal}</div></div>`;
  };
  const T = H.targets || {};
  const dots = (H.rows || []).map((r) => {
    const cls = !r.has_plan ? "" : r.made === "night" ? "night" : r.made === "day" ? "day" : "plan";
    const what = !r.has_plan ? tr("計画なし") : r.made === "night" ? tr("前夜に作った計画") : r.made === "day" ? tr("当日に作った計画") : tr("計画あり");
    const follow = r.planned.length ? ` · ${tr("計画どおり {0}/{1}", { 0: r.followed.length, 1: r.planned.length })}` : "";
    return `<i class="ph-dot ${cls}" data-tip="${esc(mdw(pd(r.date)))}|${esc(what + follow)}" data-vday-open="${esc(r.date)}"></i>`;
  }).join("");
  const key = [["night", "前夜"], ["day", "当日"], ["", "なし"]].map(([c, l]) => `<span class="ph-key"><i class="ph-dot ${c}"></i>${tr(l)}</span>`).join("");
  return `<section class="panel reveal" style="--i:1;margin-bottom:20px"><div class="panel-head"><h2>${tr("{0}計画の健康状態", { 0: I.spark })}</h2><span class="sub">${tr("直近 {0} 営業日（今日を除く）", { 0: H.days })}</span></div>
    <div class="ph-grid">
      ${tile(I.cal, tr("計画がある日"), H.plan_rate, T.plan_rate, false, `${H.plan_days}/${H.days}${tr("日")}`)}
      ${tile(I.moon, tr("前夜に作った"), H.night_rate, T.night_rate, false, `${H.night_days}/${H.plan_days}${tr("日")}`)}
      ${tile(I.alert, tr("期限超過"), H.overdue_rate, T.overdue_rate, true, `${H.overdue}/${H.with_due}${tr("件")}`)}
      ${tile(I.target, tr("計画どおり"), H.follow_rate, T.follow_rate, false, `${H.followed}/${H.planned}${tr("件")}`)}
    </div>
    <div class="ph-days">${dots}${key}</div></section>`;
}
