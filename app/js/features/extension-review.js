/* The code of a customization (extensions/<id>/) waits until the person approves it on this PC, and again whenever it changes
 * (tools/extension_approval.py). The notice shares the bar of core/extensions.js; the dialog shows what changed since the last
 * approval, or the code that will run when there is nothing to compare with. */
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
      ${closeBtn(`data-ext-bar-close="${EXT_REVIEW_CLOSED}"`)}`;
}

function extReviewOldFirst(rows) {   // in each run of changed lines, what was there comes before what replaces it
  const out = []; let added = [];
  for (const row of rows || []) {
    if (row[0] === "+") { added.push(row); continue; }
    if (row[0] === " ") { out.push(...added); added = []; }
    out.push(row);
  }
  return [...out, ...added];
}
// Changed lines only: the unchanged start and end are cut first, so long files compare quickly.
function extReviewDiff(before, after) {
  const a = before.split("\n"), b = after.split("\n"), near = 2;
  let head = 0, tail = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const rows = head + tail === a.length && a.length === b.length ? []
    : head + tail === a.length ? b.slice(head, b.length - tail).map((line) => ["+", line])
    : head + tail === b.length ? a.slice(head, a.length - tail).map((line) => ["-", line])
    : extReviewOldFirst(mhDiff(a.slice(head, a.length - tail).join("\n"), b.slice(head, b.length - tail).join("\n")));
  if (!rows.length) return null;
  const same = (lines) => lines.map((line) => [" ", line]), skip = (n) => n > 0 ? `<div class="mh-skip">${tr("… 変わらない {0} 行 …", { 0: n })}</div>` : "";
  return {
    add: rows.filter((row) => row[0] === "+").length, del: rows.filter((row) => row[0] === "-").length,
    html: skip(head - near) + mhDiffHtml([...same(a.slice(Math.max(0, head - near), head)), ...rows, ...same(b.slice(b.length - tail, b.length - tail + near))]) + skip(tail - near),
  };
}

function extReviewFile(f, label) {
  const diff = f.before != null && f.text !== null ? extReviewDiff(f.before, f.text) : null;
  const full = `<pre${diff ? " hidden" : ""}>${f.text === null ? esc(tr("文字で表示できないファイルです")) : esc(f.text)}${f.cut ? `\n… ${esc(tr("長いので途中までです"))}` : ""}</pre>`;
  return `<details class="ext-review-file"><summary>${I.right}<code>${esc(f.name)}</code>${label ? `<small>${label}</small>` : ""}
      ${diff ? `<span class="ext-review-count"><i class="add">+${diff.add}</i><i class="del">−${diff.del}</i></span>` : ""}</summary>
      ${diff ? `<div class="ext-review-diff" dir="ltr">${diff.html}</div>` : ""}${full}
      ${diff ? `<button type="button" class="link" data-ext-full aria-pressed="false">${tr("ファイル全体を見る")}</button>` : ""}</details>`;
}

function extReviewItem(x) {
  const label = { new: tr("新しい"), changed: tr("変更あり") };
  const touched = x.files.filter((f) => f.state !== "same"), same = x.files.filter((f) => f.state === "same");
  const removed = x.removed.length ? `<p class="ext-review-gone">${esc(tr("消えたファイル: {0}", { 0: x.removed.join(", ") }))}</p>` : "";
  return `<section class="ext-review-item">
    <div class="ext-review-top"><label class="docs-check"><input type="checkbox" data-allow checked value="${esc(x.id)}"><strong>${esc(x.name)}</strong>${x.known ? "" : `<small>${tr("初めての許可")}</small>`}</label>
      <label class="docs-check ext-review-hour"><input type="checkbox" data-hour value="${esc(x.id)}">${tr("1時間は、変更しても聞かない")}</label></div>
    ${touched.map((f) => extReviewFile(f, x.known ? label[f.state] : "")).join("")}${removed}
    ${same.length ? `<details class="ext-review-same"><summary>${I.right}<span>${tr("変わっていないファイル {0} 件", { 0: same.length })}</span></summary>${same.map((f) => extReviewFile(f, "")).join("")}</details>` : ""}</section>`;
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
      ${closeBtn("data-close", { cls: "" })}</header>
    <p class="ask-hint">${tr("アプリと同じ権限で動きます。覚えのない改造は許可しないでください。")}</p>
    <div class="ext-review-list">${items.map(extReviewItem).join("")}</div>
    <div class="ask-actions"><button type="button" class="btn" data-close>${tr("あとで")}</button>
      <button type="submit" class="btn primary">${I.shield}${tr("許可する")}</button></div></form>`;
  const submit = $("[type=submit]", dialog);
  const checked = (kind) => $$(`[${kind}]:checked`, dialog).map((el) => el.value), chosen = () => checked("data-allow");
  const sync = () => {
    const n = chosen().length;
    submit.disabled = !n;
    submit.textContent = items.length > 1 && n ? tr("{0} 件を許可する", { 0: n }) : tr("許可する");
    for (const section of $$(".ext-review-item", dialog)) {
      const allow = $("[data-allow]", section).checked, hour = $("[data-hour]", section);
      section.classList.toggle("off", !allow);
      hour.disabled = !allow;
      if (!allow) hour.checked = false;
    }
  };
  sync();
  dialog.addEventListener("change", sync);
  dialog.addEventListener("click", (e) => {
    if (e.target.closest("[data-close]")) { dialog.close(); return; }
    const full = e.target.closest("[data-ext-full]");
    if (!full) return;
    const file = full.closest("details"), on = full.getAttribute("aria-pressed") !== "true";
    full.setAttribute("aria-pressed", String(on));
    full.textContent = on ? tr("変更だけを見る") : tr("ファイル全体を見る");
    $("pre", file).hidden = !on; $(".ext-review-diff", file).hidden = on;
  });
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
