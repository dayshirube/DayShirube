/* The code of a customization (extensions/<id>/) waits until the person approves it on this PC, and again whenever it changes
 * (tools/extension_approval.py). The notice shares the bar of core/extensions.js; the dialog shows the code that will run. */
"use strict";

const EXT_REVIEW_CLOSED = "review";
const extWaiting = () => (SAFE_MODE ? [] : EXT_LOADED.filter((x) => x.enabled && x.pending && !x.error));

function extReviewBar() {
  const waiting = extWaiting();
  if (!waiting.length || EXT_BAR.closed.has(EXT_REVIEW_CLOSED)) return "";
  const first = esc(waiting[0].name || waiting[0].id);
  const text = waiting.length > 1 ? tr("自分の改造 {0} 件が、許可を待っています。", { 0: waiting.length })
    : waiting[0].known ? tr("自分の改造「{0}」のコードが変わりました。許可すると動きます。", { 0: first })
    : tr("自分の改造「{0}」は、許可すると動きます。", { 0: first });
  return `${I.alert}<span>${text}</span>
      <button type="button" class="btn sm primary" data-ext-review>${tr("コードを確かめる")}</button>
      <button type="button" class="icon-btn sm" data-ext-bar-close="${EXT_REVIEW_CLOSED}" aria-label="${tr("閉じる")}">${I.x}</button>`;
}

function extReviewItem(x) {
  const label = { new: tr("新しい"), changed: tr("変更あり"), same: "" };
  const files = x.files.map((f) => `<details class="ext-review-file"><summary><code>${esc(f.name)}</code>${label[f.state] ? ` <small>${label[f.state]}</small>` : ""}</summary>
      <pre>${f.text === null ? esc(tr("文字で表示できないファイルです")) : esc(f.text)}${f.cut ? `\n… ${esc(tr("長いので途中までです"))}` : ""}</pre></details>`).join("");
  const removed = x.removed.length ? `<small>${esc(tr("消えたファイル: {0}", { 0: x.removed.join(", ") }))}</small>` : "";
  return `<section class="ext-review-item"><label class="docs-check"><input type="checkbox" data-allow checked value="${esc(x.id)}"><strong>${esc(x.name)}</strong></label>${files}${removed}
    <label class="docs-check ext-review-hour"><input type="checkbox" data-hour value="${esc(x.id)}">${tr("1時間は、変更しても聞かない")}</label></section>`;
}

async function openExtReview() {
  let items;
  try { items = (await api("/api/extensions/review")).extensions; } catch (ex) { toast(ex.message, "err"); return; }
  if (!items.length) { location.reload(); return; }   // approved in another window, or put back
  const dialog = document.createElement("dialog");
  dialog.className = "ask ext-review";
  dialog.setAttribute("aria-label", tr("改造のコードを許可"));
  dialog.innerHTML = `<form method="dialog">
    <header class="ask-head"><h3>${tr("改造のコードを許可")}</h3>
      <button type="button" class="icon-btn" data-close aria-label="${tr("閉じる")}">${I.x}</button></header>
    <p class="ask-hint">${tr("アプリと同じ権限で動きます。覚えのない改造は許可しないでください。")}</p>
    <div class="ext-review-list">${items.map(extReviewItem).join("")}</div>
    <div class="ask-actions"><button type="button" class="btn" data-close>${tr("あとで")}</button>
      <button type="submit" class="btn primary">${I.shield}${tr("許可する")}</button></div></form>`;
  const submit = $("[type=submit]", dialog);
  const checked = (kind) => $$(`[${kind}]:checked`, dialog).map((el) => el.value), chosen = () => checked("data-allow");
  dialog.addEventListener("change", () => { submit.disabled = !chosen().length; });
  dialog.addEventListener("click", (e) => { if (e.target.closest("[data-close]")) dialog.close(); });
  dialog.addEventListener("close", () => dialog.remove(), { once: true });
  $("form", dialog).addEventListener("submit", async (e) => {
    e.preventDefault(); submit.disabled = true;
    const digests = Object.fromEntries(items.map((x) => [x.id, x.digest]));
    try { await api("/api/extensions/review", { approve: Object.fromEntries(chosen().map((id) => [id, digests[id]])), hour: checked("data-hour") }); location.reload(); }
    catch (ex) { toast(ex.message, "err"); dialog.close(); }
  });
  document.body.append(dialog);
  showDismissibleDialog(dialog);
}

document.addEventListener("click", (e) => {
  if (e.target instanceof Element && e.target.closest("[data-ext-review]")) openExtReview();
});

// On the list of customizations: the code waits for approval, or until when changes run unasked and a way to end it now.
// Read from what was loaded with the page: the data of the Packs screen can be older than the approval.
function extApprovalMeta(id) {
  const item = EXT_LOADED.find((x) => x.id === id);
  if (!item?.enabled || item.error) return "";
  if (item.pending) return `<button type="button" class="link" data-ext-review>${tr("許可が必要")} · ${tr("コードを確かめる")}</button>`;
  if (!item.open_until) return "";
  const time = new Date(item.open_until * 1000).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  return `${esc(tr("{0} まで、変更しても聞きません", { 0: time }))} <button type="button" class="link" data-ext-hour-end="${esc(item.id)}">${tr("今すぐ終える")}</button>`;
}

document.addEventListener("click", async (e) => {
  const end = e.target instanceof Element && e.target.closest("[data-ext-hour-end]");
  if (!end) return;
  end.disabled = true;
  try { await api("/api/extensions/review", { close: end.dataset.extHourEnd }); location.reload(); }
  catch (ex) { end.disabled = false; toast(ex.message, "err"); }
});
