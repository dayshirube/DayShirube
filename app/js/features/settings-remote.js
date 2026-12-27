/* Bridge — 設定の「スマホ」（#/settings?tab=remote）。外のスマホからスマホの画面（m.html）を開くための入口と、
 * DayShirube Cloud の入口へのつなぎ（自前の中継。PC をアカウントに結びつけるのは settings-account.js）・Azure Relay（前のつなぎ方）、登録した端末。
 * サーバーは tools/remote.py（/api/remote）・tools/cloud_link.py。serve の中で動き、ここで入れたり切ったりすると数秒で反映する。 */
"use strict";

const REMOTE = { data: null, loading: false, error: "", code: null, saving: false };

// QR code for adding a phone: the phone's camera opens <Cloud URL>/pair?code=… with the code filled in.
// The QR library (app/vendor/qrcode-generator.js) is loaded only when a code is shown.
let REMOTE_QR_LIB = null;
function remoteQrLoad() {
  if (window.qrcode) return Promise.resolve();
  REMOTE_QR_LIB ||= new Promise((res, rej) => {
    const sc = document.createElement("script"); sc.src = "vendor/qrcode-generator.js";
    sc.onload = res; sc.onerror = () => { REMOTE_QR_LIB = null; rej(new Error("qrcode-generator failed to load")); };
    document.head.appendChild(sc);
  });
  return REMOTE_QR_LIB;
}
function remotePairUrl(r, code) {
  return code && r.cloud_connected && r.cloud_url ? `${String(r.cloud_url).replace(/\/+$/, "")}/pair?code=${encodeURIComponent(code)}` : "";
}
function remotePairQr(url) {
  if (!window.qrcode) { remoteQrLoad().then(() => render(false), () => {}); return ""; }
  const q = window.qrcode(0, "M"); q.addData(url); q.make();
  return `<div class="remote-qr" role="img" aria-label="${tr("登録用の QR コード")}">${q.createSvgTag({ cellSize: 4, margin: 2, scalable: true })}</div>`;
}

async function loadRemote(force = false) {
  if (REMOTE.loading || ((REMOTE.data || REMOTE.error) && !force)) return;
  REMOTE.loading = true;
  try { REMOTE.data = await api("/api/remote"); REMOTE.error = ""; }
  catch (e) { REMOTE.error = e.message; }
  REMOTE.loading = false; render(false);
}

