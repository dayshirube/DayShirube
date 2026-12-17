/* DayShirube — "Remix": copy a framed pack into your own, then tell the AI what to change.
 * Server: /api/pack-code-fork {action: "remix"} (tools/pack_remix.py). Updates of the original reuse the review dialogs
 * of pack-code-fork.js and pack-code-resolve.js. */
"use strict";

const PACK_REMIX_NEXT = "pack-remix-next";
const packIsRemix = (p) => p?.based_on?.mode === "remix";
// A remix can leave this PC when the original's author allows it (or when the original is your own)
const packRemixPrivate = (p) => packIsRemix(p) && p.based_on.sharing !== "open" && !(p.author_id && p.based_on.author_id === p.author_id);

function packRemixAction(p) {
  if (!SERVED || !p.remixable || p.error || p.revoked) return "";
  return `<button type="button" class="pk-action" data-pack-remix="${esc(p.id)}">${I.spark}${tr("改造する")}</button>`;
}

// For a remix, and for a received pack that was edited here
function packRemixUpdateActions(p) {
  if (!SERVED || p.official || p.code_fork) return "";
  const button = (action, label) =>
    `<button type="button" class="pk-action" data-pack-code="${action}" data-pack-code-id="${esc(p.id)}">${esc(tr(label))}</button>`;
  return (packIsRemix(p) && p.based_on.mergeable && !p.source
    ? button("preview", p.based_on.updated ? "元の更新を取り込む" : "元の更新を確認") : "")
    + (p.can_undo ? button("undo", "前の版に切り替える") : "");
}

function packRemixAsk(p) {
  const author = p.author || tr("作者の記載なし");
  const open = p.sharing === "open";
  const dlg = document.createElement("dialog");
  dlg.className = "ask pk-remix-dialog";
  dlg.innerHTML = `<form method="dialog">
    <div class="pk-cf-head">${packIcon(p.id, p.icon)}<div><h3>${esc(tr("「{0}」を改造する", { 0: packDisplayName(p) }))}</h3>
      <p class="pk-cf-lead">${esc(tr("写しを作って切り替えます。今の記録も写し、元のパックと記録はそのまま残ります。"))}</p></div></div>
    <label class="ds-field">${esc(tr("パックの名前"))}
      <input class="ds-input" name="name" value="${esc(tr("{0}（改造版）", { 0: packDisplayName(p) }))}" maxlength="80" required></label>
    <label class="ds-field">${esc(tr("どう変えたいですか？（あとからでも頼めます）"))}
      <textarea class="ds-input" name="want" rows="3" maxlength="2000" placeholder="${esc(tr("例: 一番上に今週の合計を出したい"))}"></textarea></label>
    <p class="pk-remix-note">${open ? I.globe : I.shield}<span>${esc(tr(open
      ? "改造版は公開できます。元の作者（{0}）の名前が一緒に載ります。" : "改造版は自分用です。元の作者（{0}）の希望で、公開やファイル渡しはできません。", { 0: author }))}</span></p>
    ${askActions(tr("作る"))}
  </form>`;
  return new Promise((resolve) => {
    document.body.append(dlg);
    dlg.addEventListener("close", () => {
      const fields = new FormData(dlg.querySelector("form"));
      dlg.remove();
      resolve(dlg.returnValue === "ok" ? { name: fields.get("name").trim(), want: fields.get("want").trim() } : null);
    }, { once: true });
    dlg.showModal();
    dlg.querySelector("[name=want]").focus();
  });
}

document.addEventListener("click", async (e) => {
  const button = e.target.closest?.("[data-pack-remix]"); if (!button || button.disabled) return;
  e.preventDefault();
  const p = (D.packs || []).find((x) => x.id === button.dataset.packRemix); if (!p) return;
  const fields = await packRemixAsk(p); if (!fields) return;
  button.disabled = true;
  try {
    const { remix } = await api("/api/pack-code-fork", { action: "remix", parent: p.id, name: fields.name });
    sessionStorage.setItem(PACK_REMIX_NEXT, JSON.stringify({ ...remix, want: fields.want }));
    location.hash = "#/packs?tab=create";
    location.reload();   // the new screens are read when the page loads
  } catch (ex) {
    button.disabled = false;
    toast(tr("作れませんでした: {error}", { error: ex.message }), "err");
  }
});

// After the reload: say what happened, and put the request in the chat when one was written
window.addEventListener("load", () => {
  let next;
  try { next = JSON.parse(sessionStorage.getItem(PACK_REMIX_NEXT) || "null"); sessionStorage.removeItem(PACK_REMIX_NEXT); } catch (_) { return; }
  if (!next) return;
  toast(tr(next.enabled ? "「{0}」を作り、元のパックから切り替えました" : "「{0}」を作りました。スイッチを入れると使えます", { 0: next.name }));
  if (next.want) chatOpenDraft(tr("自分のパック「{0}」（packs/{1}）を、次のように改造してください。", { 0: next.name, 1: next.id }) + "\n" + next.want + "\n");
});
