/* Registering a phone by approval: the requests a phone sent from the DayShirube app (through Cloud)
 * wait here for Allow or Decline. Shown in the Getting started phone step and Settings → Mobile.
 * The server side is tools/remote_approve.py. */
"use strict";

const REMOTE_APPROVE = { busy: "", timer: null };

// r: the /api/remote state. Nothing while registration is not open.
function remoteApproveHtml(r) {
  const open = r?.approve;
  if (!open) return "";
  const asks = open.requests || [];
  const card = (q) => `<li class="remote-ask" data-remote-ask="${esc(q.id)}">
      <span class="remote-ask-num" aria-label="${esc(tr("確かめ用の数字 {0}", { 0: String(q.number) }))}">${esc(String(q.number).padStart(2, "0"))}</span>
      <span class="remote-ask-text"><b>${esc(tr("{0} から登録の申請", { 0: q.name }))}</b>
        <small>${tr("スマホに同じ数字が出ていれば、許可してください。")}</small></span>
      <span class="remote-ask-acts">
        <button type="button" class="btn sm" data-remote-decide="deny" data-id="${esc(q.id)}" ${REMOTE_APPROVE.busy ? "disabled" : ""}>${tr("断る")}</button>
        <button type="button" class="btn sm primary" data-remote-decide="approve" data-id="${esc(q.id)}" ${REMOTE_APPROVE.busy ? "disabled" : ""}>${tr("許可")}</button>
      </span></li>`;
  return `<div class="remote-approve" role="status" aria-live="polite">
    ${asks.length ? `<ul class="remote-asks">${asks.map(card).join("")}</ul>`
      : `<p class="remote-approve-hint"><span>${tr("DayShirube のアプリなら、［PC の DayShirube につなぐ］を開くと番号なしで申請できます。")}</span></p>`}
  </div>`;
}

// A short key to repaint only when the requests change.
const remoteApproveKey = (r) => JSON.stringify((r?.approve?.requests || []).map((q) => q.id)) + (r?.approve ? "1" : "0");

async function remoteApproveDecide(id, action) {
  if (REMOTE_APPROVE.busy) return;
  REMOTE_APPROVE.busy = id;
  render(false);
  try {
    const j = await api("/api/remote", { action, id });
    REMOTE.data = j.remote;
    if (typeof startPhone !== "undefined" && startPhone?.remote) startPhone.remote = j.remote;
    toast(tr(action === "approve" ? "許可しました。スマホが自動で進みます" : "断りました"), "ok");
  } catch (e) {
    toast(tr("できませんでした: {0}", { 0: tr(e.message) }), "err");
  }
  REMOTE_APPROVE.busy = "";
  render(false);
}

// Settings → Mobile has no polling of its own: check for requests while registration is open there.
function remoteApproveWatch() {
  if (REMOTE_APPROVE.timer) return;
  REMOTE_APPROVE.timer = setTimeout(async () => {
    REMOTE_APPROVE.timer = null;
    const here = route() === "settings" && setTab() === "remote";
    if (!here || !REMOTE.data?.approve || document.hidden) {
      if (here && REMOTE.data?.approve) remoteApproveWatch();
      return;
    }
    try {
      const before = remoteApproveKey(REMOTE.data);
      const r = await api("/api/remote");
      const changed = before !== remoteApproveKey(r) || r.devices.length !== REMOTE.data.devices.length;
      REMOTE.data = r;
      if (changed) render(false);
    } catch { /* try again on the next tick */ }
    remoteApproveWatch();
  }, 2000);
}

document.addEventListener("click", (e) => {
  const b = e.target.closest?.("[data-remote-decide]");
  if (b) remoteApproveDecide(b.dataset.id, b.dataset.remoteDecide);
});