function settingsRemote() {
  if (!SERVED) return "";
  loadRemote();
  const r = REMOTE.data;
  const head = `<div class="panel-head"><h2>${tr("{0}スマホから開く", { 0: I.phone })}</h2></div>`;
  if (!r) return `<section class="panel reveal" style="--i:0">${head}<div class="sub" style="padding:12px 0">${REMOTE.error ? `${esc(REMOTE.error)} <button class="btn sm" data-remote-reload>${tr("再試行")}</button>` : loadingShape("lines")}</div></section>`;
  const dis = REMOTE.saving ? "disabled" : "";
  const sw = (k, label, on, d = false) => `<label class="ds-switch"><input type="checkbox" data-remote-pref="${k}" aria-label="${esc(tr(label))}" ${on ? "checked" : ""} ${d || REMOTE.saving ? "disabled" : ""}><span class="ds-switch-track" aria-hidden="true"></span></label>`;
  const ok = (b, t) => `<span class="badge ${b ? "st-done" : "st-waiting"}">${b ? I.check : I.alert}${esc(t)}</span>`;
  const when = (s) => s ? String(s).slice(5, 16).replace("T", " ") : "—";
  const keyExpired = r.cloud_key_expires && r.cloud_key_expires <= Date.now() / 1000;
  const keyInvalid = keyExpired || r.cloud_key_rejected;
  const cloudState = keyInvalid ? ok(false, keyExpired ? tr("鍵の期限切れ") : tr("鍵が無効です")) : r.cloud_connected ? ok(true, tr("つながっています")) : r.remote_cloud && r.remote ? ok(false, r.cloud_error ? tr("つなぎ直し中") : tr("つないでいます")) : "";
  if (r.cloud_ready && !keyInvalid) loadSettingsAccount();
  const account = ACCT.data;
  const invalid = keyInvalid || account?.key_invalid;
  const pending = (!account && !ACCT.error) || ACCT.loading || ACCT.busy;
  const unknown = ACCT.error || !account?.linked || typeof account.plan?.cloud !== "boolean" || account.cloud_access === null;
  const available = !invalid && !unknown && (account.cloud_access ?? account.plan.cloud);
  const legacy = !invalid && !unknown && account.cloud_access === undefined && !available;
  const connect = `<a class="btn sm" href="#/settings?tab=account" data-set-tab="account">${tr("アカウントを開く")}${I.arrow}</a>`;
  const row = (note, action) => `<div class="set-agent set-cloud-row"><div><b>${tr("DayShirube Cloud でつなぐ")}</b><small class="sub">${note}</small></div>${action}</div>`;
  const toggle = sw("remote_cloud", "DayShirube Cloud でつなぐ", r.remote_cloud, !r.remote && !r.remote_cloud);
  const controls = row(tr("アカウントに結びつけた PC を、スマホから開けるようにします"), cloudState + toggle)
    + (r.remote_cloud ? `<div class="cloud-link cloud-phone"><small class="sub">${tr("スマホで開く URL")}</small><a href="${esc(r.cloud_url)}" target="_blank" rel="noopener">${esc(r.cloud_url)}</a>
        ${iconBtn(I.copy, tr("コピー"), `data-copy-text="${esc(r.cloud_url)}"`)}</div>` : "");
  let cloud;
  if (!r.cloud_ready) cloud = row(tr("先にこの PC を DayShirube のアカウントにつなぎます"), connect);
  else if (invalid) cloud = row(tr("設定の「アカウント」で、つなぎ直してください。"), (keyInvalid ? cloudState : "") + connect);
  else if (pending) cloud = loadingShape("lines");
  else if (unknown) cloud = row(tr("プランを確認できません"), `<button class="btn sm" data-acct-refresh>${tr("再試行")}</button>`);
  else if (available) cloud = controls;
  else {
    cloud = row(tr("スマホからこの PC を開くには、Cloud 付きのプランが必要です。"),
      `<a class="btn sm" href="#/settings?tab=account&section=plans" data-set-tab="account">${tr("プランを比較")}${I.arrow}</a>`);
    // Older gateways report only the paid plan, not invitations. The gateway still checks every connection.
    if (legacy) cloud += `<details data-cloud-invite><summary>${tr("招待で Cloud を使う")}</summary>${controls}</details>`;
  }
  if (r.cloud_ready && r.remote_cloud && !available && !pending && !legacy) {
    cloud += `<button class="btn sm" data-cloud-stop ${dis}>${tr("Cloud 接続をオフにする")}</button>`;
  }
  const cloudPair = r.cloud_ready && (available || legacy);
  const qrUrl = cloudPair && remotePairUrl(r, REMOTE.code);
  if (REMOTE.code && r.approve) remoteApproveWatch();
  const code = REMOTE.code && r.pair_expires ? `${remoteApproveHtml(r)}<div class="remote-pair">${qrUrl ? remotePairQr(qrUrl) : ""}<div class="remote-code">${pairCode(REMOTE.code)}
      <small class="sub">${qrUrl ? tr("スマホのカメラで QR コードを読み取ってください。読めないときは {0} を開いて、この数字を入れます（10分・5回まで）", { 0: `<b>${esc(r.cloud_url)}</b>` })
        : tr("スマホで{0}開いて、この数字を入れてください（10分・5回まで）", { 0: cloudPair && r.cloud_connected ? tr("{0} を", { 0: `<b>${esc(r.cloud_url)}</b>` }) : tr("入口を") })}</small></div></div>` : "";
  const dev = (d) => `<div class="set-agent"><div><b>${esc(d.name)}</b><small class="sub">${tr("登録 {0}・最後 {1}", { 0: esc(when(d.created)), 1: esc(when(d.last_seen)) })}</small></div><span class="memo-spacer"></span>
      <label class="ds-switch" title="${tr("PC の画面も許可")}"><small class="sub">${tr("PC の画面も許可")}</small><input type="checkbox" data-remote-full="${esc(d.id)}" data-name="${esc(d.name)}" ${d.full ? "checked" : ""} ${dis}><span class="ds-switch-track" aria-hidden="true"></span></label>
      <button class="btn sm" data-remote-revoke="${esc(d.id)}" data-name="${esc(d.name)}" ${dis}>${tr("無効にする")}</button></div>`;
  return `<section class="panel reveal" style="--i:0">${head}
    <div class="set-block">
      <div class="set-agent"><div><b>${tr("外の入口を動かす")}</b><small class="sub">${tr("スマホの画面と、その操作だけを通します。PC の画面は、下で許可した端末にだけ通します（秘密は通しません）")}</small></div><span class="memo-spacer"></span>${sw("remote", "外の入口を動かす", r.remote)}</div>
      ${r.error ? `<div class="sub" style="color:var(--critical)">${esc(r.error)}</div>` : ""}
      ${cloud}
    </div>
    <div class="set-block"><h3>${tr("登録した端末")}</h3>
      ${r.devices.length ? r.devices.map(dev).join("") : `<div class="sub">${tr("まだありません")}</div>`}
      ${code}
      <div class="ask-actions" style="justify-content:flex-start"><button class="btn" data-remote-pair ${!r.remote || REMOTE.saving ? "disabled" : ""}>${tr("{0}端末を追加", { 0: I.plus })}</button></div>
    </div></section>`;
}

