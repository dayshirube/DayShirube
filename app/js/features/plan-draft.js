/* DayShirube — rule draft band on the Today screen.
 * When the server drafted the plan by rules (tools/plan_draft.py), show it at the top with
 * "このままでよい" (accept as it is) and "AI と直す" (/morning for today, /review for a later day).
 * Plain JS (no build). Loaded by index.html; top-level names are shared across files. */
"use strict";

const isPlanDraft = (plan) => /自動下書き・仮/.test(plan?.meta || "");

// Timeline heading: the plan's header line ("計画: … / 朝の確認: …") as short tags instead of raw text.
// The original line stays readable in the tooltip; a hand-written header (e.g. a day off) is kept as a short note.
function planStateTags(plan, day) {
  const tag = (cls, icon, label, title = "") => `<span class="badge ${cls}"${title ? ` title="${esc(title)}"` : ""}>${icon}${label}</span>`;
  const wrap = (html) => `<span class="plan-tags" style="display:flex;flex-wrap:wrap;align-items:center;justify-content:flex-end;gap:6px;min-width:0;margin-left:auto">${html}</span>`;
  const past = day < TODAY;
  if (!plan) return wrap(past ? tag("", "", tr("記録なし")) : tag("", "", tr("固定会議のみ"), tr("固定会議のみ — /review で計画（仮）を作成")));
  const meta = plan.meta || "", note = uiLanguage === "ja" ? meta : "";   // the line of the plan file is written in Japanese
  const origin = meta.split(/\s+\/\s+/)[0].replace(/^計画[:：]\s*/, "").trim();
  const known = !origin || /作成|確定|自動下書き/.test(origin);
  const tags = [];
  if (isPlanDraft(plan)) tags.push(tag(past ? "" : "soon", I.edit, tr("下書き"), note));
  else if (known) tags.push(tag("", "", tr("計画あり"), note));
  else tags.push(`<span class="sub" style="overflow-wrap:anywhere" title="${esc(note)}">${esc(origin)}</span>`);
  if (/確認[:：]\s*済/.test(meta)) tags.push(tag("st-done", I.check, tr("朝の確認 済み"), note));
  else if (same(day, TODAY) && /確認[:：]\s*未/.test(meta)) tags.push(SERVED
    ? `<button type="button" class="badge st-doing" data-day-skill="morning" title="${tr("ワークスペースでチャットを開き、/morning で今日の計画を確認する")}">${I.play}${tr("朝の確認 まだ")}</button>`
    : tag("", I.clock, tr("朝の確認 まだ"), note));
  return wrap(tags.join(""));
}

// The note style colors every svg inside it; icons inside buttons keep the button color.
const planDraftIcon = (svg) => svg.replace("<svg ", '<svg style="color:inherit;margin-top:0" ');

function planDraftBand(plan, day) {
  if (!isPlanDraft(plan) || day < TODAY) return "";
  const isToday = same(day, TODAY);
  const fix = SERVED ? `<button class="btn sm" data-day-skill="${isToday ? "morning" : "review"}" title="${isToday ? tr("ワークスペースでチャットを開き、/morning でこの下書きを整える") : tr("ワークスペースでチャットを開き、/review で棚卸をしてこの下書きを整える")}">${planDraftIcon(I.play)}${tr("AI と直す")}</button>` : "";
  const enable = SERVED && !EDIT ? `<button type="button" class="btn sm primary" data-mode-toggle>${planDraftIcon(I.edit)}${tr("編集をオンにする")}</button>` : "";
  const ok = EDIT ? `<button class="btn sm primary" data-plan-draft-ok="${iso(day)}" title="${tr("この下書きを計画として確定する（あとで時間割を直すこともできます）")}">${planDraftIcon(I.check)}${tr("このままでよい")}</button>` : enable;
  return `<div class="readonly-note reveal plan-draft-band" role="status" style="background:var(--accent-soft);align-items:center">${I.alert}<div style="flex:1;display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px"><span><b>${tr("ルールで作った下書きです")}</b> ${tr("AI を使わず、期限と優先度から時間割を並べました。")}</span><span style="display:flex;flex-wrap:wrap;gap:8px;margin-left:auto">${ok}${fix}</span></div></div>`;
}

// Morning: today's plan exists but the morning check is not done yet (and it is before 13:00).
// Used for the start screen (router.js homeRoute) and the band below.
const MORNING_END = 13 * 60;
function morningPending(now = new Date()) {
  const plan = D?.daily?.[iso(TODAY)];
  return !!plan?.blocks?.length && !/朝の確認[:：]\s*済/.test(plan.meta || "") && now.getHours() * 60 + now.getMinutes() < MORNING_END;
}
// A plan made the night before (the review, not a rule draft): show it first with "このままでよい" / "AI と直す".
function planMorningBand(plan, day) {
  if (!same(day, TODAY) || !plan || isPlanDraft(plan) || !morningPending()) return "";
  const night = (() => { const m = (plan.meta || "").match(/(\d{1,2})\/(\d{1,2})/); return /棚卸で作成|前日/.test(plan.meta || "") || (m && (+m[1] !== TODAY.getMonth() + 1 || +m[2] !== TODAY.getDate()) && !/当日/.test(plan.meta || "")); })();
  const fix = SERVED ? `<button class="btn sm" data-day-skill="morning" title="${tr("ワークスペースでチャットを開き、/morning でこの計画を見直す")}">${planDraftIcon(I.play)}${tr("AI と直す")}</button>` : "";
  const ok = EDIT ? `<button class="btn sm primary" data-plan-morning-ok="${iso(day)}" title="${tr("変更なしで朝の確認を済ませる")}">${planDraftIcon(I.check)}${tr("このままでよい")}</button>` : "";
  return `<div class="readonly-note reveal plan-morning-band" role="status" style="background:var(--accent-soft);align-items:center">${I.moon}<div style="flex:1;display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px"><span><b>${night ? tr("前夜に作った今日の計画です") : tr("今日の計画です")}</b> ${tr("変更がなければ、このまま始めましょう。")}</span><span style="display:flex;gap:8px;margin-left:auto">${ok}${fix}</span></div></div>`;
}

document.addEventListener("click", async (event) => {
  const b = event.target.closest?.("[data-plan-morning-ok]");
  if (!b) return;
  event.stopPropagation();
  b.disabled = true;
  try {
    const j = await api("/api/daily", { action: "morning_ok", date: b.dataset.planMorningOk });
    apply(j.data, false);
    toast(tr("朝の確認を済ませました"), "ok", { label: tr("元に戻す"), run: () => undoChange(j.result.undo) });
  } catch (err) {
    b.disabled = false;
    toast(tr("確定できませんでした: {0}", { 0: err.message }), "err");
  }
});

document.addEventListener("click", async (event) => {
  const button = event.target.closest?.("[data-plan-draft-ok]");
  if (!button) return;
  event.stopPropagation();
  button.disabled = true;
  try {
    const j = await api("/api/daily", { action: "confirm_draft", date: button.dataset.planDraftOk });
    apply(j.data, false);
    toast(tr("下書きを計画として確定しました"), "ok", { label: tr("元に戻す"), run: () => undoChange(j.result.undo) });
  } catch (err) {
    button.disabled = false;
    toast(tr("確定できませんでした: {0}", { 0: err.message }), "err");
  }
});
