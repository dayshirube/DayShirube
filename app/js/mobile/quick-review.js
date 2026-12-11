/* One-minute review shared by Today on desktop and phone. */
"use strict";

function hasQuickReview(plan) {
  return !plan?.review && plan?.blocks?.some((b) => b.title?.includes("🎯") && b.task && b.task !== "-");
}

function quickReviewRow(item, i) {
  const pick = (value, label) => `<label>
    <input type="radio" name="review-${i}" value="${value}" ${item.suggest === value ? "checked" : ""}>
    <span>${tr(label)}</span></label>`;
  return `<div class="qr-row" role="group" aria-labelledby="qr-task-${i}">
    <div id="qr-task-${i}"><small>${esc(item.id)}</small><strong>${esc(item.title)}</strong></div>
    <div class="qr-picks">${item.status === "done"
      ? `<span class="qr-done">${tr("できた")}</span><input type="hidden" name="review-${i}" value="done">`
      : pick("done", "できた") + pick("carry", "持ち越し")}</div>
  </div>`;
}

function showQuickReview(list, phone, button) {
  const dlg = document.createElement("dialog");
  dlg.className = "qr-dialog";
  dlg.setAttribute("aria-labelledby", "qr-title");
  const days = new Intl.DateTimeFormat(document.documentElement.lang || "ja", { month: "numeric", day: "numeric", weekday: "short" });
  const rows = list.items.length && list.items.length <= list.limit;
  const hint = !list.items.length ? tr("今日の時間割に棚卸できるタスクがありません。")
    : !rows ? tr("時間割のタスクが多いため、AI と棚卸してください。")
    : tr("終わったタスクだけ「できた」に変えてください。");
  const nextDay = days.format(new Date(list.next + "T00:00:00"));
  const next = list.next_plan === "none"
    ? tr("{day} の計画を下書きします。", { day: nextDay })
    : tr("{day} の計画は作成済みです。", { day: nextDay });
  const btn = phone ? "m-btn ghost" : "btn";
  dlg.innerHTML = `<form>
    <header><h3 id="qr-title" tabindex="-1" autofocus>${tr("1分の棚卸")}</h3><p>${hint}</p></header>
    ${rows ? `<div class="qr-body">${list.items.map(quickReviewRow).join("")}
      <label class="qr-note">${tr("ひとこと（任意）")}<input name="note" maxlength="${list.note_max}"></label>
      <p>${esc(next)}</p></div>` : ""}
    <p class="qr-error" role="alert" hidden></p>
    <footer>
      <button type="button" class="${btn}" data-day-skill="review">${tr("AI と棚卸")}</button>
      <button type="button" class="${btn}" data-qr-cancel>${tr("キャンセル")}</button>
      ${rows ? `<button type="submit" class="${phone ? "m-btn" : "btn primary"}">${tr("棚卸を記録")}</button>` : ""}
    </footer>
  </form>`;
  const form = dlg.querySelector("form");
  const error = dlg.querySelector(".qr-error");
  let saving = false;
  dlg.addEventListener("close", () => {
    dlg.remove();
    button.focus({ preventScroll: true });
  });
  dlg.addEventListener("cancel", (e) => { if (saving) e.preventDefault(); });
  dlg.querySelector("[data-qr-cancel]").onclick = () => dlg.close();
  dlg.querySelector("[data-day-skill]").onclick = () => dlg.close();
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (saving || !rows) return;
    const values = new FormData(form);
    const items = list.items.map((item, i) => ({ id: item.id, result: values.get(`review-${i}`) }));
    saving = true;
    for (const control of form.elements) control.disabled = true;
    error.hidden = true;
    let response;
    try {
      response = await api("/api/daily", { action: "quick_review", date: list.date, items, note: values.get("note") });
    } catch (err) {
      error.textContent = tr("棚卸を記録できませんでした（{0}）", { 0: err.message });
      error.hidden = false;
      saving = false;
      for (const control of form.elements) control.disabled = false;
      return;
    }
    dlg.close();
    const { result, data } = response;
    const message = result.drafted ? tr("棚卸を記録し、翌営業日の下書きを作成しました。") : tr("棚卸を記録しました。");
    const label = tr("元に戻す");
    if (phone) {
      D = data;
      mcache.set("data", D);
      render();
      toast(message, { label, run: async () => {
        try {
          D = (await api("/api/status", { undo: result.undo })).data;
          mcache.set("data", D);
          render();
          toast(tr("元に戻しました"));
        } catch (err) {
          toast(tr("元に戻せませんでした: {0}", { 0: err.message }), { err: true });
        }
      } });
    } else {
      apply(data, false);
      toast(message, "ok", { label, run: () => undoChange(result.undo) });
    }
  });
  document.body.appendChild(dlg);
  dlg.showModal();
}

let quickReviewLoading = false;
document.addEventListener("click", async (e) => {
  const button = e.target.closest?.("[data-quick-review]");
  if (!button || quickReviewLoading || document.querySelector(".qr-dialog")) return;
  const phone = button.dataset.quickReview === "phone";
  const message = (text, error = false) => phone ? toast(text, { err: error }) : toast(text, error ? "err" : "ok");
  quickReviewLoading = true;
  try {
    const list = await api("/api/review-quick");
    if (!button.isConnected) return;
    if (list.reviewed) message(tr("今日の棚卸は記録済みです。"));
    else showQuickReview(list, phone, button);
  } catch (err) {
    message(tr("棚卸のタスクを読めませんでした（{0}）", { 0: err.message }), true);
  } finally {
    quickReviewLoading = false;
  }
});
