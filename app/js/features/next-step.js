/* Bridge — 今日の画面の「今なにする？」。OpenAI の Decisions API（profile.yaml の bridge_ai: false ならルールだけ）で、終わっていないタスクから今手を付けるものを1つ選ぶ（tools/decide.py）。
 * 素の JS（ビルド不要）。index.html の順に読み込み、ファイルの直下の const / function は全ファイルで共有する。 */
"use strict";

const NEXT_STEP = { busy: false, result: null, error: null, at: null };

// A small button on the current-block card (nowPanel in views/today.js). The answer opens inside that card only after it is pressed.
function nextStepButton() {
  if (!SERVED) return "";
  const hint = P.bridge_ai !== false ? tr("終わっていないタスクと今日の予定から、今手を付けるものを1つ選びます") : tr("期限・優先度・進行中のルールで、今手を付けるものを1つ選びます（AI は使わず、外部に送りません）");
  return `<button type="button" class="btn sm" data-next-step title="${hint}" ${NEXT_STEP.busy ? "disabled" : ""}>${I.play || ""}${tr("今なにする？")}</button>`;
}

function nextStepResult() {
  if (!SERVED || !(NEXT_STEP.busy || NEXT_STEP.error || NEXT_STEP.result)) return "";
  const r = NEXT_STEP.result, pct = (p) => p == null ? "" : `${Math.round(p * 100)}%`;
  const body = NEXT_STEP.busy ? `<span class="sub">${tr("考えています…")}</span>`
    : NEXT_STEP.error ? `<span class="sub">${I.alert}${esc(NEXT_STEP.error)}</span>`
    : r.rest ? `<span><b>${tr("今は休みましょう")}</b>${r.probability == null ? "" : ` <small class="sub">（${pct(r.probability)}）</small>`}</span>`
    : !r.choice ? `<span class="sub">${esc(r.message || tr("選べませんでした"))}</span>`
    : `<span class="next-step-pick"><button class="badge" data-open-task="${esc(r.choice)}">${esc(r.choice)}</button> <b>${esc(r.title || "")}</b> <small class="sub">${esc(r.project || "")}${r.how === "rule" || r.probability != null ? "・" : ""}${r.how === "rule" ? tr("ルール: {0}", { 0: esc(r.why || "") }) : pct(r.probability)}</small>
        ${r.next_action ? `<span class="next-step-act">${I.target || ""}${tr("一手:")} ${esc(r.next_action)}</span>` : ""}${shortSteps.resume(BY_ID[r.choice])}</span>`;
  const alts = r && r.alternatives?.length && !NEXT_STEP.busy ? `<div class="next-step-alts sub">${tr("ほかの候補:")} ${r.alternatives.map((a) => a.id === "休む" ? tr("休む {0}", { 0: pct(a.probability) }) : `<button class="badge" data-open-task="${esc(a.id)}" title="${esc(a.title)}">${esc(a.id)}</button>${a.probability != null ? " " + pct(a.probability) : ""}`).join("・")}</div>` : "";
  const meta = r && !NEXT_STEP.busy ? `<small class="sub next-step-meta">${esc(NEXT_STEP.at || "")}・${r.how === "rule" ? tr("ルール（AI なし）") : tr("{0}秒", { 0: r.sec ?? "-" })}</small>${r.note ? `<small class="sub">${esc(r.note)}</small>` : ""}` : "";
  const close = NEXT_STEP.busy ? "" : `<button type="button" class="btn sm" data-next-step-close title="${tr("閉じる")}" aria-label="${tr("閉じる")}">${I.x}</button>`;
  return `<div class="next-step" role="status"><div class="next-step-body">${body}${alts}</div>${meta}${close}</div>`;
}

async function nextStepAsk() {
  if (NEXT_STEP.busy) return;
  NEXT_STEP.busy = true; NEXT_STEP.error = null; render(false);
  try {
    NEXT_STEP.result = await api("/api/decide", { action: "next", request_id: aiRequestId() });
    const d = new Date(); NEXT_STEP.at = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  } catch (e) { NEXT_STEP.error = e.message || tr("選べませんでした"); }
  NEXT_STEP.busy = false; render(false);
}

document.addEventListener("click", (e) => {
  if (e.target.closest("[data-next-step]")) { e.preventDefault(); nextStepAsk(); }
  else if (e.target.closest("[data-next-step-close]")) { NEXT_STEP.result = NEXT_STEP.error = null; render(false); }
});
