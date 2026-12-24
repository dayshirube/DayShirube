"use strict";

// The report contains counts and categories only. It is fetched on demand.
function skillHealthPanel() {
  const { health, busy } = SKILL_GROW;
  if (!health) return `<button type="button" class="btn sm" data-sh="health" ${busy ? "disabled" : ""}>${tr("健康診断と自動最適化")}</button>`;
  const flags = { idle: "90日間の引き渡し記録なし", long: "長い手順書", growth: "30日で20%以上増加", imported: "外部から追加", secrets: "認証情報への言及",
    duplicate: "繰り返す行", changelog: "古い変更履歴の手順", repeat: "手直しの推定が3件以上", network: "通信の記述",
    invalid: "名前・説明の不備", link: "リンク先の検査を省略", partial: "一部未検査", broken: "資料が見つかりません",
    override: "上位の指示を無視する記述", remote: "取得した内容を実行する記述", opaque: "符号化した処理", binary: "実行ファイル" };
  const states = { restored: "復元済み", hold: "改善を確認できず", passed: "試験合格", failed: "試験を完了できませんでした",
    adopted: "反映済み", running: "比較中", changed: "検証中に変更あり", none: "対象なし" };
  const button = (action, label, i = "") => `<button type="button" class="btn sm" data-sh="${action}" data-index="${i}" ${busy ? "disabled" : ""}>${esc(tr(label))}</button>`;
  const cards = health.rows.map((r, i) => {
    const stats = r.stats || {}, result = r.result;
    const findings = r.flags.map(k => tr(flags[k] || k));
    const plan = r.plan === "split" ? "条件別の手順を分割" : "重複する段落を整理";
    return `<details class="d-sec" style="overflow-wrap:anywhere" data-sh-row="${i}" ${health.focus === i ? "open" : ""}>
      <summary>${r.review ? I.alert : ""}<b>${esc(r.name)}</b> · ${esc(tr("{n}字", {n:r.size}))}
        <small class="sub">${esc(skillGrowScope(r.scope))}</small>
        ${r.enabled ? esc(tr("週次オン")) : ""}${r.plan ? " · " + esc(tr(plan)) : ""}
        ${findings.length ? `<div class="sub">${esc(findings.join(" · "))}</div>` : ""}</summary>
      <p>${esc(tr("プログラム {n}件 · 過去30日の自動選択 {p}件", {n:r.scripts, p:r.picked}))}
        ${r.growth == null ? "" : " · " + esc(tr("30日前比 {n}%", {n:r.growth}))}</p>
      ${r.line ? `<p>${esc(tr("分割する手順"))} · ${esc("SKILL.md:" + r.line)}</p>` : ""}
      ${r.related.length ? `<p>${esc(tr("共通手順の候補"))} · ${esc(r.related.join(", "))}</p>` : ""}
      ${Object.keys(stats).length ? `<p>${esc(tr("AIの推定 · 手直し {r} / 採用 {a} / 追加 {n} / 方針変更 {c} / 不明 {u}",
        {r:stats.rework||0,a:stats.accepted||0,n:stats.addition||0,c:stats.change||0,u:stats.unknown||0}))}</p>` : ""}
      ${r.followup ? `<p>${esc(tr("反映後の手直し推定 {n}件 · 反映前 {b}件", {n:r.followup.after,b:r.followup.before}))}
      ${r.followup.review ? `<a href="#/ai-history?view=skills">${tr("復元を検討")}</a>` : ""}</p>` : ""}
      ${result ? `<p role="status">${esc(tr(states[result.state] || result.state))}
        ${result.at ? esc(tr("各3問 · なし {x} / 現行 {y} / 改善案 {z} · 手順書の削減見込み {n}字",
          {x:result.baseline,y:result.before,z:result.after,n:result.saved})) + " · " + esc(result.at.slice(0,10)) : ""}</p>` : ""}
      ${r.plan || r.can_weekly || r.enabled ? `<p class="sub">${tr("Claude Code に手順書を渡し、架空の依頼で手順を比較します。1回最大6呼び出し。週次オンで合格した整理を自動反映します。")}</p>
        <div class="memo-actions">${r.plan ? button("trial", "反映せず比較する", i) : ""}
        ${button("optimize", r.enabled ? "週次を停止" : "週次の自動反映を開始", i)}</div>` : ""}
    </details>`;
  }).join("");
  return `<section class="d-sec" data-sh-panel>
    <h3>${tr("健康診断と自動最適化")}</h3>
    <p>${esc(tr("{n}件を点検 · 要確認 {r}件", {n:health.rows.length,r:health.rows.filter(r=>r.review).length}))}</p>
    <p class="sub">${tr("プログラムは実行しません。注意点は確認の手がかりで、安全性を保証するものではありません。")}</p>
    <details><summary>${tr("会話から手直しを推定")} · ${tr(health.conversation ? "オン" : "オフ")}</summary>
    <p class="sub">${tr("オンにすると、今後の依頼・回答・次の発言の抜粋を Claude Code に送ります。1日最大5件。分類だけを30日間、本人の評価と別に記録します。")}</p>
    ${button("conversation", health.conversation ? "分析を停止" : "分析を開始")}</details>
    <div class="memo-actions">${button("health","再検査")}${button("close","閉じる")}</div>
    <div style="max-height:48vh; overflow:auto" data-sh-list>${cards}</div>
  </section>`;
}

document.addEventListener("click", async e => {
  const button = e.target.closest("[data-sg-panel] [data-sh]");
  if (!button || SKILL_GROW.busy) return;
  const action = button.dataset.sh;
  if (action === "close") {
    SKILL_GROW.health = null;
    paintSkillGrow();
    return;
  }
  const { health, request } = SKILL_GROW;
  const i = button.dataset.index === "" ? -1 : Number(button.dataset.index);
  const row = health?.rows[i];
  const enabled = action === "conversation" ? !health.conversation : !row?.enabled;
  SKILL_GROW.busy = tr(action === "trial" ? "比較中" : "読み込み中…");
  SKILL_GROW.error = "";
  paintSkillGrow();
  try {
    if (action !== "health") await api("/api/skill-grow", { action, name:row?.name, scope:row?.scope, enabled });
    const r = await api("/api/skill-grow", {action:"health"});
    const focus = row ? r.report.rows.findIndex(x => x.name === row.name && x.scope === row.scope) : -1;
    if (request === SKILL_GROW.request) SKILL_GROW.health = { ...r.report, focus };
  } catch (err) {
    if (request === SKILL_GROW.request) SKILL_GROW.error = err.message;
  } finally {
    if (request === SKILL_GROW.request) {
      SKILL_GROW.busy = "";
      paintSkillGrow();
      drawer.querySelector("[data-sh-row][open]")?.scrollIntoView({block:"nearest"});
    }
  }
});