async function remotePost(body, done) {
  if (REMOTE.saving) return null;
  REMOTE.saving = true; render(false);
  let j = null;
  try { j = await api("/api/remote", body); REMOTE.data = j.remote; if (done) toast(done, "ok"); }
  catch (e) { toast(tr("できませんでした: {0}", { 0: tr(e.message) }), "err"); }
  REMOTE.saving = false; render(false);
  return j;
}

document.addEventListener("change", async (e) => {
  const c = e.target.closest?.("[data-remote-pref]");
  const f = e.target.closest?.("[data-remote-full]");
  if (f) {
    if (f.checked && !(await askOk(tr("「{0}」から PC の画面も開けるようにしますか？（秘密の保管庫・端末の管理・アプリを開く操作は外からは使えません）", { 0: f.dataset.name }), { ok: tr("開けるようにする") }))) { f.checked = false; return; }
    remotePost({ action: "full", id: f.dataset.remoteFull, value: f.checked }, tr("保存しました"));
    return;
  }
  if (c) remotePost({ pref: c.dataset.remotePref, value: c.checked }, tr("保存しました（数秒で反映します）")).then(() => setTimeout(() => loadRemote(true), 4000));
});
document.addEventListener("click", async (e) => {
  if (e.target.closest("[data-cloud-stop]")) { remotePost({ pref: "remote_cloud", value: false }, tr("保存しました（数秒で反映します）")); return; }
  if (e.target.closest("[data-remote-reload]")) { loadRemote(true); return; }
  const cp = e.target.closest("[data-copy-text]"); if (cp) { copyText(cp.dataset.copyText, tr("コピーしました")); return; }
  if (e.target.closest("[data-remote-pair]")) { const j = await remotePost({ action: "pair" }); if (j?.code) { REMOTE.code = j.code; render(false); } return; }
  const v = e.target.closest("[data-remote-revoke]");
  if (v && await askOk(tr("「{0}」の鍵を無効にしますか？（その端末からは開けなくなります）", { 0: v.dataset.name }), { ok: tr("無効にする"), danger: true })) remotePost({ action: "revoke", id: v.dataset.remoteRevoke }, tr("無効にしました"));
});
